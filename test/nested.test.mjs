import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Effect } from "effect";
import { init } from "z3-solver";
import { frame } from "../src/runtime.js";

// Each seed stands alone. Construct expected bytes directly with Buffer's
// integer writers, without walking the codec's field descriptors.
function sample(seed) {
  let state = Math.imul(seed, 0x9e3779b1) >>> 0;
  function draw(limit) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * limit);
  }
  const endian = seed % 2 ? "big" : "little";
  const frames = {};
  const chunks = [];
  function integer(n, width) {
    const bytes = Buffer.alloc(width);
    if (endian === "little") bytes.writeUIntLE(n, 0, width);
    else bytes.writeUIntBE(n, 0, width);
    chunks.push(bytes);
  }
  function build(name, depth) {
    const start = chunks.length;
    const magic = Array.from({ length: 1 + draw(3) }, () => draw(256));
    const width = [1, 2, 4][draw(3)];
    const serial = draw(256 ** width);
    const length = draw(33);
    const payload = Uint8Array.from({ length }, () => draw(256));
    const value = { serial, length, payload };
    const fields = [
      { kind: "magic", bytes: magic },
      { kind: "u" + width * 8, key: "serial" },
      { kind: "u16", key: "length" },
      { kind: "bytes", key: "payload", ref: "length" },
    ];
    frames[name] = fields;
    chunks.push(Buffer.from(magic));
    integer(serial, width);
    integer(length, 2);
    chunks.push(Buffer.from(payload));
    if (depth > 0) {
      const count = 1 + draw(2);
      for (let i = 0; i < count; i++) {
        const key = "child" + i;
        fields.push({ kind: "frame", key, ref: name + i });
        value[key] = build(name + i, depth - 1);
      }
    }
    fields.push({ kind: "sum8", key: "check" });
    const sum = Buffer.concat(chunks.slice(start)).reduce((s, n) => s + n, 0);
    chunks.push(Buffer.of(sum % 256));
    return value;
  }
  const value = build("Root", 1 + (seed % 3));
  const bytes = Uint8Array.from(Buffer.concat(chunks));
  const widths = chunks.map((chunk) => chunk.length);
  // Stop inside the first child's serial, before any outer checksum.
  const childBudget = widths.slice(0, 6).reduce((a, b) => a + b) - 1;
  return { endian, frames, value, bytes, widths, childBudget };
}

function check(seed, cases) {
  const { endian, frames, value, bytes, widths, childBudget } = sample(seed);
  const codec = (maxBytes) => frame({ endian, frames, maxBytes }, "Root");
  const exact = codec(bytes.length);
  const encoded = Effect.runSync(exact.encode(value));
  assert.deepEqual(encoded, bytes);
  assert.deepEqual(Effect.runSync(exact.decode(bytes)), value);
  cases.push({ seed, widths, budget: bytes.length, result: `(fits ${encoded.length})` });

  for (const budget of [childBudget, bytes.length - 1]) {
    const tight = codec(budget);
    const error = Effect.runSync(Effect.flip(tight.encode(value)));
    const child = budget === childBudget;
    assert.deepEqual(error, {
      _tag: "BoundsExceeded",
      offset: child ? widths.slice(0, 5).reduce((a, b) => a + b) : budget,
      detail: child ? "serial" : "check",
    });
    assert.deepEqual(Effect.runSync(Effect.flip(tight.decode(bytes))), {
      _tag: "BoundsExceeded",
      offset: 0,
      detail: "Root",
    });
    cases.push({ seed, widths, budget, result: `(overflow ${error.offset})` });
  }
}

// z3-solver 5.5.0 passes a temporary ccall string to a background thread.
// Keep the NUL-terminated UTF-8 buffer alive until that thread has finished.
async function evaluate(em, ctx, input) {
  const bytes = Buffer.from(input + "\0", "utf8");
  const ptr = em._malloc(bytes.length);
  assert.ok(ptr, "could not allocate the SMT-LIB input");
  try {
    em.HEAPU8.set(bytes, ptr);
    return await em.async_call(em._async_Z3_eval_smtlib2_string, ctx, ptr);
  } finally {
    em._free(ptr);
  }
}

async function verify(cases) {
  const model = readFileSync(
    new URL("../verify/cursor.smt2", import.meta.url),
    "utf8",
  );
  const { Z3, em } = await init();
  // Bound each batch independently of tree depth and branching.
  const maxBytes = 8 * 1024;
  for (let start = 0; start < cases.length;) {
    let input = model + "\n";
    let remaining = maxBytes - Buffer.byteLength(input);
    const batch = [];
    while (start < cases.length) {
      const { widths, budget, result } = cases[start];
      const end = widths.reduce((s, w) => `(step ${s} ${w} ${budget})`, "(fits 0)");
      const query = `(push) (assert (= ${end} ${result})) (check-sat) (pop)\n`;
      const size = Buffer.byteLength(query);
      if (size > remaining) break;
      batch.push(cases[start++]);
      input += query;
      remaining -= size;
    }
    assert.ok(batch.length, `model and one query exceed ${maxBytes} bytes at seed ${cases[start]?.seed}`);
    const config = Z3.mk_config();
    const ctx = Z3.mk_context(config);
    Z3.del_config(config);
    try {
      const output = await evaluate(em, ctx, input);
      const error = Z3.get_error_code(ctx);
      if (error) throw new Error(Z3.get_error_msg(ctx, error));
      const lines = output.trim().split(/\r?\n/);
      assert.deepEqual(lines.slice(0, 2), ["unsat", "unsat"]);
      assert.equal(lines.length, batch.length + 2);
      batch.forEach(({ seed, budget, result }, i) => {
        assert.equal(lines[i + 2], "sat", `seed ${seed}, budget ${budget}, observed ${result}`);
      });
    } finally {
      Z3.del_context(ctx);
    }
  }
}

test("nested codecs match independent wire bytes and exact budget boundaries", async () => {
  const replay = process.env.PARSEVIBE_SEED;
  const seeds = replay === undefined
    ? Array.from({ length: 512 }, (_, i) => i + 1)
    : [Number(replay)];
  const cases = [];
  for (const seed of seeds) {
    assert.ok(Number.isInteger(seed) && seed > 0 && seed <= 0xffffffff);
    try {
      check(seed, cases);
    } catch (cause) {
      throw new Error(`PARSEVIBE_SEED=${seed} node --test test/nested.test.mjs`, { cause });
    }
  }
  if (replay === undefined) {
    const lengths = new Set(cases.map(({ widths }) => widths[0]));
    assert.deepEqual(lengths, new Set([1, 2, 3]), "include every root magic width");
  }
  await verify(cases);
  console.log(JSON.stringify({ nested: seeds.length, budgets: cases.length, proof: true }));
});

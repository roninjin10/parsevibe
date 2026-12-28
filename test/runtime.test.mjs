import test from "node:test";
import assert from "node:assert/strict";
import { Effect } from "effect";
import { Cursor, frame, parseText } from "../src/runtime.js";
const codec = (endian) =>
  frame(
    {
      endian,
      maxBytes: 6,
      frames: {
        Message: [
          { kind: "u16", key: "length" },
          { kind: "bytes", key: "data", ref: "length" },
          { kind: "sum8", key: "check" },
        ],
      },
    },
    "Message",
  );
for (const endian of ["big", "little"])
  test(endian + " canonical wire order and bounded reads", () => {
    const value = { length: 2, data: Uint8Array.of(9, 11) };
    const bytes = Effect.runSync(codec(endian).encode(value));
    assert.deepEqual(
      [...bytes],
      [...(endian === "big" ? [0, 2] : [2, 0]), 9, 11, 22],
    );
    assert.deepEqual(Effect.runSync(codec(endian).decode(bytes)), value);
    for (let n = 0; n < bytes.length; n++)
      assert.equal(
        Effect.runSync(Effect.flip(codec(endian).decode(bytes.slice(0, n))))
          ._tag,
        "TruncatedInput",
      );
  });

test("payload length is checked against the integer already written", () => {
  let reads = 0;
  const value = {
    get length() {
      return ++reads;
    },
    data: Uint8Array.of(7, 8),
  };
  assert.deepEqual(Effect.runSync(Effect.flip(codec("big").encode(value))), {
    _tag: "RefinementFailed",
    offset: 2,
    detail: "data",
  });
  assert.equal(reads, 1);
});

test("a refinement cannot widen the physical integer range", () => {
  const word = frame(
    {
      endian: "big",
      maxBytes: 1,
      frames: { Word: [{ kind: "u8", key: "n", range: [-1, 300] }] },
    },
    "Word",
  );
  assert.deepEqual(Effect.runSync(word.encode({ n: 255 })), Uint8Array.of(255));
  for (const n of [-1, 256])
    assert.deepEqual(Effect.runSync(Effect.flip(word.encode({ n }))), {
      _tag: "RefinementFailed",
      offset: 0,
      detail: "n",
    });
});

test("decoded byte fields are copied from the input buffer", () => {
  const input = Uint8Array.of(0, 2, 9, 11, 22);
  const decoded = Effect.runSync(codec("big").decode(input));
  input[2] = 0;
  assert.deepEqual([...decoded.data], [9, 11]);
});

test("frame decoding accepts maxBytes and rejects oversized input", () => {
  const exact = Uint8Array.of(0, 3, 1, 2, 3, 9);
  assert.deepEqual(Effect.runSync(codec("big").decode(exact)), {
    length: 3,
    data: Uint8Array.of(1, 2, 3),
  });
  assert.equal(
    Effect.runSync(Effect.flip(codec("big").decode(Uint8Array.of(...exact, 0))))
      ._tag,
    "BoundsExceeded",
  );
});

test("discarded cursor effects leave input unread", () => {
  const program = parseText("x", (cursor) => {
    cursor.take("Identifier");
    return Effect.succeed(0);
  });
  assert.deepEqual(Effect.runSync(Effect.flip(program)), {
    _tag: "TrailingBytes",
    offset: 0,
    detail: "end of text",
  });
});

test("integer matching and offsets are determined at execution", () => {
  const cursor = new Cursor("x 9007199254740992");
  const integer = cursor.integer();
  assert.equal(Effect.runSync(cursor.take("Identifier")), "x");
  assert.deepEqual(Effect.runSync(Effect.flip(integer)), {
    _tag: "BoundsExceeded",
    offset: 2,
    detail: "safe integer",
  });
});

test("the lexer reads an astral character as one token at UTF-16 offsets", () => {
  const cursor = new Cursor("😀x");
  assert.ok(cursor.sees(["=😀"]));
  assert.equal(Effect.runSync(cursor.take("=😀")), "😀");
  assert.equal(cursor.at, 2);
  assert.equal(cursor.word, "x");
});

test("u32 agrees with DataView across both byte orders and rejects overflow", () => {
  const values = [0, 1, 0x7fffffff, 0x80000000, 0xffffffff];
  let seed = 0x13579bdf;
  for (let i = 0; i < 256; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    values.push(seed);
  }
  for (const endian of ["big", "little"]) {
    const word = frame(
      { endian, maxBytes: 4, frames: { Word: [{ kind: "u32", key: "n" }] } },
      "Word",
    );
    const bytes = new Uint8Array(4);
    const view = new DataView(bytes.buffer);
    for (const n of values) {
      view.setUint32(0, n, endian === "little");
      assert.deepEqual(Effect.runSync(word.encode({ n })), bytes);
      assert.deepEqual(Effect.runSync(word.decode(bytes)), { n });
    }
    for (const n of [-1, 0x100000000])
      assert.equal(
        Effect.runSync(Effect.flip(word.encode({ n })))._tag,
        "RefinementFailed",
      );
  }
});

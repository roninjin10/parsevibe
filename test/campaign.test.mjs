import test from "node:test";
import assert from "node:assert/strict";
import { Effect, Result } from "effect";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { analyze } from "../src/lower.mjs";
import { Wire } from "../dist/examples/wire-frame.parse.js";
import { Config } from "../dist/examples/nested-expr.parse.js";
import {
  decodeBearer,
  encodeBearer,
} from "../dist/examples/auth-token.parse.js";

const enc = (text) => Buffer.from(text).toString("base64url");
const header = enc('{"alg":"HS256","typ":"JWT"}');
const signature = Buffer.alloc(32, 0xa5).toString("base64url");
const bearer = (claims, h = header, s = signature) =>
  "Bearer " + h + "." + enc(claims) + "." + s;
const claims = '{"sub":"test","exp":42}';
const good = bearer(claims);
const ok = (program) => Effect.runSync(program);
const failure = (program) => ok(Effect.flip(program));

test("canonical token round trip and strict claims checks", () => {
  const value = ok(decodeBearer(good, 41));
  assert.equal(value.exp, 42);
  assert.equal(value.sub, "test");
  assert.equal(ok(encodeBearer(value, 41)), good);
  for (const raw of [
    good + "=",
    good.replace("Bearer ", "bearer "),
    good + ".",
    bearer(claims, header + "="),
    bearer(claims, enc('{"alg":"none","typ":"JWT"}')),
    bearer(claims, header, signature.slice(0, -1) + "B"),
    bearer('{"sub":"test","sub":"test","exp":42}'),
    bearer('{"exp":42,"sub":"test"}'),
    bearer('{"sub":"test","exp":253402300800}'),
    bearer('{"sub":"test","exp":1.5}'),
    bearer('{"sub":"x/y","exp":42}'),
    bearer("\ufeff" + claims),
    "Bearer " + header + ".wK8." + signature,
    "Bearer " + header + ".AB." + signature,
  ])
    assert.ok(failure(decodeBearer(raw, 1))._tag);
  assert.equal(failure(decodeBearer(good, 42))._tag, "RefinementFailed");
  assert.equal(failure(decodeBearer(good, -1))._tag, "RefinementFailed");
});

test("60,000 deterministically malformed byte and text inputs return typed failures", () => {
  let state = 0xe3b0c442;
  const random = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return state >>> 0;
  };
  const counts = { wire: {}, config: {}, auth: {} };
  function record(group, program) {
    // Effect.result recovers typed failures only. Defects and interruptions fail the test.
    const result = ok(Effect.result(program));
    assert.ok(Result.isFailure(result), "accepted malformed " + group);
    const e = result.failure;
    assert.ok(
      [
        "InvalidMagic",
        "BoundsExceeded",
        "TruncatedInput",
        "RefinementFailed",
        "TrailingBytes",
        "UnexpectedToken",
      ].includes(e._tag),
    );
    assert.ok(Number.isSafeInteger(e.offset) && e.offset >= 0);
    counts[group][e._tag] = (counts[group][e._tag] ?? 0) + 1;
  }
  for (let i = 0; i < 20000; i++) {
    const n = 1 + (random() % 48),
      payload = Uint8Array.from({ length: n }, () => random() & 255);
    const bytes = ok(
      Wire.Header.encode({
        version: 1 + (random() % 3),
        flags: random() & 255,
        length: n,
        payload,
      }),
    );
    let malformed = bytes;
    switch (i % 6) {
      case 0:
        malformed[random() % 4] ^= 1 + (random() % 255);
        break;
      case 1:
        malformed[4] = 4 + (random() % 252);
        break;
      case 2:
        malformed[6] = 255;
        break;
      case 3:
        malformed = bytes.slice(0, random() % bytes.length);
        break;
      case 4:
        malformed[malformed.length - 1] ^= 1 + (random() % 255);
        break;
      default:
        malformed = Uint8Array.from([...bytes, random() & 255]);
    }
    record("wire", Wire.Header.decode(malformed));
    const key = "s" + random().toString(36),
      atom = String(random() % 1000000);
    const config = [
      "(" + atom,
      "{" + key + " " + atom + "}",
      atom + " " + key,
      "[" + key + " " + atom + ")",
      "(".repeat(n) + key + ")".repeat(n - 1),
      "{" + key + ":!}",
    ][i % 6];
    record("config", Config.parse(config));
    const valid = '{"sub":"' + key + '","exp":42}';
    const token = [
      bearer(valid.slice(0, -1)),
      bearer(valid, header, signature + "="),
      bearer(valid, header + "!"),
      bearer(valid.replace('"exp":42', '"exp":-1')),
      bearer(valid.replace(key, key + "/")),
      bearer(valid.replace('"exp":42', '"exp":1')),
      "Bearer " +
        header +
        "." +
        Buffer.from([0xc0, random() & 255]).toString("base64url") +
        "." +
        signature,
      bearer(valid.replace('"exp":', '"exp":5,"exp":')),
    ][i % 8];
    record("auth", decodeBearer(token, 1));
  }
  for (const group of Object.values(counts))
    assert.equal(
      Object.values(group).reduce((a, b) => a + b, 0),
      20000,
    );
  console.log(JSON.stringify({ malformed: 60000, typed: counts, uncaught: 0 }));
});

function campaign(file, args, expected) {
  const r = spawnSync(
    process.execPath,
    ["bin/parsevibe.mjs", "fuzz", file, ...args],
    { encoding: "utf8" },
  );
  assert.equal(r.status, expected, r.stderr + "\n" + r.stdout);
  return r.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

test("Experimental.Fuzz searches arbitrary buffers and checks 20,000 valid frame round trips", () => {
  const runs = campaign(
    "examples/wire-frame.parse",
    ["--executions", "20000"],
    0,
  );
  assert.deepEqual(
    runs.map((r) => r.target),
    ["arbitraryWire", "validWire"],
  );
  for (const r of runs) {
    assert.equal(r.result, "Passed");
    assert.equal(r.stats.executions, 20000);
    assert.deepEqual(r.findings, []);
    console.log(JSON.stringify(r));
  }
});

test("a second fuzz target can be selected and replayed in a fresh process", () => {
  const source = readFileSync("test/fixtures/label-length.parse", "utf8");
  const [name] = analyze({ source }).targets;
  const dir = mkdtempSync("test/replay-");
  const file = dir + "/multi.parse";
  try {
    writeFileSync(file, source + `\nfuzz second = ${name};\n`);
    const select = ["--target", "second"];
    const reports = campaign(file, [...select, "--executions", "100000"], 1);
    assert.deepEqual(reports.map((r) => r.target), ["second"]);
    assert.equal(reports[0].result, "Falsified");
    const [finding] = reports[0].findings;
    const replay = campaign(file, [...select, "--replay", finding.replay], 1);
    assert.deepEqual(replay.map((r) => r.target), ["second"]);
    assert.equal(replay[0].result, "Falsified");
    assert.equal(replay[0].stats.stoppedBy, "Replay");
    assert.equal(replay[0].findings[0].signature, finding.signature);
    assert.deepEqual(replay[0].findings[0].input, finding.input);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync("dist/" + dir, { recursive: true, force: true });
  }
});

test("feedback reaches the planted four-byte label bug, shrinks and replays in a fresh process", () => {
  const fixture = "test/fixtures/label-length.parse";
  const [report] = campaign(
    fixture,
    ["--executions", "100000", "--seed", "1"],
    1,
  );
  assert.equal(report.result, "Falsified");
  assert.ok(report.stats.features.observations >= 6);
  const [f] = report.findings;
  assert.equal(f.signature, "ReturnedFalse");
  assert.ok(f.execution > 1 && f.shrinks > 0);
  assert.notDeepEqual(f.initialInput, f.input);
  assert.deepEqual(f.input, [0x50, 0x56, 0x49, 0x42, 1, 0]);
  const [again] = campaign(fixture, ["--replay", f.replay], 1);
  assert.equal(again.result, "Falsified");
  assert.equal(again.stats.stoppedBy, "Replay");
  assert.equal(again.findings[0].signature, f.signature);
  assert.deepEqual(again.findings[0].input, f.input);
  console.log(JSON.stringify(report));
  console.log(JSON.stringify(again));
});

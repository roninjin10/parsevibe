import test from "node:test";
import assert from "node:assert/strict";
import { Effect } from "effect";
import { Wire } from "../dist/examples/wire-frame.parse.js";
import { frame } from "../src/runtime.js";

test("canonical fixture agrees with independent wire bytes and owns its decoded payload", () => {
  const record = {
    version: 2,
    flags: 0xa5,
    length: 2,
    payload: Uint8Array.of(0xc3, 0x71),
  };
  const bytes = Effect.runSync(Wire.Header.encode(record));
  assert.deepEqual([...bytes], [80, 86, 73, 66, 2, 165, 0, 2, 195, 113, 14]);
  const decoded = Effect.runSync(Wire.Header.decode(bytes));
  bytes.fill(0);
  assert.deepEqual(decoded, record);
  for (const [patch, tag] of [
    [{ version: 4 }, "RefinementFailed"],
    [{ flags: 0.5 }, "RefinementFailed"],
    [{ length: 1 }, "RefinementFailed"],
    [{ length: 4096, payload: new Uint8Array(4096) }, "BoundsExceeded"],
  ])
    assert.equal(
      Effect.runSync(Effect.flip(Wire.Header.encode({ ...record, ...patch })))
        ._tag,
      tag,
    );
});

test("nested frames share the outer budget and checksum only their own prefix", () => {
  const spec = {
    endian: "little",
    maxBytes: 8,
    frames: {
      Outer: [
        { kind: "magic", bytes: [0xff] },
        { kind: "frame", key: "inner", ref: "Inner" },
        { kind: "sum8", key: "outerSum" },
      ],
      Inner: [
        { kind: "u32", key: "sequence" },
        { kind: "sum8", key: "innerSum" },
      ],
    },
  };
  const codec = frame(spec, "Outer");
  const record = { inner: { sequence: 0xfeddccbb } };
  const bytes = Effect.runSync(codec.encode(record));
  assert.deepEqual([...bytes], [255, 187, 204, 221, 254, 98, 195]);
  assert.deepEqual(Effect.runSync(codec.decode(bytes)), record);
  const tight = frame({ ...spec, maxBytes: 6 }, "Outer");
  assert.equal(
    Effect.runSync(Effect.flip(tight.encode(record)))._tag,
    "BoundsExceeded",
  );
});

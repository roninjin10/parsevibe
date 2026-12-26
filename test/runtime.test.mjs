import test from "node:test";
import assert from "node:assert/strict";
import { Effect } from "effect";
import { frame } from "../src/runtime.js";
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

test("decoded byte fields are copied from the input buffer", () => {
  const input = Uint8Array.of(0, 2, 9, 11, 22);
  const decoded = Effect.runSync(codec("big").decode(input));
  input[2] = 0;
  assert.deepEqual([...decoded.data], [9, 11]);
});

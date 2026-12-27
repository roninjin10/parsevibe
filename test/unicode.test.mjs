import test from "node:test";
import assert from "node:assert/strict";
import { Effect } from "effect";
import { parseText, segmentText, textSegment } from "../src/runtime.js";

// Widths are written by hand so expected offsets never come from the lexer.
// [text, UTF-16 units, UTF-8 bytes, key accepted by Cursor.take]
const TOKENS = [
  ["name", 4, 4, "Identifier"],
  ["x_2-y", 5, 5, "Identifier"],
  ["408", 3, 3, "Integer"],
  ["-17", 3, 3, "Integer"],
  ["\u00e9", 1, 2, "=\u00e9"], // precomposed e acute
  ["\u0301", 1, 2, "=\u0301"], // combining acute, a token of its own
  ["\u0416", 1, 2, "=\u0416"], // Cyrillic
  ["\u0928", 1, 3, "=\u0928"], // Devanagari
  ["\u8a9e", 1, 3, "=\u8a9e"], // Han
  ["\u200d", 1, 3, "=\u200d"], // zero-width joiner is not whitespace
  ["\u{10437}", 2, 4, "=\u{10437}"], // Deseret, an astral letter
  ["\u{1f600}", 2, 4, "=\u{1f600}"], // emoji
];
const GAPS = [
  [" ", 1, 1],
  ["\r\n", 2, 2],
  ["\u00a0", 1, 2],
  ["\u2028", 1, 3],
  ["\u3000", 1, 3],
  ["\ufeff", 1, 3],
];
const KEYS = [...new Set(TOKENS.map(([, , , key]) => key))];

function sample(seed) {
  let state = Math.imul(seed, 0x9e3779b1) >>> 0;
  function draw(limit) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * limit);
  }
  let text = "";
  let units = 0;
  let octets = 0;
  const tokens = [];
  const boundaries = new Map(); // UTF-8 character boundary -> UTF-16 offset
  function append([piece, width, bytes]) {
    // Only the ASCII pieces have equal widths, and each unit ends a character.
    if (width === bytes)
      for (let i = 1; i < width; i++) boundaries.set(octets + i, units + i);
    text += piece;
    units += width;
    octets += bytes;
    boundaries.set(octets, units);
  }
  function gaps(count) {
    for (let i = 0; i < count; i++) append(GAPS[draw(GAPS.length)]);
  }
  let afterWord = false;
  for (let left = 1 + draw(12); left > 0; left--) {
    const token = TOKENS[draw(TOKENS.length)];
    const [word, , , key] = token;
    const isWord = !key.startsWith("=");
    // Adjacent ASCII words could merge. Everything else may touch.
    gaps(afterWord && isWord ? 1 + draw(2) : draw(3));
    tokens.push({ word, key, at: units });
    append(token);
    afterWord = isWord;
  }
  gaps(draw(2));
  return { seed, text, units, octets, tokens, boundaries };
}

function property(name, check) {
  test(name, () => {
    const replay = process.env.PARSEVIBE_SEED;
    const seeds =
      replay === undefined
        ? Array.from({ length: 256 }, (_, i) => i + 1)
        : [Number(replay)];
    for (const seed of seeds) {
      assert.ok(Number.isInteger(seed) && seed > 0 && seed <= 0xffffffff);
      const input = sample(seed);
      try {
        check(input);
      } catch (cause) {
        throw new Error(
          `PARSEVIBE_SEED=${seed} node --test test/unicode.test.mjs\ntext ${JSON.stringify(input.text)}`,
          { cause },
        );
      }
    }
  });
}

const sequence = (keys) => (cursor) =>
  Effect.gen(function* () {
    const words = [];
    for (const key of keys) words.push(yield* cursor.take(key));
    return words;
  });
const rejection = (text, keys) =>
  Effect.runSync(Effect.flip(parseText(text, sequence(keys))));

// Cursor has no rewind. A choice backtracks because a failed take consumes nothing.
property("ordered choice recovers at the same offset after every failed alternative", ({ text, tokens }) => {
  const rule = (cursor) =>
    Effect.gen(function* () {
      const words = [];
      for (const { key, at } of tokens) {
        for (const wrong of KEYS.filter((other) => other !== key))
          assert.deepEqual(yield* Effect.flip(cursor.take(wrong)), {
            _tag: "UnexpectedToken",
            offset: at,
            detail: wrong,
          });
        words.push(yield* cursor.take(key));
      }
      return words;
    });
  assert.deepEqual(
    Effect.runSync(parseText(text, rule)),
    tokens.map(({ word }) => word),
  );
});

property("truncated, replaced and unread tokens fail at their UTF-16 offsets", ({ text, units, tokens }) => {
  const keys = tokens.map(({ key }) => key);
  tokens.forEach(({ word, key, at }, i) => {
    const before = text.slice(0, at);
    const replaced = before + "?" + text.slice(at + word.length);
    assert.deepEqual(rejection(before, keys), { _tag: "TruncatedInput", offset: at, detail: key });
    assert.deepEqual(rejection(replaced, keys), { _tag: "UnexpectedToken", offset: at, detail: key });
    assert.deepEqual(rejection(text, keys.slice(0, i)), {
      _tag: "TrailingBytes",
      offset: at,
      detail: "end of text",
    });
  });
  // Trailing whitespace counts toward the end offset.
  assert.deepEqual(rejection(text, [...keys, "Integer"]), {
    _tag: "TruncatedInput",
    offset: units,
    detail: "Integer",
  });
});

property("a text segment decodes exactly when it ends on a character boundary", ({ seed, text, octets, boundaries }) => {
  const utf8 = new TextEncoder().encode(text);
  const encode = (bytes) =>
    btoa(String.fromCharCode(...bytes))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "");
  assert.equal(utf8.length, octets);
  assert.equal(textSegment(text), encode(utf8));
  for (let cut = 1; cut <= octets; cut++) {
    const decoded = segmentText(encode(utf8.subarray(0, cut)), seed);
    if (boundaries.has(cut))
      assert.equal(Effect.runSync(decoded), text.slice(0, boundaries.get(cut)), `byte cut ${cut}`);
    else
      assert.deepEqual(
        Effect.runSync(Effect.flip(decoded)),
        { _tag: "RefinementFailed", offset: seed, detail: "expected canonical base64url UTF-8" },
      );
  }
});

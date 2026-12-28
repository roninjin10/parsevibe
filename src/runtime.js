import { Effect } from "effect";
import * as Fuzz from "vibelang-runtime/experimental/Fuzz";

export const issue = (_tag, offset, detail) => ({ _tag, offset, detail });
const fail = (tag, offset, detail) => Effect.fail(issue(tag, offset, detail));
const widths = { u8: 1, u16: 2, u32: 4 };

function byteSum(bytes, start, end) {
  let sum = 0;
  for (let p = start; p < end; p++) sum = (sum + bytes[p]) & 255;
  return sum;
}

// Each run owns its cursor. Fields are copied out of the caller's buffer.
export function frame(spec, name) {
  const little = spec.endian === "little";
  function read(type, bytes, cursor) {
    return Effect.gen(function* () {
      const value = Object.create(null);
      const start = cursor.at;
      for (const field of spec.frames[type]) {
        const { kind, key } = field;
        const at = cursor.at;
        if (kind === "magic") {
          for (const [i, expected] of field.bytes.entries()) {
            if (cursor.at >= bytes.length)
              return yield* fail("TruncatedInput", cursor.at, "magic");
            const actual = bytes[cursor.at++];
            yield* Fuzz.score(
              type + ":magic-distance:" + i,
              -Math.abs(actual - expected),
            );
            if (actual !== expected)
              return yield* fail(
                "InvalidMagic",
                cursor.at - 1,
                "magic " + (i + 1),
              );
            yield* Fuzz.observe(type + ":magic:" + (i + 1));
          }
        } else if (kind === "frame") {
          value[key] = yield* read(field.ref, bytes, cursor);
        } else {
          const size =
            kind === "bytes" ? value[field.ref] : (widths[kind] ?? 1);
          if (size > spec.maxBytes - at)
            return yield* fail("BoundsExceeded", at, key);
          if (size > bytes.length - at)
            return yield* fail("TruncatedInput", at, key);
          cursor.at += size;
          if (kind === "bytes") {
            yield* Fuzz.observe(type + ":bounds:" + key);
            value[key] = Uint8Array.from(bytes.subarray(at, cursor.at));
          } else if (kind === "sum8") {
            if (bytes[at] !== byteSum(bytes, start, at))
              return yield* fail("RefinementFailed", at, key);
          } else {
            let n = 0;
            for (let i = 0; i < size; i++)
              n = n * 256 + bytes[at + (little ? size - i - 1 : i)];
            if (field.range) {
              if (n < field.range[0] || n > field.range[1])
                return yield* fail("RefinementFailed", at, key);
              yield* Fuzz.observe(type + ":range:" + key);
            }
            value[key] = n;
          }
        }
      }
      return { ...value };
    });
  }

  function write(type, value, bytes) {
    return Effect.gen(function* () {
      const start = bytes.length;
      const integers = Object.create(null);
      if (!value || typeof value !== "object")
        return yield* fail("RefinementFailed", start, type);
      for (const field of spec.frames[type]) {
        const { kind, key } = field;
        const at = bytes.length;
        const n = key === undefined ? undefined : value[key];
        if (kind === "frame") {
          yield* write(field.ref, n, bytes);
          continue;
        }
        if (
          kind === "bytes" &&
          (!(n instanceof Uint8Array) || n.length !== integers[field.ref])
        ) {
          return yield* fail("RefinementFailed", at, key);
        }
        const size =
          kind === "magic"
            ? field.bytes.length
            : kind === "bytes"
              ? n.length
              : (widths[kind] ?? 1);
        if (size > spec.maxBytes - at)
          return yield* fail("BoundsExceeded", at, key ?? "magic");
        if (kind === "magic" || kind === "bytes") {
          for (const byte of kind === "magic" ? field.bytes : n)
            bytes.push(byte);
        } else if (kind === "sum8") {
          bytes.push(byteSum(bytes, start, at));
        } else {
          const { range } = field;
          if (
            !Number.isInteger(n) ||
            n < 0 ||
            n >= 256 ** size ||
            (range && (n < range[0] || n > range[1]))
          )
            return yield* fail("RefinementFailed", at, key);
          integers[key] = n;
          for (let i = 0; i < size; i++)
            bytes.push((n >>> (8 * (little ? i : size - i - 1))) & 255);
        }
      }
    });
  }

  return {
    decode: (bytes) =>
      Effect.gen(function* () {
        if (!(bytes instanceof Uint8Array))
          return yield* fail("RefinementFailed", 0, "Uint8Array required");
        if (bytes.length > spec.maxBytes)
          return yield* fail("BoundsExceeded", 0, name);
        const cursor = { at: 0 };
        const value = yield* read(name, bytes, cursor);
        if (cursor.at !== bytes.length)
          return yield* fail("TrailingBytes", cursor.at, name);
        return value;
      }),
    encode: (value) =>
      Effect.gen(function* () {
        const bytes = [];
        yield* write(name, value, bytes);
        return Uint8Array.from(bytes);
      }),
  };
}

// Sticky matching keeps offsets in UTF-16 units and never slices the remaining input.
export class Cursor {
  constructor(text) {
    this.text = text;
    this.lexer = /\s+|[A-Za-z_][A-Za-z_0-9-]*|-?[0-9]+|[\s\S]/guy;
    this.advance();
  }
  advance() {
    let token;
    do {
      token = this.lexer.exec(this.text);
    } while (token && /^\s/.test(token[0]));
    this.at = token?.index ?? this.text.length;
    this.word = token?.[0] ?? "";
    this.kind = !token
      ? "end"
      : /^[A-Za-z_]/.test(this.word)
        ? "Identifier"
        : /^-?\d/.test(this.word)
          ? "Integer"
          : "symbol";
  }
  sees(keys) {
    return keys.includes(this.kind) || keys.includes("=" + this.word);
  }
  take(key) {
    return Effect.suspend(() => {
      if (!this.sees([key]))
        return fail(
          this.kind === "end" ? "TruncatedInput" : "UnexpectedToken",
          this.at,
          key,
        );
      const word = this.word;
      this.advance();
      return Effect.succeed(word);
    });
  }
  integer() {
    return Effect.suspend(() => {
      const at = this.at;
      return Effect.flatMap(this.take("Integer"), (word) => {
        const n = Number(word);
        return Number.isSafeInteger(n)
          ? Effect.succeed(n)
          : fail("BoundsExceeded", at, "safe integer");
      });
    });
  }
}

export function parseText(text, rule) {
  return Effect.gen(function* () {
    if (typeof text !== "string")
      return yield* fail("RefinementFailed", 0, "string required");
    const cursor = new Cursor(text);
    const value = yield* rule(cursor, 0);
    if (cursor.kind !== "end")
      return yield* fail("TrailingBytes", cursor.at, "end of text");
    return value;
  });
}
export { segmentText, textSegment } from "./segments.js";

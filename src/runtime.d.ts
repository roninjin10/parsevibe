import type { Effect } from "effect";
export type ParseErrorTag =
  | "TruncatedInput"
  | "InvalidMagic"
  | "BoundsExceeded"
  | "RefinementFailed"
  | "TrailingBytes"
  | "UnexpectedToken";
export type ParseError = {
  readonly _tag: ParseErrorTag;
  readonly offset: number;
  readonly detail: string;
};
/** @throws {never} */
export function issue(
  tag: ParseErrorTag,
  offset: number,
  detail: string,
): ParseError;
export interface Codec<T> {
  decode(bytes: Uint8Array): Effect.Effect<T, ParseError>;
  encode(value: T): Effect.Effect<Uint8Array, ParseError>;
}
interface Field {
  readonly kind: "magic" | "u8" | "u16" | "u32" | "bytes" | "sum8" | "frame";
  readonly key?: string;
  readonly ref?: string;
  readonly bytes?: readonly number[];
  readonly range?: readonly [number, number];
}
export interface Layout {
  readonly endian: "big" | "little";
  readonly maxBytes: number;
  readonly frames: Readonly<Record<string, readonly Field[]>>;
}
/** @throws {never} */
export function frame<T>(spec: Layout, name: string): Codec<T>;
export interface Cursor {
  readonly at: number;
  readonly kind: string;
  /** @throws {never} */
  sees(keys: readonly string[]): boolean;
  take(key: string): Effect.Effect<string, ParseError>;
  integer(): Effect.Effect<number, ParseError>;
}
export function parseText<T>(
  text: string,
  rule: (cursor: Cursor, depth: number) => Effect.Effect<T, ParseError>,
): Effect.Effect<T, ParseError>;
export function segmentText(
  segment: string,
  offset: number,
): Effect.Effect<string, ParseError>;
/** @throws {never} */
export function textSegment(text: string): string;

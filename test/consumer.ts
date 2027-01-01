import { Effect } from "effect";
import { analyze } from "parsevibe/lower";
import type { ParseError } from "parsevibe/runtime";
import { Wire } from "../dist/examples/wire-frame.parse.js";
import { Config, type Node } from "../dist/examples/nested-expr.parse.js";
import {
  decodeBearer,
  encodeBearer,
  type Token,
  type Subject,
} from "../dist/examples/auth-token.parse.js";

export function inspect(source: string) {
  const result = analyze({ fileName: "sample.parse", source });
  if (result.diagnostics.length) return result.diagnostics;
  const offsets: (number | string)[] = result.protocols.flatMap(({ frames }) =>
    Object.values(frames).flat().map((field) => field.offset),
  );
  const calls: (readonly string[])[] = result.grammars.map(
    ({ graph, entry }) => graph[entry],
  );
  const targets: readonly string[] = result.targets;
  return { offsets, calls, targets };
}

const bytes: Effect.Effect<Uint8Array, ParseError> = Wire.Header.encode({
  version: 1,
  flags: 0,
  length: 1,
  payload: Uint8Array.of(0),
});
const tree: Effect.Effect<Node, ParseError> = Config.parse("(1)");
const token: Effect.Effect<Token, ParseError> = decodeBearer(
  "Bearer example",
  0,
);
export const roundTrip = Effect.flatMap(token, (t) => encodeBearer(t, 0));
export const subject: Effect.Effect<Subject, ParseError> = Effect.map(
  token,
  (t) => t.sub,
);
// @ts-expect-error A raw string has not passed the subject refinement.
const forged: Subject = "unvalidated";
// @ts-expect-error Payloads are byte buffers.
Wire.Header.encode({ version: 1, flags: 0, length: 2, payload: "aa" });
export { bytes, tree };

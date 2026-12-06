import { Effect } from "effect";
import type { ParseError } from "parsevibe/runtime";
import { Wire } from "../dist/examples/wire-frame.parse.js";
import { Config, type Node } from "../dist/examples/nested-expr.parse.js";
import {
  decodeBearer,
  encodeBearer,
  type Token,
  type Subject,
} from "../dist/examples/auth-token.parse.js";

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

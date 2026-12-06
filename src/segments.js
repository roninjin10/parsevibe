import { Effect } from "effect";
import { Buffer } from "node:buffer";

// TextDecoder's fatal mode rejects ill-formed UTF-8. Preserving the BOM lets the
// canonical JSON comparison reject it instead of silently dropping three bytes.
export function segmentText(segment, offset) {
  const invalid = (detail) => ({ _tag: "RefinementFailed", offset, detail });
  return Effect.try({
    try() {
      if (!/^[A-Za-z0-9_-]+$/.test(segment) || segment.length % 4 === 1)
        throw invalid("base64url alphabet");
      const bytes = Buffer.from(segment, "base64url");
      if (bytes.toString("base64url") !== segment)
        throw invalid("noncanonical base64url");
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
        bytes,
      );
    },
    catch: () => invalid("expected canonical base64url UTF-8"),
  });
}

export function textSegment(text) {
  return Buffer.from(text, "utf8").toString("base64url");
}

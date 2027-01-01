import { checkCycles, reject, unique } from "./source.mjs";

const integers = new Map([
  ["u8", 1],
  ["u16", 2],
  ["u32", 4],
]);
const quote = JSON.stringify;

function readFrame(r) {
  const fields = [],
    keys = new Map();
  r.need("{");
  while (!r.eat("}")) {
    const key = r.name();
    if (key.text === "magic" && r.word !== ":") {
      const bytes = [];
      while (/^(0[xX]|\d|-)/.test(r.word)) {
        const token = r.next();
        if (!/^0x[\da-f]+$/i.test(token.text) || Number(token.text) > 255)
          reject(token, "PR1006", "Expected a hexadecimal byte in 0..255");
        bytes.push(Number(token.text));
      }
      if (!bytes.length)
        reject(key, "PR1006", "Expected at least one magic byte");
      fields.push({ kind: "magic", bytes });
    } else {
      r.need(":");
      const token = r.name(),
        kind = token.text;
      const field = { key: key.text, kind, token };
      if (kind === "bytes") {
        r.need("[");
        const ref = r.name();
        r.need("]");
        if (!integers.has(keys.get(ref.text)?.kind))
          reject(
            ref,
            "PR1002",
            "Length must name an earlier integer field: " + ref.text,
          );
        field.ref = ref.text;
      } else if (integers.has(kind) && r.eat("where")) {
        const start = r.token,
          range = /^(\d+)\s*\.\.\s*(\d+)\b/.exec(r.source.slice(start.start));
        if (!range)
          reject(start, "PR1000", "Expected inclusive integer range lo..hi");
        // The scanner can combine dots with adjacent digits in compact ranges.
        // Never consume a numeric token past the matched integer (e.g. 3.5).
        const end = start.start + range[0].length;
        while (r.token.start < end) {
          const token = r.next();
          if (token.end > end)
            reject(token, "PR1000", "Expected inclusive integer range lo..hi");
        }
        field.range = range.slice(1).map(Number);
        if (
          field.range[0] > field.range[1] ||
          field.range[1] >= 256 ** integers.get(kind)
        )
          reject(start, "PR1000", "Refinement outside " + kind);
      } else if (!integers.has(kind) && kind !== "sum8") {
        field.kind = "frame";
        field.ref = kind;
      }
      unique(keys, key, "field");
      keys.set(key.text, field);
      fields.push(field);
    }
    r.eat(";");
  }
  return fields;
}

export function protocol(r, start, name) {
  const frames = new Map(),
    names = new Map(),
    settings = new Map();
  let endian = "big",
    maxBytes;
  r.need("{");
  while (!r.eat("}")) {
    const token = r.next();
    if (token.text === "frame") {
      const id = r.name();
      unique(names, id, "frame");
      frames.set(id.text, readFrame(r));
    } else {
      unique(settings, token, "setting");
      if (token.text === "maxBytes") maxBytes = r.bound();
      else if (token.text === "endian") {
        const order = r.next();
        endian = order.text;
        if (endian !== "little" && endian !== "big")
          reject(order, "PR1000", "Expected big or little");
      } else reject(token, "PR1000", "Expected frame, endian or maxBytes");
    }
    r.eat(";");
  }
  if (maxBytes === undefined)
    reject(name, "PR1005", "Specify maxBytes for the complete protocol");
  if (!frames.size)
    reject(name, "PR1000", "Protocol requires at least one frame");
  const edges = new Map();
  for (const [id, fields] of frames) {
    const refs = fields.filter((f) => f.kind === "frame");
    for (const f of refs)
      if (!frames.has(f.ref))
        reject(f.token, "PR1003", "Unknown frame " + f.ref);
    edges.set(
      id,
      refs.map((f) => f.ref),
    );
  }
  const dependencyOrder = checkCycles(edges, names, "Recursive wire layout");
  const ns = "$pv_" + name.text,
    layout = ns + "_layout";
  // Emit codecs and inspection metadata from the same token-free fields.
  const spec = [...frames].map(([id, fields]) => [
    id,
    fields.map(({ token, ...field }) => field),
  ]);
  const entries = spec.map(
    ([id, fields]) => "[" + quote(id) + "]:" + quote(fields),
  );
  let code =
    "import * as " +
    ns +
    ' from "parsevibe/runtime"; const ' +
    layout +
    " = {endian:" +
    quote(endian) +
    ",maxBytes:" +
    maxBytes +
    ",frames:{" +
    entries.join(",") +
    "}} as const; ";
  const codecNames = [];
  for (const [id, fields] of spec) {
    const members = fields
      .filter((f) => f.key && f.kind !== "sum8")
      .map(
        (f) =>
          quote(f.key) +
          ": " +
          (f.kind === "frame"
            ? ns + "_" + f.ref
            : f.kind === "bytes"
              ? "Uint8Array"
              : "number"),
      );
    code += "type " + ns + "_" + id + " = {" + members.join("; ") + "}; ";
    codecNames.push(
      "[" +
        quote(id) +
        "]: " +
        ns +
        ".frame<" +
        ns +
        "_" +
        id +
        ">(" +
        layout +
        "," +
        quote(id) +
        ")",
    );
  }
  code += "export const " + name.text + " = {" + codecNames.join(", ") + "};";
  r.edit(start.start, r.tokens[r.i - 1].end, code);
  const fixedSizes = new Map();

  function width(f) {
    return (
      integers.get(f.kind) ??
      (f.kind === "magic"
        ? f.bytes.length
        : f.kind === "sum8"
          ? 1
          : f.kind === "frame"
            ? fixedSizes.get(f.ref)
            : NaN)
    );
  }
  for (const id of dependencyOrder)
    fixedSizes.set(
      id,
      frames.get(id).reduce((n, f) => n + width(f), 0),
    );
  const layouts = Object.fromEntries(
    spec.map(([id, fields]) => {
      let numeric = 0,
        dynamic = [];
      return [
        id,
        fields.map((f) => {
          const offset = dynamic.length
            ? [numeric, ...dynamic].join(" + ")
            : numeric;
          const size = width(f);
          if (Number.isFinite(size)) numeric += size;
          else dynamic.push(f.kind === "bytes" ? f.ref : "size(" + f.key + ")");
          return { offset, ...f };
        }),
      ];
    }),
  );
  return { name: name.text, endian, maxBytes, frames: layouts };
}

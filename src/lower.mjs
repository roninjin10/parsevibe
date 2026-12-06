import { Reader, SyntaxDiagnostic, render } from "./source.mjs";
import { protocol } from "./protocol.mjs";
import { grammar } from "./grammar.mjs";

export function analyze({ source }) {
  const r = new Reader(source),
    protocols = [],
    grammars = [],
    targets = [];
  let nesting = 0;
  try {
    while (r.word) {
      const start = r.token;
      const exported = r.word === "export";
      const i = r.i + Number(exported),
        keyword = r.tokens[i],
        id = r.tokens[i + 1],
        next = r.tokens[i + 2];
      if (
        !nesting &&
        !start.template &&
        keyword &&
        id &&
        id.line === keyword.line &&
        /^[A-Za-z_$][\w$]*$/.test(id.text) &&
        r.tokens[r.i - 1]?.text !== "." &&
        ((["grammar", "protocol"].includes(keyword.text) &&
          next?.text === "{") ||
          (keyword.text === "fuzz" && next?.text === "="))
      ) {
        r.i = i + 2;
        if (keyword.text === "protocol") protocols.push(protocol(r, start, id));
        else if (keyword.text === "grammar")
          grammars.push(grammar(r, start, id));
        else {
          r.edit(start.start, keyword.end, "export const");
          targets.push(id.text);
        }
      } else {
        const t = r.next().text;
        if (["{", "[", "("].includes(t)) nesting++;
        if (["}", "]", ")"].includes(t)) nesting--;
      }
    }
    return {
      ...render(source, r.edits),
      diagnostics: [],
      protocols,
      grammars,
      targets,
    };
  } catch (e) {
    if (!(e instanceof SyntaxDiagnostic)) throw e;
    return {
      code: source,
      segments: [],
      diagnostics: [e.diagnostic],
      protocols,
      grammars,
      targets,
    };
  }
}
export function lower(input) {
  const { code, segments, diagnostics } = analyze(input);
  return { code, segments, diagnostics };
}

import { reject, unique, checkCycles } from "./source.mjs";

const builtin = new Set(["Integer", "Identifier"]);
const quote = JSON.stringify;

function alternatives(r) {
  const cases = [];
  while (r.word !== "}") {
    const token = r.need("case"),
      parts = [],
      locals = new Map();
    while (r.word !== "{") {
      let bind;
      if (r.tokens[r.i + 1]?.text === ":") {
        bind = r.name();
        r.need(":");
        unique(locals, bind, "binding");
        if (bind.text.startsWith("$"))
          reject(bind, "PR1000", "$ is reserved in production bindings");
      }
      const atom = r.next();
      let terminal;
      if (atom.string !== undefined) {
        if (!/^(?:[A-Za-z_][\w-]*|-?\d+|[^\s\w])$/u.test(atom.string))
          reject(
            atom,
            "PR1000",
            "A literal must match one nonempty lexer token",
          );
        terminal = "=" + atom.string;
      } else if (builtin.has(atom.text)) terminal = atom.text;
      else if (!/^[\w$]+$/.test(atom.text))
        reject(atom, "PR1000", "Expected terminal or rule name");
      parts.push({ atom, bind: bind?.text, terminal, many: r.eat("*") });
    }
    const { open } = r.block();
    cases.push({ token, parts, open });
    r.eat(";");
  }
  return cases;
}

function analyzeRules(rules, names) {
  const nullable = new Set(),
    first = new Map(),
    graph = new Map(),
    left = new Map();
  for (const [id, rule] of rules) {
    first.set(id, new Set());
    const refs = new Set();
    for (const c of rule.cases)
      for (const p of c.parts) {
        if (!p.terminal && !rules.has(p.atom.text))
          reject(p.atom, "PR1003", "Unknown rule " + p.atom.text);
        if (!p.terminal) refs.add(p.atom.text);
      }
    graph.set(id, refs);
  }
  const optional = (p) => p.many || (!p.terminal && nullable.has(p.atom.text));
  let changed;
  do {
    changed = false;
    for (const [id, rule] of rules) {
      if (
        !nullable.has(id) &&
        rule.cases.some((c) => c.parts.every(optional))
      ) {
        nullable.add(id);
        changed = true;
      }
    }
  } while (changed);

  function heads(parts) {
    const result = [];
    for (const p of parts) {
      result.push(p);
      if (!optional(p)) break;
    }
    return result;
  }
  for (const [id, rule] of rules)
    left.set(
      id,
      rule.cases.flatMap((c) =>
        heads(c.parts)
          .filter((p) => !p.terminal)
          .map((p) => p.atom.text),
      ),
    );
  checkCycles(left, names, "Left recursion");
  const starts = (p) => (p.terminal ? [p.terminal] : first.get(p.atom.text));
  do {
    changed = false;
    for (const [id, rule] of rules) {
      const set = first.get(id),
        size = set.size;
      for (const c of rule.cases)
        for (const p of heads(c.parts))
          for (const key of starts(p)) set.add(key);
      if (size !== set.size) changed = true;
    }
  } while (changed);
  function intersects(a, b) {
    if (a === b) return true;
    if (!a.startsWith("=")) [a, b] = [b, a];
    return (
      a.startsWith("=") &&
      ((b === "Identifier" && /^[A-Za-z_]/.test(a.slice(1))) ||
        (b === "Integer" && /^-?\d/.test(a.slice(1))))
    );
  }
  for (const rule of rules.values()) {
    const seen = new Set();
    for (const c of rule.cases) {
      c.keys = [...new Set(heads(c.parts).flatMap((p) => [...starts(p)]))];
      c.nullable = c.parts.every(optional);
      if (c.nullable && c !== rule.cases.at(-1))
        reject(c.token, "PR1007", "Place the nullable case last");
      for (const key of c.keys) {
        if ([...seen].some((other) => intersects(key, other)))
          reject(c.token, "PR1007", "Ambiguous lookahead " + key);
      }
      for (const key of c.keys) seen.add(key);
      for (const [i, p] of c.parts.entries()) {
        if (!p.many) continue;
        if (!p.terminal && nullable.has(p.atom.text))
          reject(p.atom, "PR1007", "Cannot repeat a nullable rule");
        p.keys = [...starts(p)];
        const next = c.parts[i + 1];
        if (!next || optional(next)) continue;
        // A literal can cover one token of a class, but never the whole class.
        const consumed = (key) =>
          p.keys.includes(key) ||
          (key.startsWith("=") && p.keys.some((k) => intersects(k, key)));
        if ([...starts(next)].every(consumed))
          reject(next.atom, "PR1007", "Repetition consumes required lookahead");
      }
    }
  }
  return Object.fromEntries([...graph].map(([id, refs]) => [id, [...refs]]));
}

export function grammar(r, start, name) {
  const ns = "$pv_" + name.text,
    rules = new Map(),
    names = new Map();
  let depth;
  const open = r.need("{");
  r.edit(
    start.start,
    open.end,
    "import * as " + ns + ' from "parsevibe/runtime";',
  );
  while (r.word !== "}") {
    const key = r.next();
    if (key.text === "maxDepth") {
      if (depth !== undefined) reject(key, "PR1004", "Duplicate maxDepth");
      depth = r.bound();
      r.edit(key.start, r.tokens[r.i - 1].end, "");
    } else if (key.text === "ast") {
      r.name();
      while (r.word !== "{") r.next();
      r.block();
      r.edit(key.start, key.end, "export data");
    } else if (key.text === "rule") {
      const id = r.name();
      unique(names, id, "rule");
      if (builtin.has(id.text))
        reject(id, "PR1004", "Reserved terminal name " + id.text);
      r.need("-");
      r.need(">");
      const retStart = r.token;
      if (r.word === "{")
        reject(retStart, "PR1000", "Expected a rule return type");
      while (r.word !== "{") r.next();
      const retEnd = r.tokens[r.i - 1],
        body = r.need("{");
      const cases = alternatives(r);
      if (!cases.length) reject(id, "PR1000", "Rule requires a case");
      rules.set(id.text, {
        id,
        key,
        retStart,
        retEnd,
        body,
        cases,
        close: r.need("}"),
      });
    } else reject(key, "PR1000", "Expected maxDepth, ast or rule");
    r.eat(";");
  }
  const close = r.need("}");
  if (!rules.size) reject(name, "PR1000", "Grammar requires an entry rule");
  const graph = analyzeRules(rules, names);
  for (const [id, rule] of rules) {
    r.edit(
      rule.key.start,
      rule.retStart.start,
      "effect function " +
        ns +
        "_" +
        id +
        "($c: " +
        ns +
        ".Cursor, $d: number): ",
    );
    const guard =
      depth === undefined
        ? ""
        : "if ($d > " +
          depth +
          ") throw " +
          ns +
          '.issue("BoundsExceeded",$c.at,"maxDepth"); ';
    r.edit(rule.retEnd.end, rule.body.end, "!" + ns + ".ParseError { " + guard);
    for (const c of rule.cases) {
      let code = c.nullable ? "{ " : "if ($c.sees(" + quote(c.keys) + ")) { ";
      for (const p of c.parts) {
        const call =
          p.terminal === "Integer"
            ? "$c.integer()"
            : p.terminal
              ? "$c.take(" + quote(p.terminal) + ")"
              : ns + "_" + p.atom.text + "($c,$d+1)";
        if (p.many) {
          const t =
            p.terminal === "Integer"
              ? "number"
              : p.terminal
                ? "string"
                : r.source
                    .slice(
                      rules.get(p.atom.text).retStart.start,
                      rules.get(p.atom.text).retEnd.end,
                    )
                    .replace(/\s+/g, " ");
          if (p.bind) code += "const " + p.bind + ": Array<" + t + "> = []; ";
          code +=
            "while ($c.sees(" +
            quote(p.keys) +
            ")) { " +
            (p.bind
              ? p.bind + ".push(try " + call + ");"
              : "try " + call + ";") +
            " } ";
        } else
          code +=
            (p.bind ? "const " + p.bind + " = " : "") + "try " + call + "; ";
      }
      r.edit(c.token.start, c.open.end, code);
    }
    r.edit(
      rule.close.start,
      rule.close.end,
      "throw " +
        ns +
        '.issue($c.kind === "end" ? "TruncatedInput" : "UnexpectedToken",$c.at,' +
        quote(id) +
        "); }",
    );
  }
  const entry = rules.keys().next().value;
  r.edit(
    close.start,
    close.end,
    "export const " +
      name.text +
      " = { parse: (text: string) => " +
      ns +
      ".parseText(text," +
      ns +
      "_" +
      entry +
      ") };",
  );
  return { name: name.text, entry, maxDepth: depth ?? null, graph };
}

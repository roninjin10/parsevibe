import { ts } from "./typescript.cjs";

const K = ts.SyntaxKind;
export class SyntaxDiagnostic extends Error {
  constructor(token, code, message) {
    super(message);
    this.diagnostic = { line: token.line, column: token.column, code, message };
  }
}
export function reject(token, code, message) {
  throw new SyntaxDiagnostic(token, code, message);
}

export function lex(source) {
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    true,
    ts.LanguageVariant.Standard,
    source,
  );
  const tokens = [],
    templates = [];
  let braces = 0,
    line = 1,
    bol = 0,
    counted = 0;
  let previous = "",
    member = false,
    regexStarts;
  function isRegex(start) {
    // TypeScript resolves division versus a regex from the enclosing statement.
    // Consult its parser for ambiguous slashes (e.g. after a control-flow head).
    if (!regexStarts) {
      regexStarts = new Set();
      const file = ts.createSourceFile(
        "module.ts",
        source,
        ts.ScriptTarget.Latest,
        false,
        ts.ScriptKind.TS,
      );
      const todo = [file];
      while (todo.length) {
        const node = todo.pop();
        if (ts.isRegularExpressionLiteral(node))
          regexStarts.add(node.getStart(file));
        else
          ts.forEachChild(node, (child) => {
            todo.push(child);
          });
      }
    }
    return regexStarts.has(start);
  }
  while (true) {
    let kind = scanner.scan();
    const start = scanner.getTokenPos();
    if (kind === K.CloseBraceToken && templates.at(-1) === braces) {
      kind = scanner.reScanTemplateToken(false);
      if (kind === K.TemplateTail) templates.pop();
    } else if (kind === K.TemplateHead) templates.push(braces);
    else if (kind === K.OpenBraceToken) braces++;
    else if (kind === K.CloseBraceToken) braces--;
    else if (
      (kind === K.SlashToken || kind === K.SlashEqualsToken) &&
      (/^(?:|=|=>|\(|\[|\{|,|:|;|&&|\|\||\?)$/.test(previous) ||
        // `o.return / 2` and `o?.return / 2` divide; only the keyword starts a regex.
        (!member && /^(?:return|throw|case)$/.test(previous)) ||
        isRegex(start))
    ) {
      kind = scanner.reScanSlashToken();
    }
    while (counted < start) {
      const c = source[counted++];
      if (
        c === "\n" ||
        c === "\u2028" ||
        c === "\u2029" ||
        (c === "\r" && source[counted] !== "\n")
      ) {
        line++;
        bol = counted;
      }
    }
    const text = scanner.getTokenText();
    tokens.push({
      text,
      start,
      end: scanner.getTextPos(),
      line,
      column: start - bol + 1,
      string: kind === K.StringLiteral ? scanner.getTokenValue() : undefined,
      template: templates.length > 0,
    });
    if (kind === K.EndOfFileToken) return tokens;
    // Trivia is skipped, so comments between the dot and the name are harmless.
    member = previous === "." || previous === "?.";
    previous = text;
  }
}

export class Reader {
  constructor(source) {
    this.source = source;
    this.tokens = lex(source);
    this.i = 0;
    this.edits = [];
  }
  get token() {
    return this.tokens[this.i];
  }
  get word() {
    return this.token.text;
  }
  next() {
    if (!this.word)
      reject(this.token, "PR1000", "Unexpected end of declaration");
    return this.tokens[this.i++];
  }
  eat(word) {
    if (this.word !== word) return false;
    this.i++;
    return true;
  }
  need(word) {
    if (this.word !== word) reject(this.token, "PR1000", "Expected " + word);
    return this.next();
  }
  name() {
    if (!/^[A-Za-z_$][\w$]*$/.test(this.word))
      reject(this.token, "PR1000", "Expected identifier");
    return this.next();
  }
  block() {
    const open = this.need("{");
    let depth = 1;
    while (depth) {
      const token = this.next();
      if (token.text === "{") depth++;
      if (token.text === "}") depth--;
    }
    return { open, close: this.tokens[this.i - 1] };
  }
  bound() {
    const token = this.token,
      sign = this.eat("-") ? -1 : 1;
    const number = this.next();
    const value = sign * Number(number.text);
    if (
      !/^\d+$/.test(number.text) ||
      !Number.isSafeInteger(value) ||
      value <= 0
    )
      reject(token, "PR1005", "Expected a positive safe integer bound");
    return value;
  }
  edit(start, end, text) {
    this.edits.push({ start, end, text });
  }
}

export function render(source, edits) {
  const segments = [],
    chunks = [];
  let pos = 0,
    line = 1,
    column = 1,
    outColumn = 1;
  function append(end, replacement) {
    const original = source.slice(pos, end);
    const copied = replacement === undefined;
    if (!copied) {
      chunks.push(replacement);
      outColumn += replacement.length;
    }
    // Captured separators occupy the odd slots, including a single slot for CRLF.
    const parts = original.split(/(\r\n|[\r\n\u2028\u2029])/);
    for (const [i, part] of parts.entries()) {
      if (i % 2 === 1) {
        chunks.push(part);
        line++;
        column = outColumn = 1;
      } else if (part.length) {
        if (copied) {
          segments.push({
            lowered: { line, column: outColumn, length: part.length },
            source: { line, column, length: part.length },
          });
          chunks.push(part);
          outColumn += part.length;
        }
        column += part.length;
      }
    }
    pos = end;
  }
  for (const e of edits.sort((a, b) => a.start - b.start)) {
    append(e.start);
    append(e.end, e.text);
  }
  append(source.length);
  return { code: chunks.join(""), segments };
}

export function unique(map, token, what) {
  if (map.has(token.text))
    reject(token, "PR1004", "Duplicate " + what + " " + token.text);
  map.set(token.text, token);
}

// Iterative DFS also handles generated grammars with long chains of nonterminals.
export function checkCycles(graph, nodes, what) {
  const done = new Set(),
    order = [];
  for (const root of graph.keys()) {
    if (done.has(root)) continue;
    const stack = [],
      active = new Map();
    function visit(key) {
      active.set(key, stack.length);
      stack.push({ key, edges: graph.get(key).values() });
    }
    visit(root);
    while (stack.length) {
      const top = stack.at(-1),
        edge = top.edges.next();
      if (edge.done) {
        done.add(top.key);
        order.push(top.key);
        active.delete(top.key);
        stack.pop();
        continue;
      }
      const child = edge.value;
      if (active.has(child)) {
        const cycle = stack
          .slice(active.get(child))
          .map((e) => e.key)
          .concat(child);
        reject(nodes.get(top.key), "PR1001", what + ": " + cycle.join(" -> "));
      }
      if (!done.has(child)) visit(child);
    }
  }
  return order;
}

import test from "node:test";
import assert from "node:assert/strict";
import { analyze, lower } from "parsevibe/lower";
const compile = (source) => lower({ fileName: "test.parse", source });

test("analyze adds layout offsets, rule calls and targets to lower's output", () => {
  const source = [
    "protocol Packet { maxBytes 256; frame Body { n: u8; data: bytes[n]; check: sum8 } }",
    "grammar G { rule A -> number { case b:B {return b} } rule B -> number { case n:Integer {return n} } }",
    "fuzz octets = { input: Schema.Int, property: (n: number) => n === n }",
  ].join("\n");
  const { protocols, grammars, targets, ...output } = analyze({ source });
  assert.deepEqual(output.diagnostics, []);
  assert.deepEqual(output, compile(source));
  assert.deepEqual(protocols[0].frames.Body, [
    { offset: 0, key: "n", kind: "u8" },
    { offset: 1, key: "data", kind: "bytes", ref: "n" },
    { offset: "1 + n", key: "check", kind: "sum8" },
  ]);
  assert.deepEqual(grammars, [
    { name: "G", entry: "A", maxDepth: null, graph: { A: ["B"], B: [] } },
  ]);
  assert.deepEqual(targets, ["octets"]);
});

test("integer refinements must consume the entire upper bound", () => {
  const refine = (range) =>
    compile("protocol P { maxBytes 8; frame F { x:u8 where " + range + "; } }");
  for (const range of ["1..3", "1 .. 3", "0..255"])
    assert.deepEqual(refine(range).diagnostics, []);
  for (const range of ["1 .. 3.5", "1..3.5", "1 .. 3.", "1 .. 3.0e1"])
    assert.equal(refine(range).diagnostics[0]?.code, "PR1000", range);
});

test("preserves ordinary Vibe, comments, strings, CRLF and copied spans", () => {
  const source = [
    'const grammar = "protocol X {";',
    "const rx = /[{}]/;",
    "/* grammar Nope { */",
    "grammar Tree {",
    "  ast Node { Leaf { value: number } }",
    "  rule Expr -> Node { case n:Integer { return Node.Leaf({value:n}) } }",
    "}",
  ].join("\r\n");
  const m = compile(source);
  assert.deepEqual(m.diagnostics, []);
  assert.equal(m.code.split("\r\n").length, 7);
  const a = source.split("\r\n"),
    b = m.code.split("\r\n");
  for (const { source: s, lowered: l } of m.segments) {
    assert.equal(
      a[s.line - 1].slice(s.column - 1, s.column - 1 + s.length),
      b[l.line - 1].slice(l.column - 1, l.column - 1 + l.length),
    );
  }
  assert.match(m.code, /export data Node/);
});
for (const [code, source] of [
  [
    "PR1001",
    "grammar G { rule A -> number { case B {return 1} } rule B -> number { case A {return 2} } }",
  ],
  ["PR1002", "protocol P { maxBytes 8; frame F { p:bytes[len] } }"],
  ["PR1003", "grammar G { rule A -> number { case B {return 1} } }"],
  ["PR1004", "protocol P { maxBytes 8; frame F { a:u8; a:u16 } }"],
  ["PR1005", "grammar G {maxDepth -1}"],
  ["PR1006", "protocol P {frame A {magic 0x100}}"],
])
  test(code, () => assert.equal(compile(source).diagnostics[0]?.code, code));

test("syntax-like text inside a regex, interpolated template, string and nested comment stays intact", () => {
  const prefix = [
    "if (ready) /protocol Fake {/.test(input);",
    "const ratio = a / b;",
    'const template = `text ${ { value: "}" }.value } grammar False { `;',
    'const sample = "fuzz target = 0";',
    "/* protocol X { */",
  ].join("\n");
  const m = compile(prefix + "\nprotocol P {maxBytes 4; frame H {x:u8}}");
  assert.deepEqual(m.diagnostics, []);
  assert.ok(m.code.startsWith(prefix + "\n"));
  assert.match(m.code, /export const P/);
});
test("a slash after postfix or prefix ! is resolved from context", () => {
  for (const line of [
    "const r = f(a! / 2) / 3;",
    "const ok = !/[(]/.test(s);",
  ]) {
    const m = compile(line + "\nprotocol P {maxBytes 4; frame H {x:u8}}");
    assert.deepEqual(m.diagnostics, []);
    assert.ok(m.code.startsWith(line + "\n"));
    assert.match(m.code, /export const P/);
  }
  const action =
    "grammar G { rule A -> boolean { case n:Identifier { return !/[{]/.test(n) } } }";
  assert.deepEqual(compile(action).diagnostics, []);
});
test("a rule without a return type is rejected at its body", () => {
  const source =
    "grammar G {\nrule A ->\n{ case { return 1 } }\n}";
  const [d] = compile(source).diagnostics;
  assert.deepEqual([d?.code, d?.line, d?.column], ["PR1000", 3, 1]);
});
test("greedy repetition must leave reachable required lookahead", () => {
  const production = (parts) =>
    compile(`grammar G { rule A -> number { case ${parts} { return 1 } } }`);
  for (const parts of ["xs:Integer* last:Integer", 'Identifier* "end"'])
    assert.equal(production(parts).diagnostics[0]?.code, "PR1007", parts);
  for (const parts of ['xs:Integer* "," last:Integer', '"skip"* Identifier'])
    assert.deepEqual(production(parts).diagnostics, [], parts);
});

test("nullable-prefix recursion and non-progressing repeats are rejected", () => {
  const bad =
    "grammar G { rule Empty -> number { case {return 0} } rule X -> number { case Empty X {return 1} } }";
  assert.equal(compile(bad).diagnostics[0].code, "PR1001");
  const repeat =
    "grammar G { rule X -> number { case E* {return 1} } rule E -> number { case {return 0} } }";
  assert.equal(compile(repeat).diagnostics[0].code, "PR1007");
});

test("source diagnostics and copied spans use ECMAScript line terminators", () => {
  for (const newline of ["\u2028", "\u2029", "\r\n", "\n", "\r"]) {
    const bad = ["// heading", "grammar G {", "  maxDepth -1", "}"].join(newline);
    const [d] = compile(bad).diagnostics;
    assert.deepEqual([d?.code, d?.line, d?.column], ["PR1005", 3, 12]);

    const source = [
      "// heading",
      "protocol Wire {",
      "  maxBytes 4; frame F {x:u8}",
      "}",
      "fuzz value = 123;",
    ].join(newline);
    const result = compile(source);
    assert.deepEqual(result.diagnostics, []);
    const lines = result.code.split(newline);
    assert.equal(lines.length, 5);
    assert.equal(lines[4], "export const value = 123;");
    const span = result.segments.find((s) => s.source.line === 5);
    assert.equal(span?.source.column, 5);
    assert.equal(span?.lowered.line, 5);
    assert.equal(span?.lowered.column, 13);
  }
});

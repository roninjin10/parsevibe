import test from "node:test";
import assert from "node:assert/strict";
import {lower} from "../src/lower.mjs";
const compile = source => lower({fileName:"test.parse",source});
test("preserves ordinary Vibe, comments, strings, CRLF and copied spans", () => {
  const source = ['const grammar = "protocol X {";', 'const rx = /[{}]/;', '/* grammar Nope { */',
    'grammar Tree {', '  ast Node { Leaf { value: number } }',
    '  rule Expr -> Node { case n:Integer { return Node.Leaf({value:n}) } }', '}'].join("\r\n");
  const m = compile(source);
  assert.deepEqual(m.diagnostics,[]);
  assert.equal(m.code.split("\r\n").length,7);
  const a = source.split("\r\n"), b = m.code.split("\r\n");
  for (const {source:s,lowered:l} of m.segments) {
    assert.equal(a[s.line-1].slice(s.column-1,s.column-1+s.length),b[l.line-1].slice(l.column-1,l.column-1+l.length));
  }
  assert.match(m.code,/export data Node/);
});
for (const [code,source] of [
  ["PR1001","grammar G { rule A -> number { case B {return 1} } rule B -> number { case A {return 2} } }"],
  ["PR1002","protocol P { maxBytes 8; frame F { p:bytes[len] } }"],
  ["PR1003","grammar G { rule A -> number { case B {return 1} } }"],
  ["PR1004","protocol P { maxBytes 8; frame F { a:u8; a:u16 } }"],
  ["PR1005","grammar G {maxDepth -1}"], ["PR1006","protocol P {frame A {magic 0x100}}"],
]) test(code,()=>assert.equal(compile(source).diagnostics[0]?.code,code));

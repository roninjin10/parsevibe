import test from "node:test";
import assert from "node:assert/strict";
import { Effect } from "effect";
import { Cursor } from "../src/runtime.js";
import { Config, childCount } from "../dist/examples/nested-expr.parse.js";

// Same lexer, delimiters, entry rule and AST shapes as nested-expr.parse.
function plainParse(text) {
  const c = new Cursor(text);
  function next() {
    const word = c.word;
    c.advance();
    return word;
  }
  function want(word) {
    assert.equal(c.word, word);
    next();
  }
  function expr() {
    if (c.kind === "Integer") return { _tag: "Number", value: Number(next()) };
    if (c.kind === "Identifier") return { _tag: "Ident", name: next() };
    const open = next();
    if (open === "{") {
      const entries = [];
      while (c.word !== "}") {
        assert.equal(c.kind, "Identifier");
        const key = next();
        want(":");
        entries.push({ _tag: "Pair", key, value: expr() });
      }
      want("}");
      return { _tag: "Map", entries };
    }
    assert.ok(open === "(" || open === "[");
    const callee = open === "[" ? next() : undefined;
    const close = open === "(" ? ")" : "]",
      items = [];
    while (c.word !== close) items.push(expr());
    want(close);
    return open === "("
      ? { _tag: "List", items }
      : { _tag: "Call", callee, args: items };
  }
  const result = expr();
  assert.equal(c.kind, "end");
  return result;
}

test("plain and compiled parsers agree on shallow inputs of all five AST variants", () => {
  for (const source of [
    "()",
    "(-7 name [apply 1 { x : () }])",
    "{color:blue shape:[circle 42]}",
  ]) {
    const ast = Effect.runSync(Config.parse(source));
    assert.deepEqual(ast, plainParse(source));
    assert.ok(childCount(ast) >= 0);
  }
});

test("10,000 nested lists on the unmodified Node stack", () => {
  const n = 10000,
    text = "(".repeat(n) + "7" + ")".repeat(n);
  let jsError;
  try {
    plainParse(text);
  } catch (e) {
    jsError = e;
  }
  assert.ok(jsError instanceof RangeError);
  assert.match(jsError.message, /Maximum call stack size exceeded/);
  let tree = Effect.runSync(Config.parse(text)),
    depth = 0;
  while (tree._tag === "List") {
    assert.equal(tree.items.length, 1);
    tree = tree.items[0];
    depth++;
  }
  assert.equal(depth, n);
  assert.deepEqual(tree, { _tag: "Number", value: 7 });
  console.log(
    JSON.stringify({
      node: process.version,
      js: jsError.name + ": " + jsError.message,
      compiledDepth: depth,
      leaf: tree.value,
    }),
  );
  const truncated = Effect.runSync(
    Effect.flip(Config.parse(text.slice(0, -1))),
  );
  assert.equal(truncated._tag, "TruncatedInput");
  assert.equal(truncated.offset, text.length - 1);
  const excessive = "(".repeat(12001) + "1" + ")".repeat(12001);
  const error = Effect.runSync(Effect.flip(Config.parse(excessive)));
  assert.deepEqual(error, {
    _tag: "BoundsExceeded",
    offset: 12001,
    detail: "maxDepth",
  });
});

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { lower } from "../src/lower.mjs";

test("the documented .parse examples lower to VibeLang without diagnostics", () => {
  const examples = readdirSync("examples").filter(name => name.endsWith(".parse"));
  const guide = readFileSync("README.md", "utf8");
  for (const file of ["auth-token.parse", "nested-expr.parse", "wire-frame.parse"]) {
    assert.ok(guide.includes(file), "missing README example " + file);
    assert.ok(examples.includes(file), "missing example file " + file);
  }
  for (const name of examples) {
    const fileName = "examples/" + name;
    const source = readFileSync(fileName, "utf8");
    const result = lower({ fileName, source });
    assert.deepEqual(result.diagnostics, [], fileName);
    assert.ok(result.code.trim(), fileName);
    // The bearer token is ordinary VibeLang. Only the protocol and grammar need rewriting.
    if (name === "auth-token.parse") assert.equal(result.code, source);
    else assert.notEqual(result.code, source, fileName);
  }
});

test("Docs: The grammar checker detects indirect left recursion. The compiler reports `PR1001`.", () => {
  const fileName = "test/fixtures/bad-left.parse";
  const source = readFileSync(fileName, "utf8");
  const { diagnostics } = lower({ fileName, source });
  assert.ok(diagnostics.some(d => d.code === "PR1001" && d.line === 3),
    JSON.stringify(diagnostics));
});

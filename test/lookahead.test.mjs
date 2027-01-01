import assert from "node:assert/strict";
import test from "node:test";
import { analyze } from "parsevibe/lower";
import { Cursor } from "parsevibe/runtime";

// Model terminals by the concrete words they accept. "other" and "0" witness
// the rest of their classes, even when both named literals occur together.
// No terminal here matches any other symbol. See verify/lookahead.smt2.
const terminals = [
  ["Identifier", ["if", "_x-2", "other"]],
  ["=if", ["if"]],
  ["=_x-2", ["_x-2"]],
  ["Integer", ["-7", "42", "0"]],
  ["=-7", ["-7"]],
  ["=42", ["42"]],
  ["=😀", ["😀"]],
  ["=-", ["-"]],
];

// Each operand must itself have disjoint alternatives. Enumerate every
// nonempty such subset, keeping class and literal spellings distinct.
const operands = [];
for (let mask = 1; mask < 2 ** terminals.length; mask++) {
  const selected = terminals.filter((_, i) => mask & (1 << i));
  const words = selected.flatMap(([, matches]) => matches);
  const language = new Set(words);
  if (language.size === words.length)
    operands.push({ keys: selected.map(([key]) => key), language });
}

test("the lookahead model agrees with Cursor on whole tokens, punctuation and EOF", () => {
  const words = new Set(terminals.flatMap(([, matches]) => matches));
  for (const word of [...words, "!", ""]) {
    const cursor = new Cursor(word);
    assert.equal(cursor.word, word);
    for (const { keys, language } of operands)
      assert.equal(
        cursor.sees(keys),
        language.has(word),
        JSON.stringify({ word, keys }),
      );
  }
});

function rules(left, right) {
  const atom = (key) => key.startsWith("=") ? JSON.stringify(key.slice(1)) : key;
  const cases = (keys) =>
    keys.map((key) => `case ${atom(key)} { return 1 }`).join(" ");
  // Left gets its FIRST set through a transitively nullable prefix followed
  // by a mandatory terminal. Right uses plain cases instead.
  return `rule Left -> number { case Alias ${atom(left.keys.at(-1))} { return 1 } }
  rule Alias -> number { case Prefix { return 1 } }
  rule Prefix -> number { ${cases(left.keys.slice(0, -1))} case { return 0 } }
  rule Right -> number { ${cases(right.keys)} }`;
}

function check(productions, declarations, expected) {
  const source = `grammar G {
  rule Start -> number {
    ${productions.map((p) => `case ${p} { return 1 }`).join("\n    ")}
  }
  ${declarations}
}`;
  const { diagnostics, grammars } = analyze({ source });
  if (!expected) {
    assert.deepEqual(diagnostics, [], source);
    assert.equal(grammars[0]?.entry, "Start", source);
    return;
  }
  assert.equal(diagnostics.length, 1, source);
  const [{ code, line, column, message }] = diagnostics;
  assert.deepEqual([code, line, column], ["PR1007", ...expected.at], source);
  assert.match(message, expected.reason, source);
}

test("alternative FIRST sets must be disjoint even through nullable prefixes", () => {
  // For each class, choose the wildcard alone or any subset of its two
  // literals. Symbols vary independently. Exclude the empty set.
  assert.equal(operands.length, 5 * 5 * 2 * 2 - 1);
  for (const left of operands) {
    for (const right of operands) {
      const overlap = !left.language.isDisjointFrom(right.language);
      // The common suffix cannot contribute to either FIRST set.
      check(
        ['Left "!"', 'Right "!"'],
        rules(left, right),
        overlap && { at: [4, 5], reason: /^Ambiguous lookahead / },
      );
    }
  }
});

test("greedy repetition must leave at least one possible required token", () => {
  for (const left of operands) {
    for (const right of operands) {
      const covered = right.language.isSubsetOf(left.language);
      check(["Left* Right"], rules(left, right), covered && {
        at: [3, 16],
        reason: /^Repetition consumes required lookahead$/,
      });
    }
  }
});

test("a transitively nullable rule may follow a greedy repeat but cannot itself repeat", () => {
  const optional = `rule Maybe -> number { case Tail { return 1 } }
  rule Tail -> number { case "end" { return 1 } case { return 0 } }`;
  check(["Identifier* Maybe"], optional);
  check(["Maybe* Integer"], optional, {
    at: [3, 10], reason: /^Cannot repeat a nullable rule$/,
  });

  // A nullable fallback still contributes its nonempty FIRST set.
  check(["Integer", "Maybe"], optional);
  check(["Identifier", "Maybe"], optional, {
    at: [4, 5], reason: /^Ambiguous lookahead =end$/,
  });
  check(["Maybe", "Integer"], optional, {
    at: [3, 5], reason: /^Place the nullable case last$/,
  });
});

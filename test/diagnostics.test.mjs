import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

test("columns are mapped through the file named by the diagnostic", () => {
  const cwd = mkdtempSync("test/columns-");
  const bin = resolve("bin/parsevibe.mjs");
  try {
    mkdirSync(join(cwd, "sub"));
    for (const [plain, bad] of [
      ["expr.parse", "nested-expr.parse"],
      ["a.parse", "sub/a.parse"],
    ]) {
      writeFileSync(join(cwd, plain), "export const plain = 1;\n");
      writeFileSync(
        join(cwd, bad),
        'fuzz value = 1; const bad: number = "x";\n',
      );
      for (const paths of [
        [plain, bad],
        [bad, plain],
      ]) {
        const run = spawnSync(process.execPath, [bin, "check", ...paths], {
          cwd,
          encoding: "utf8",
        });
        assert.equal(run.status, 1);
        assert.ok(run.stderr.includes(bad + "(1,23)"), run.stderr);
      }
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

for (const [fixture, code, line, detail] of [
  ["left", "PR1001", 3, "Expr -> Term -> Expr"],
  ["direct", "PR1001", 2, "Expr -> Expr"],
  ["length", "PR1002", 4, "earlier integer"],
  ["length-type", "PR1002", 6, "earlier integer"],
  ["rule", "PR1003", 3, "Missing"],
  ["frame", "PR1003", 4, "Unknown frame"],
  ["duplicate", "PR1004", 5, "Duplicate field"],
  ["duplicate-rule", "PR1004", 3, "Duplicate rule"],
  ["duplicate-frame", "PR1004", 4, "Duplicate frame"],
  ["bounds", "PR1005", 2, "positive"],
  ["depth", "PR1005", 2, "positive"],
  ["magic", "PR1006", 4, "hexadecimal byte"],
  ["throw", "EK0401", 3],
  ["json", "EK0403", 2],
  ["match", "EK4701", 6],
  ["body", "TS2322", 4],
])
  test(code + " on the source line of " + fixture, () => {
    const path = "test/fixtures/bad-" + fixture + ".parse";
    const run = spawnSync(
      process.execPath,
      ["bin/parsevibe.mjs", "check", path],
      { encoding: "utf8" },
    );
    assert.equal(run.status, 1);
    assert.ok(run.stderr.includes(path + "(" + line + ","), run.stderr);
    assert.ok(run.stderr.includes(code), run.stderr);
    if (detail) assert.ok(run.stderr.includes(detail), run.stderr);
  });

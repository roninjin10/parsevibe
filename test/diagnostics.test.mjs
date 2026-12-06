import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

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

import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";

const files = [
  "examples/auth-token.parse",
  "examples/nested-expr.parse",
  "examples/wire-frame.parse",
];
const inputs = files.map((fileName) => ({
  fileName,
  source: readFileSync(fileName, "utf8").replaceAll("\r\n", "\n"),
}));

const cpu = process.cpuUsage();
const start = performance.now();
const { lower } = await import("parsevibe/lower");
const run = () => inputs.map((input) => lower(input));
const first = run();
const firstMs = performance.now() - start;
const { user, system } = process.cpuUsage(cpu);

for (const [i, { code, diagnostics }] of first.entries()) {
  assert.deepEqual(diagnostics, [], files[i]);
  assert.ok(code.trim(), files[i]);
  // This ordinary Vibe module passes through the parser unchanged.
  if (files[i] === "examples/auth-token.parse")
    assert.equal(code, inputs[i].source);
  else assert.notEqual(code, inputs[i].source, files[i]);
}
const digest = (results) => hash("sha256", JSON.stringify(results));
const outputSha256 = digest(first);
// Verify the generated code and source mappings against the reference output.
assert.equal(
  outputSha256,
  "8109cfaedc04000a74c8e279a7b771a16fef28dadc08ae4afccbcabfe1cc20ff",
);

const warmups = 15;
for (let i = 0; i < warmups; i++) assert.equal(digest(run()), outputSha256);
const samplesMs = Array.from({ length: 31 }, () => {
  const before = performance.now();
  const results = run();
  const elapsed = performance.now() - before;
  assert.equal(digest(results), outputSha256);
  return elapsed;
});
const sorted = samplesMs.toSorted((a, b) => a - b);
console.log(
  JSON.stringify({
    benchmark: "parsevibe/lower",
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    files,
    inputSha256: digest(inputs),
    outputSha256,
    firstMs,
    firstCpuMs: (user + system) / 1000,
    warmups,
    medianMs: sorted[Math.floor(sorted.length / 2)],
    p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1],
    samplesMs,
  }),
);

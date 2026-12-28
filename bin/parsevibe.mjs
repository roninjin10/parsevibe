#!/usr/bin/env node
import fs from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { analyze } from "../src/lower.mjs";

const usage =
  "parsevibe lower FILE | check FILE... | build FILE... | inspect FILE | fuzz FILE [--target NAME] [--executions N] [--seed N] [--replay TOKEN] | prompt";
const read = (path) => fs.readFileSync(path, "utf8");

function sourceColumn(mod, line, column) {
  const seg = mod.segments.find(
    ({ lowered: s }) =>
      s.line === line && column >= s.column && column < s.column + s.length,
  );
  return seg ? seg.source.column + column - seg.lowered.column : 1;
}

function compile(mods, emit) {
  fs.mkdirSync(".parsevibe", { recursive: true });
  const work = fs.mkdtempSync(".parsevibe/compile-");
  const created = [];
  try {
    for (const mod of mods) {
      const src = mod.path + ".vibe";
      fs.writeFileSync(src, mod.code, { flag: "wx" });
      created.push(src);
    }
    const config = join(work, "tsconfig.json");
    fs.writeFileSync(
      config,
      JSON.stringify({
        compilerOptions: {
          module: "NodeNext",
          target: "ES2023",
          strict: true,
          skipLibCheck: true,
          declaration: true,
          noEmitOnError: true,
          rootDir: resolve("."),
          outDir: resolve(work, "out"),
        },
        vibe: {
          experimental: ["builtins"],
          sidecarDir: resolve(work, "sidecars"),
        },
        files: created.map((p) => resolve(p)),
      }),
    );
    const bin = join(
      dirname(fileURLToPath(import.meta.resolve("vibelang/package.json"))),
      "bin/vibelang",
    );
    const run = spawnSync(
      bin,
      ["-p", config, "--pretty", "false", ...(emit ? [] : ["--noEmit"])],
      {
        encoding: "utf8",
        // Keep the compiler's working path aligned with the absolute paths in
        // tsconfig when the shell entered the project through a symlink.
        env: { ...process.env, PWD: process.cwd() },
      },
    );
    if (run.error) throw run.error;
    const output = (run.stdout + run.stderr).replace(
      /([^\n]*?\.parse)\.vibe\((\d+),(\d+)\)/g,
      (full, path, l, c) => {
        const file = resolve(path.trim());
        const mod = mods.find((m) => resolve(m.path) === file);
        return (
          path + "(" + l + "," + (mod ? sourceColumn(mod, +l, +c) : c) + ")"
        );
      },
    );
    if (run.status !== 0)
      throw Error(
        output.trim() || "vibe exited with " + (run.signal ?? run.status),
      );
    if (output.trim()) process.stderr.write(output);
    if (emit) {
      fs.cpSync(join(work, "out"), "dist", { recursive: true });
      for (const mod of mods) {
        const dest = join("dist", mod.path);
        fs.mkdirSync(dirname(dest), { recursive: true });
        const sidecar = join(work, "sidecars", mod.path + ".d.vibe.ts");
        fs.copyFileSync(sidecar, dest + ".d.vibe.ts");
      }
    }
  } finally {
    for (const path of created) fs.unlinkSync(path);
    fs.rmSync(work, { recursive: true, force: true });
  }
}

async function fuzz(mod, { target, ...options }) {
  const Fuzz = await import("vibelang-runtime/experimental/Fuzz");
  const { Effect } = await import("effect");
  const built = await import(pathToFileURL(resolve("dist", mod.path + ".js")));
  if (!mod.targets.length)
    throw Error("Declare a fuzz target with { input, property }");
  const targets = mod.targets.filter(
    (name) => target === undefined || name === target,
  );
  if (!targets.length) throw Error("Unknown fuzz target " + target);
  if (options.replay && targets.length !== 1)
    throw Error("Replay requires one target. Specify --target NAME");
  for (const name of targets) {
    const { input, property } = built[name];
    const report = await Effect.runPromise(Fuzz.run(input, property, options));
    const findings = (report.findings ?? []).map((f) => ({
      signature: f.signature,
      execution: f.execution,
      initialInput: f.initialInput,
      input: f.input,
      shrinks: f.shrinks,
      replay: f.replay,
    }));
    console.log(
      JSON.stringify({
        target: name,
        result: report._tag,
        stats: report.stats,
        findings,
      }),
    );
    if (report._tag !== "Passed") process.exitCode = 1;
  }
}

async function main([command, ...args]) {
  if (!command || ["--help", "help"].includes(command)) {
    console.log(usage);
    return;
  }
  if (command === "prompt") {
    process.stdout.write(read(new URL("../SKILL.md", import.meta.url)));
    return;
  }
  if (!["lower", "inspect", "fuzz", "check", "build"].includes(command))
    throw Error(usage);
  const paths = [],
    options = { executions: 20000, seed: 1 };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith("--")) {
      if (
        command !== "fuzz" ||
        !["--executions", "--seed", "--replay", "--target"].includes(arg) ||
        !args[i + 1]
      )
        throw Error(usage);
      const value = args[++i],
        key = arg.slice(2);
      if (key === "replay" || key === "target") options[key] = value;
      else {
        if (
          !/^\d+$/.test(value) ||
          !Number.isSafeInteger(+value) ||
          (key === "executions" && +value < 1)
        )
          throw Error("Invalid " + arg);
        options[key] = +value;
      }
    } else paths.push(arg);
  }
  if (
    !paths.length ||
    (!["build", "check"].includes(command) && paths.length !== 1)
  )
    throw Error(usage);
  const mods = paths.map((path) => {
    path = relative(".", resolve(path));
    if (!path.endsWith(".parse") || path.startsWith(".." + sep))
      throw Error("Expected a .parse file inside the project");
    const result = analyze({ fileName: path, source: read(path) });
    return { path, ...result };
  });
  const errors = mods.flatMap((m) =>
    m.diagnostics.map(
      (d) =>
        m.path +
        "(" +
        d.line +
        "," +
        d.column +
        "): " +
        d.code +
        " " +
        d.message,
    ),
  );
  if (errors.length) throw Error(errors.join("\n"));
  if (command === "lower") return process.stdout.write(mods[0].code);
  if (command === "inspect") {
    const { protocols, grammars, targets } = mods[0];
    console.log(JSON.stringify({ protocols, grammars, targets }, null, 2));
    return;
  }
  compile(mods, command !== "check");
  if (command === "fuzz") await fuzz(mods[0], options);
}
main(process.argv.slice(2)).catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});

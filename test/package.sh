#!/usr/bin/env bash
set -euo pipefail
root=$(pwd)
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
mkdir "$scratch/consumer"
ln -s consumer "$scratch/linked"
archive=$(npm pack --silent --pack-destination "$scratch/consumer")
cd "$scratch/linked"
printf '{"private":true,"type":"module"}\n' > package.json
npm install --no-audit --no-fund "./$archive"
cp node_modules/parsevibe/examples/*.parse .
node_modules/.bin/parsevibe prompt | cmp - "$root/SKILL.md"
node_modules/.bin/parsevibe check *.parse
cat > config.ts <<'TS'
export const multiplier = 2;
TS
cat > measure.parse <<'PARSE'
import { multiplier } from "./config.js"
export function measure(n: number) { return multiplier * n }
PARSE
node_modules/.bin/parsevibe build *.parse
for path in *.parse; do
  for suffix in js d.ts d.vibe.ts; do test -s "dist/$path.$suffix"; done
done
node_modules/.bin/parsevibe inspect nested-expr.parse > graph.json
node_modules/.bin/parsevibe inspect wire-frame.parse > wire.json
node --input-type=module <<'JS'
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {Effect} from "effect";
import {Config} from "./dist/nested-expr.parse.js";
import {measure} from "./dist/measure.parse.js";
const read = path => JSON.parse(readFileSync(path));
assert.deepEqual(read("graph.json").grammars[0].graph, {Expr:["Expr","Pair"],Pair:["Expr"]});
assert.deepEqual(read("wire.json").protocols[0].frames.Header.map(f => f.offset),[0,4,5,6,8,"8 + length"]);
assert.equal(Effect.runSync(Config.parse("(example)")).items[0].name,"example");
assert.equal(measure(5),10);
JS
sed 's|../dist/examples/|./dist/|g' "$root/test/consumer.ts" > consumer.ts
node_modules/.bin/tsc --ignoreConfig --strict --module NodeNext --target ES2023 --noEmit consumer.ts
echo "Installed tarball: CLI, runtime, imported TS module, layout, graph, sidecars and stock TypeScript consumer passed."

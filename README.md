# ParseVibe

ParseVibe compiles `.parse` modules into JavaScript, TypeScript declarations and Vibe sidecars. Declare a wire layout once to get a checked encoder and decoder. Declare a recursive grammar to get a typed Effect parser. Functions, brands, semantic actions and pattern matches use ordinary VibeLang 0.0.16 and Effect 4.2.1.

## A wire frame

```text
protocol Wire {
  endian big;
  maxBytes 4096;
  frame Header {
    magic 0x50 0x56 0x49 0x42;
    version: u8 where 1..3;
    flags: u8;
    length: u16;
    payload: bytes[length];
    checksum: sum8;
  }
}
```

The first four octets are ASCII `PVIB`. A two-byte payload starts at offset 8 and puts the checksum at offset 10. The checksum is the low byte of the sum of all preceding bytes in the frame. The encoder computes it and checks that the declared length equals the payload length.

```ts
import { Effect } from "effect"
import { Wire } from "./dist/examples/wire-frame.parse.js"

const program = Effect.gen(function* () {
  const bytes = yield* Wire.Header.encode({
    version: 1, flags: 0, length: 2, payload: Uint8Array.of(10, 20)
  })
  return yield* Wire.Header.decode(bytes)
})
```

## Reproduce the checks

Use Node 26.15.1 in a Cloudflare sandbox. Run the following from the repository root.

```sh
npm ci
npm test
node bin/parsevibe.mjs inspect examples/wire-frame.parse
node bin/parsevibe.mjs lower examples/nested-expr.parse
node bin/parsevibe.mjs fuzz examples/wire-frame.parse --executions 20000
```

`npm test` checks and builds all three examples, runs the stock TypeScript consumer, and executes the proof suite. `npm run test:package` installs the packed archive into a fresh ESM project and exercises its public CLI.

## What happens at depth 10,000

The stack test uses the same tokenizer, input, AST shapes and Node process for both parsers. It first checks their agreement on shallow inputs. It then parses 10,000 opening parentheses, the integer 7, and 10,000 closing parentheses. The reference parser calls itself directly. ParseVibe lowers the recursive edge to `try` inside a Vibe `effect function`.

```text
Plain JavaScript    RangeError: Maximum call stack size exceeded
Compiled .parse    10,000 List nodes, Number(7) at the leaf
Missing final ")"  TruncatedInput at offset 20000
Depth limit 12000  BoundsExceeded at offset 12001
```

The test walks every list iteratively. A separate seeded campaign required a typed rejection for each of 60,000 malformed inputs, split evenly across frames, config text and bearer tokens. Two further `Experimental.Fuzz` properties passed 20,000 arbitrary byte arrays and 20,000 generated valid frame round trips. [Executable tests](test/) · [Sandbox evidence](docs/evidence/)

## A finding with a replay token

The test parser reports a label one byte longer than its payload. To expose it, the input must match all four magic bytes, pass the nonzero length refinement, contain the entire payload and end exactly there. The input schema is an arbitrary array of integers from 0 to 255. The decoder scores the distance to each next magic byte and observes matched bytes, refinements and successful payload bounds.

```sh
node bin/parsevibe.mjs fuzz test/fixtures/label-length.parse --seed 1 --executions 100000
```

```text
execution 53560  ReturnedFalse
first input      50 56 49 42 01 e8
shrunk input     50 56 49 42 01 00    (1 shrink)
replay           Falsified, execution 1, same signature and input
```

A finding exits with status 1. Pass the emitted token with `--replay TOKEN` to reproduce it. For modules with multiple targets, use `--target NAME --replay TOKEN` with the target name from the report. Use `--target NAME` alone to run just that target. The regression test launches a fresh CLI process for replay. [Fixture](test/fixtures/label-length.parse) · [Recorded reports](docs/evidence/verification.txt)

## Examples

| Module | Public entry point | Invariants |
| --- | --- | --- |
| [RPC frame](examples/wire-frame.parse) | `Wire.Header.encode/decode` | Endianness, magic, version, byte budget, exact length, checksum and full consumption |
| [S-expression config](examples/nested-expr.parse) | `Config.parse(text)` | Five AST variants, generic map entries, bounded recursion and exhaustive `match` |
| [Structured bearer token](examples/auth-token.parse) | `decodeBearer(raw, now)`, `encodeBearer(token, now)` | Canonical Base64URL and UTF-8, closed header and claims profile, branded values, caller-supplied Unix time |

The bearer codec handles syntax and expiry. Signature verification with the original signing input and the trusted issuer's key is a separate step before authorizing a request. The frame checksum detects corruption and carries no authentication guarantee.

[Language reference](docs/language.md) · [Agent skill](SKILL.md) · [Verification and CI](docs/evidence/README.md)

## Tested diagnostic

<!-- smithers:examples -->
- The grammar checker detects indirect left recursion. The compiler reports `PR1001`. [Test](https://github.com/roninjin10/parsevibe/blob/main/test/docs.test.mjs#L25)
<!-- tests 9e6f19b8051309463f32ed4e62ab1c225b10d1cb1d6e4ef79b54ff2244aa3779 -->
<!-- /smithers:examples -->

[Refresh this example](https://github.com/smithersai/action/blob/40d0826e9f0fab38e189aa64ab8fa6a25af23303/docs/README.md) after changing the test.

## Lowering benchmark

From a checkout with Node 26.15.1, run `npm ci --ignore-scripts` once, then
`npm run --silent bench`. Each sample calls `lower()` from `parsevibe/lower` on
3 checked-in examples. The benchmark reads the files before timing and
doesn't run the generated programs.

Run `npm run --silent bench -- --check` for one pass without warmups or timing
samples. Both commands verify the output digest and reject direct left recursion
in an expression grammar (PR1001 at 2:8). The JSON names the failing input in
`rejected`. A missing or unexpected diagnostic stops the run.

The full benchmark reports import plus the first pass (`firstMs` and `firstCpuMs`),
then 31 whole-corpus wall times after 15 warmups, with median and p95 in
milliseconds. Compare runs on the same machine and Node version with matching
input and output hashes. Every pass checks the generated output outside the
timer. If it changes intentionally, review the code and source mappings before
updating the expected digest in [the benchmark](bench/lower.mjs).

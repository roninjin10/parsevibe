# The .parse language

A module combines ordinary VibeLang with top-level `protocol`, `grammar` and `fuzz` declarations. Domain declarations export their names. `frame`, `ast` and `rule` have meaning inside their enclosing declarations. Local variables and properties may use these words. Whitespace, newlines and optional semicolons separate wire declarations. Semantic-action expressions use standard VibeLang.

## Protocols

```text
protocol Packet {
  endian little;
  maxBytes 1024;
  frame Prefix { magic 0x01; sequence: u32 }
  frame Body { prefix: Prefix; size: u16; data: bytes[size]; check: sum8 }
}
```

Each frame produces a codec accessible as `Packet.Body` or `Packet.Prefix`. Both methods return cold Effects with a `ParseError` failure channel. A nested frame shares its parent's cursor and byte budget. Decoding a top-level frame consumes the entire input. Encoding uses the same field order and byte limits. Inputs to the encoder are plain data records and byte buffers.

| Form | Bytes | Logical value |
| --- | --- | --- |
| `magic 0x4a 0x53` | One per literal | Constant, omitted from the record |
| `name: u8/u16/u32` | 1, 2 or 4 | Unsigned integer, big-endian by default |
| `name: u8 where 1..3` | 1 | Inclusive range with decimal integer bounds, also available for u16 and u32 |
| `name: bytes[n]` | Exactly n | An owned Uint8Array; n must be an earlier integer in this frame |
| `name: FrameName` | Referenced layout | Nested record; forward references are supported |
| `name: sum8` | 1 | Low eight bits of the sum since this frame began; computed and omitted from the record |

`maxBytes` is a required positive safe integer applying to the entire input and output. Encoding validates payload lengths before copying. A decoder checks both its configured budget and available bytes before reading. Inspect reports fixed offsets as numbers and suffix offsets as expressions such as `8 + length`. Byte offsets are zero-based.

## Predictive grammars

```text
grammar Tree {
  maxDepth 12000;
  ast Item { Leaf { value: number }; Group { children: readonly Item[] } }
  rule Expr -> Item {
    case value:Integer { return Item.Leaf({ value }) }
    case "(" children:Expr* ")" { return Item.Group({ children }) }
  }
}
```

`Tree.parse(text)` starts at the first rule. The lexer skips whitespace, recognizes ASCII identifiers (`[A-Za-z_][A-Za-z_0-9-]*`), signed decimal integers and single punctuation characters. Integer terminals must fit the JavaScript safe integer range. Single- and double-quoted terminals match one complete token. Text offsets are zero-based UTF-16 indices. Full consumption is required.

A production starts with `case` followed by a sequence of terminal literals, built-in terminals or nonterminal names and ends with a braced Vibe action. `field:Name` binds a result. `field:Name*` greedily collects zero or more results while the next token can start that symbol. Use distinct stop tokens for lists. `Integer` binds a number, `Identifier` binds a string and each nonterminal binds its declared return type. An empty production is written `case { return value }`. Put a nullable alternative last. Every action should return a value or fail through the Effect channel.

The lowerer computes nullable rules and FIRST sets to select alternatives before consuming input. A nullable prefix contributes each reachable left edge. A cycle on these edges is a grammar error. Alternatives must have disjoint nonempty lookahead sets. Repeating a nullable rule is an error because it cannot guarantee progress.

`ast Name<A> { ... }` becomes an exported VibeLang `data` declaration including the type parameters. Rules become typed `effect function` declarations. Recursive calls use `try`, including calls made from repetition loops. Depth counts rule-to-rule calls; the entry rule has depth zero. Omit `maxDepth` to use the Effect trampoline without a grammar depth limit. The full config example adds lists, bracketed calls and maps of generic `Entry<Node>`. [Config grammar](../examples/nested-expr.parse)

## Diagnostics

| Code | Condition |
| --- | --- |
| PR1000 | Malformed declaration or impossible numeric refinement |
| PR1001 | Direct or indirect left recursion; cyclic nested frame layouts also report the cycle |
| PR1002 | A byte length references an absent, later or noninteger field |
| PR1003 | Unknown frame or nonterminal |
| PR1004 | Duplicate frame, rule, field, setting or production binding |
| PR1005 | Invalid maxBytes/maxDepth, or a missing protocol byte budget |
| PR1006 | Empty or out-of-range magic byte sequence |
| PR1007 | Ambiguous alternatives, misplaced nullable case or repetition without progress |
| EK0401 / EK0403 | VibeLang detects a silent throw or unprotected throwing call |
| EK4701 | A VibeLang match omits a variant of a finite union |

The native compiler also reports ordinary TypeScript errors. The CLI prints the original `.parse` filename and one-based line. Copied spans preserve the original column. Generated spans map to column 1 on their source line. The lowerer returns the first dialect diagnostic per file and the CLI collects them across files.

Runtime failures carry `_tag`, `offset` and `detail`. The tags are `TruncatedInput`, `InvalidMagic`, `BoundsExceeded`, `RefinementFailed`, `TrailingBytes` and `UnexpectedToken`. Inspect expected failures with `Effect.result`; defects still propagate to the caller of the runner. Decoder APIs accept typed wire/text inputs and the encoder accepts ordinary typed records.

## Lowering and building

```ts
import { lower } from "parsevibe/lower"
const { code, diagnostics, segments } = lower({ fileName: "tree.parse", source })
```

The synchronous lowerer uses only its input. It preserves line endings and line count, including CRLF, CR, LF and the Unicode line and paragraph separators (U+2028 and U+2029). Each segment has `source` and `lowered` spans with a one-based line and column and a UTF-16 length. This implements the proposed VIP-84 lowering contract. VibeLang 0.0.16 uses the ParseVibe CLI to perform project compilation. [VIP-84 proposal](https://github.com/smithersai/vibelang/blob/vibe/docs/design/vips/0084-project-file-types.md)

Use `analyze` to get the same output plus the `protocols`, `grammars` and `targets` shown by `parsevibe inspect`. Check `diagnostics` first because a syntax error stops analysis and can leave those lists incomplete.

```ts
import { analyze } from "parsevibe/lower"

const result = analyze({
  source: "protocol Packet { maxBytes 256; frame Body { n: u8; data: bytes[n]; check: sum8 } }"
})
if (result.diagnostics.length) throw new Error(result.diagnostics[0].message)
console.log(result.protocols[0].frames.Body.map(field => field.offset))
// [0, 1, "1 + n"]
```

| Command | Result |
| --- | --- |
| `parsevibe lower FILE` | Lowered Vibe on stdout |
| `parsevibe check FILE...` | Dialect analysis and native `vibe --noEmit` |
| `parsevibe build FILE...` | JavaScript and declarations in `dist/<source-relative-path>.{js,d.ts,d.vibe.ts}` |
| `parsevibe inspect FILE` | JSON layouts, grammar entry points and call graphs, and fuzz target names |
| `parsevibe fuzz FILE [--seed N] [--executions N]` | Build and run each declared property. Defaults to seed 1 and 20,000 executions per target |
| `parsevibe fuzz FILE --replay TOKEN` | Replay a single-target module |
| `parsevibe prompt` | Print the installed skill |

Run from an ESM project root with Node 26.15.1 or newer. Pass source paths inside the project. Import the emitted `.parse.js` path from ordinary TypeScript. The build enables strict NodeNext checking and experimental builtins. It temporarily creates sibling `.parse.vibe` files for native module resolution and removes them after compilation. An existing file at that path causes an error so user-authored sources are protected.

## Fuzz targets

```text
fuzz octets = {
  input: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 })),
  property: (n: number) => (n & 255) === n
}
```

The CLI passes the schema and property directly to `Experimental.Fuzz.run` via its runtime export. A deterministic property returns true or an Effect of true. A returned false, typed failure or defect is a finding. A decoder law over arbitrary input should recover expected parse failures with `Effect.result` and assert an invariant for successes. A valid-value round-trip property should propagate every codec failure. Use both laws so systematic rejection cannot satisfy the valid-input campaign.

Binary decoding observes each matched magic byte, successful numeric refinement and payload boundary. The per-byte score is minus the distance between the observed byte and its expected value. The generator can retain partially matching prefixes. Reports are JSON lines with execution counts, input before and after shrinking, signature and replay token. A passed campaign exits zero. A finding, replay mismatch or invalid configuration exits nonzero. [Upstream fuzzer](https://github.com/smithersai/vibelang/blob/vibe/docs/user/src/vibelang-features/120-fuzzing.md)

## Bearer profile

The token example accepts exactly `Bearer header.claims.signature`. The decoded header is `{"alg":"HS256","typ":"JWT"}`. Claims are canonical UTF-8 JSON with exactly `sub` and `exp`, in that order. Subjects have 1–64 ASCII identifier characters including hyphen and underscore. Expiry is a safe integer from 1 to 253402300799, strictly greater than the supplied time. Signature encoding must be canonical Base64URL for exactly 32 bytes. The 4,096-character input cap applies before splitting or decoding. Cryptographic verification belongs to the caller; pass the original signed segments to a trusted verifier before using the claims for authorization.

## Tested diagnostic

<!-- smithers:examples -->
- The grammar checker detects indirect left recursion. The compiler reports `PR1001`. [Test](https://github.com/roninjin10/parsevibe/blob/main/test/docs.test.mjs#L25)
<!-- tests 9e6f19b8051309463f32ed4e62ab1c225b10d1cb1d6e4ef79b54ff2244aa3779 -->
<!-- /smithers:examples -->

---
name: parsevibe
description: Write, check and fuzz .parse wire codecs, recursive config grammars and structured token decoders on VibeLang 0.0.16 and Effect 4.
---

# ParseVibe

Start with the closest parser in `examples/`. Use a Node 26.15.1 ESM project and the installed `parsevibe` bin, or `node bin/parsevibe.mjs` from this checkout. Keep compilation and verification in the project’s Cloudflare sandbox.

1. Give each protocol a total byte budget. Choose endianness from the protocol specification. Declare length fields before payloads, spell integer widths explicitly and name the checksum algorithm. Supply the logical fields to `encode` and consume the typed failure of either codec.
2. In a grammar, put the entry rule first. Put consuming terminals before recursive references on every cycle, give repetitions distinct delimiters and choose a depth limit for the application. Return a declared AST variant from each action. Use generic `ast` types for reusable nodes and exhaustive Vibe `match` for consumers.
3. Use refined `brand` constructors for untrusted scalar values. Enclose native throwing decoders in `Effect.try` and map failures into the domain error channel. Supply clock values explicitly when checking expiry. Verify signatures before trusting bearer claims.
4. Run `parsevibe check file.parse`. Read the reported source line. Use `lower` to inspect generated Effect code and `inspect` to verify offsets, endianness, entry rule and recursive edges.
5. Define deterministic fuzz targets with `{ input, property }`. Exercise arbitrary input and a separately generated valid-value round trip. Use `Effect.result` to handle expected rejections. Preserve the minimized input and replay token with its seed and tool versions.
6. Run `parsevibe build file.parse` and import the generated `.parse.js` from TypeScript. From this checkout, `npm test` runs compiler, stack and fuzz proofs and `npm run test:package` checks an installed tarball.

Read the [language reference](docs/language.md) for production syntax and diagnostics. The [evidence](https://github.com/roninjin10/parsevibe/blob/main/docs/evidence/README.md) records the positive and negative verification cases.

## Tested diagnostic

<!-- smithers:examples -->
- The grammar checker detects indirect left recursion. The compiler reports `PR1001`. [Test](https://github.com/roninjin10/parsevibe/blob/main/test/docs.test.mjs#L25)
<!-- tests 9e6f19b8051309463f32ed4e62ab1c225b10d1cb1d6e4ef79b54ff2244aa3779 -->
<!-- /smithers:examples -->

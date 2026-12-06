# Verification

The sandbox transcript records the Node and Vibe versions, pass counts, malformed-input error tags, initial and shrunk fuzz inputs, replay token, and the reference parser's exception. The installed-package test uses a fresh ESM directory and stock TypeScript. [Verification transcript](verification.txt)

| Assertion | Executable evidence |
| --- | --- |
| 10,000 list nodes, exact leaf, typed truncation and depth guard | [Stack comparison](../../test/stack.test.mjs) |
| PR1001–PR1006, EK0401, EK0403, EK4701 and body errors on original source lines | [Negative compiler suite](../../test/diagnostics.test.mjs) |
| 60,000 malformed inputs all rejected through the error channel | [Malformed-input campaign](../../test/campaign.test.mjs) |
| 20,000 arbitrary arrays and 20,000 valid round trips with Experimental.Fuzz | [Wire properties](../../examples/wire-frame.parse) |
| Four-byte prefix, length gate, shrink and fresh-process replay | [Seeded parser fixture](../../test/fixtures/label-length.parse) |
| Ordinary TypeScript imports, runtime execution and standalone package | [Consumer](../../test/consumer.ts) · [Package test](../../test/package.sh) |

## Running CI

GitHub Actions runs the compiler, stack and fuzz proofs, declaration check and installed-package test on a disposable Cloudflare runner. Each run publishes its transcript as the `parsevibe-verification` artifact. [Workflow](../../.github/workflows/ci.yml) · [GitHub Actions runs](https://github.com/roninjin10/parsevibe/actions/workflows/ci.yml)

A push or pull request queues a job with the `parsevibe-cloudflare` label. From a controller with `gh`, `cfbox` and runner-registration access, launch one runner per queued job:

```sh
bash ci/cloudflare-runner.sh
```

The controller requests a repository-scoped just-in-time runner configuration. It uploads an empty context and passes the one-job configuration into Cloudflare. Inside the sandbox the launcher verifies the runner archive against its SHA-256 before starting it. Actions checks out the revision there with read-only repository permissions. The sandbox exits after one job. [Runner launcher](../../ci/cloudflare-runner.sh)

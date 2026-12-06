#!/usr/bin/env bash
# Start a repository-scoped, single-job GitHub Actions runner in an empty box.
set -euo pipefail
repo=roninjin10/parsevibe
name="parsevibe-cf-$(openssl rand -hex 8)"
box=${CFBOX_BIN:-"$HOME/.vibe-orch/bin/cfbox"}
context=$(mktemp -d)
trap 'rmdir "$context"' EXIT

PV_RUNNER_CONFIG=$(gh api --method POST "repos/$repo/actions/runners/generate-jitconfig" \
  -f "name=$name" -F runner_group_id=1 -f 'labels[]=parsevibe-cloudflare' \
  -f work_folder=_work --jq .encoded_jit_config)
test -n "$PV_RUNNER_CONFIG"
export PV_RUNNER_CONFIG
"$box" run --cpu 4 --env-pass PV_RUNNER_CONFIG "$context" -- bash -lc '
  set -euo pipefail
  mkdir -p /tmp/actions-runner
  cd /tmp/actions-runner
  release=2.338.2
  curl --fail --silent --show-error --location --retry 3 \
    "https://github.com/actions/runner/releases/download/v$release/actions-runner-linux-x64-$release.tar.gz" -o runner.tgz
  echo "baebf204307bac6193480852732f0aba2ae97b6c5597c244f4d5558390147c40  runner.tgz" | sha256sum -c -
  tar xzf runner.tgz
  rm runner.tgz
  export RUNNER_ALLOW_RUNASROOT=1
  config=$PV_RUNNER_CONFIG
  unset PV_RUNNER_CONFIG
  timeout 15m ./run.sh --jitconfig "$config"
'

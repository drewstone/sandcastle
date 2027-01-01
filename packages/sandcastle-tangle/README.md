# sandcastle-tangle

Community [Sandcastle](https://github.com/mattpocock/sandcastle) sandbox provider for [Tangle](https://tangle.tools).

Sandcastle ships a sandbox provider only when it passes the three gates in [CONTRIBUTING.md](../../CONTRIBUTING.md): reach, verifiable, and headless. `@tangle-network/sandbox` had 26,931 npm downloads in the week of 2026-12-24 to 2026-12-30, below the 200,000 reach gate. This package is therefore a community provider on the public [`createIsolatedSandboxProvider()`](https://www.aihero.dev/sandcastle/sandbox-provider-api#createisolatedsandboxprovider) API. It is not a built-in Sandcastle export.

## Install

```bash
npm install sandcastle-tangle @ai-hero/sandcastle @tangle-network/sandbox
```

Set a Tangle Sandbox API key:

```bash
export TANGLE_API_KEY=sk-tan-...
```

## Use

```ts
import { run, claudeCode } from "@ai-hero/sandcastle";
import { tangle } from "sandcastle-tangle";

await run({
  agent: claudeCode("sonnet"),
  sandbox: tangle(),
  prompt: "Summarise this repository.",
});
```

`tangle()` returns an isolated sandbox provider. Each run creates a Tangle sandbox, copies the repo to `/home/agent/workspace`, runs the agent there, copies files back, and deletes the sandbox.

By default the provider:

- calls `client.createIsolated()` so the sandbox does not inherit owner secrets, startup scripts, or Hub authority
- sets `agent: false`, because Sandcastle starts the agent CLI itself
- reads `TANGLE_API_KEY` through the Tangle SDK

Pass Tangle create options through `create`, except `env`, which Sandcastle owns:

```ts
sandbox: tangle({
  create: {
    privilege: "rootless",
    runtime: "firecracker",
    maxSpendUsd: 1,
    resources: { cpuCores: 2, memoryMB: 4096 },
  },
});
```

`exec({ sudo: true })` works only when the sandbox was created with `privilege: "rootless"` or `"root"`. Tangle's default `user` privilege cannot become root.

The sandbox image must already contain the agent CLI. This package does not install Claude Code, Codex, or other agents.

## API mapping

| Sandcastle handle  | Tangle SDK                                                                                            |
| ------------------ | ----------------------------------------------------------------------------------------------------- |
| create             | `new Sandbox()`, then `createIsolated()` or `create()` (`POST /v1/sandboxes`)                         |
| `exec`             | `box.process.spawn()` or `box.process.spawnExact()` (`POST /v1/sandboxes/{id}/runtime/process/spawn`) |
| `exec` abort       | `process.kill("SIGKILL", { tree: true })`                                                             |
| `copyIn` file      | `box.fs.upload()`                                                                                     |
| `copyIn` directory | `box.fs.uploadDir()`                                                                                  |
| `copyFileOut`      | `box.fs.download()`                                                                                   |
| `close`            | `box.delete()` (`DELETE /v1/sandboxes/{id}`)                                                          |

`box.exec()` is not used for agent commands. It waits for the process, returns the whole output, and its `timeoutMs` is capped. `process.spawn` streams logs and accepts `timeoutMs: 0`.

## Develop

From this directory, after the parent Sandcastle package is built:

```bash
npm install
npm test
npm run typecheck
```

Tests inject a fake Tangle client. They do not call the live API.

## Gaps

These points are not implemented, because the public docs or SDK types do not give a complete contract for them:

- TODO: `interactiveExec`. Tangle documents `box.terminals`, but this provider does not map that onto Sandcastle's optional interactive handle.
- TODO: live verification against `https://sandbox.tangle.tools`. The unit tests use a fake client.
- TODO: confirm which catalog environments include each Sandcastle agent CLI. Create accepts `environment`, and this package passes it through.
- `box.process.logs()` can emit a `gap` entry when output was dropped. The provider appends a note to stderr. It cannot recover the missing bytes.
- Durable Tangle jobs (`box.process.jobs`) and Tangle's own coding-agent `prompt()` API are unused. Sandcastle drives its own agent process through `exec`.

## Listing

After this package is published, it can be proposed for [Community providers](https://github.com/mattpocock/sandcastle/blob/main/docs/guide/community-providers.md). Do not add it to that page before it is published.

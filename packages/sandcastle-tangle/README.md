# sandcastle-tangle

Community [Sandcastle](https://github.com/mattpocock/sandcastle) sandbox provider for [Tangle](https://tangle.tools).

Sandcastle ships a sandbox provider only when it passes the three gates in [CONTRIBUTING.md](../../CONTRIBUTING.md): reach, verifiable, and headless. `@tangle-network/sandbox` had 26,931 npm downloads in the week of 2026-12-24 to 2026-12-30, below the 200,000 reach gate. This package is therefore a community provider on the public [`createIsolatedSandboxProvider()`](https://www.aihero.dev/sandcastle/sandbox-provider-api#createisolatedsandboxprovider) API. It is not a built-in Sandcastle export.

## Review as a community package

Tangle is a remote sandbox. The host cannot bind-mount the worktree into it, so this provider is isolated: Sandcastle copies the repo in and copies files back.

The handle implements the required isolated methods:

- `create` starts one Tangle sandbox and returns `worktreePath` plus `sandboxId`
- `exec` streams stdout lines, accepts `cwd`, `stdin`, and `signal`, and returns stdout, stderr, and the exit code
- `copyIn` copies a host file or directory
- `copyFileOut` copies one sandbox file to the host
- `close` deletes the sandbox

That is enough for `run()` and `createSandbox()`. It is not enough for `interactive()`, which needs the optional `interactiveExec` method. The default Tangle image also does not include Sandcastle's agent CLIs when this provider creates the sandbox with `agent: false`. Those two requirements are documented below.

A live run against `https://sandbox.tangle.tools` was not done here: `TANGLE_API_KEY` was unset. The unit tests use a fake client.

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
  sandbox: tangle({
    create: {
      environment: "your-image-with-claude",
    },
  }),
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
    environment: "your-image-with-claude",
    privilege: "rootless",
    runtime: "firecracker",
    maxSpendUsd: 1,
    resources: { cpuCores: 2, memoryMB: 4096 },
  },
});
```

`exec({ sudo: true })` works only when the sandbox was created with `privilege: "rootless"` or `"root"`. Tangle's default `user` privilege cannot become root.

## Image requirements

This provider creates the sandbox with `agent: false`. Tangle then installs no coding agent, no model credentials, and no startup scripts. Sandcastle starts the agent CLI itself, so that CLI must already be on the image.

Tangle's default environment is `universal`. The public docs say that image carries Python and Node.js. They do not say it includes Claude Code, Codex, Cursor, Copilot, OpenCode, Pi, or other Sandcastle agent CLIs.

To choose an image:

1. List catalog environments with `client.environments.list()` (`GET /v1/environments`). Each entry has an `id` and the runtimes it accepts.
2. Pass a catalog id, `template:<id>`, or a container image reference as `create.environment`.
3. With `runtime: "firecracker"`, pin a public image as `repository@sha256:<digest>`. Firecracker hosts carry only those pinned images.
4. Keep the repo under `/home/agent`. This provider uses `/home/agent/workspace`. Tangle saves that home directory. A path the image declares with `VOLUME` is not saved.

`npm install -g` on the default image installs under `~/.local`. A one-off install is possible after create, but this package does not install agent CLIs. Prefer an image or template that already contains the CLI `run()` will start.

Commands on the default `user` privilege cannot become root. Use `privilege: "rootless"` on Firecracker when a hook needs root.

## Interactive execution requirements

[`interactive()`](https://www.aihero.dev/sandcastle/) and some `createWorktree()` flows call the optional handle method `interactiveExec(args, { stdin, stdout, stderr, cwd })`. Sandcastle throws if that method is missing. This provider does not implement it yet.

Sandcastle requires `interactiveExec` to:

- run the argv in `args` inside the sandbox
- connect the given stdin, stdout, and stderr streams
- allocate a pseudo-terminal when stdin is a TTY
- resolve to `{ exitCode }` when the process ends

Tangle documents a PTY through `box.terminals.attach(connectionId, { command, cwd, env, cols, rows, handlers })`. `command` is a string and defaults to a shell. Output arrives as PTY bytes on `handlers.onData`. `handlers.onExit` may include `exitCode`, and that field is optional in the SDK types. `term.write()` sends input, and `term.close()` detaches.

The remaining work, before `interactive()` can use this provider:

- turn Sandcastle's argv into the single `command` string `attach` accepts, without inventing a quoting rule the docs do not state
- pipe Sandcastle's Node streams to `term.write()` and `onData`
- decide the non-TTY path: Sandcastle still calls `interactiveExec` when stdin is not a TTY, and Tangle's documented attach path is a PTY
- return an exit code when `onExit` omits `exitCode`
- keep the merged sandbox env on the terminal session

Until that mapping is implemented and checked against a live sandbox, use `run()` rather than `interactive()`.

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
| `interactiveExec`  | not implemented; Tangle documents `box.terminals.attach()`                                            |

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

- TODO: implement `interactiveExec` against `box.terminals.attach()`, then verify it live. See Interactive execution requirements.
- TODO: live verification against `https://sandbox.tangle.tools`. The unit tests use a fake client.
- TODO: name a catalog environment or image that already contains each Sandcastle agent CLI. The public environment list does not document those CLIs on `universal` when `agent` is `false`.
- `box.process.logs()` can emit a `gap` entry when output was dropped. The provider appends a note to stderr. It cannot recover the missing bytes.
- Durable Tangle jobs (`box.process.jobs`) and Tangle's own coding-agent `prompt()` API are unused. Sandcastle drives its own agent process through `exec`.

## Listing

After this package is published, it can be proposed for [Community providers](https://github.com/mattpocock/sandcastle/blob/main/docs/guide/community-providers.md). Do not add it to that page before it is published.

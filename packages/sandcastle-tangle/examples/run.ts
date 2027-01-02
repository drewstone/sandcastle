/**
 * Run a Sandcastle agent in a Tangle sandbox.
 *
 *   export TANGLE_API_KEY=sk-tan-...
 *   npx tsx examples/run.ts
 *
 * The sandbox image must already contain the agent CLI you pass to `run()`.
 * This provider creates the sandbox with `agent: false`, so Tangle does not
 * install Claude Code or any other agent. Pass `create.environment` with an
 * image or template that already has that CLI. This example uses Claude Code.
 */

import { claudeCode, run } from "@ai-hero/sandcastle";
import { tangle } from "../src/index.js";

await run({
  agent: claudeCode("sonnet"),
  sandbox: tangle({
    create: {
      privilege: "rootless",
      runtime: "firecracker",
      maxSpendUsd: 1,
    },
  }),
  prompt: "List the files in the repo and summarise what this project does.",
});

/**
 * `exec` for the Tangle provider.
 *
 * Uses `box.process.spawn` / `spawnExact` so stdout can stream to `onLine`
 * while the command is still running. `box.exec()` waits for the process and
 * returns the whole output, and its timeout tops out at one hour.
 */

import type { ExecResult, IsolatedSandboxHandle } from "@ai-hero/sandcastle";
import type { Process, ProcessLogEntry, SandboxInstance } from "./sdk.js";

type ExecOptions = Parameters<IsolatedSandboxHandle["exec"]>[1];

/** Privilege values that already run commands as root. */
const ROOT_PRIVILEGES = new Set(["rootless", "root"]);

/** Split a growing stdout buffer into lines for `onLine`. */
const emitLines = (
  chunk: string,
  state: { partial: string },
  onLine: ((line: string) => void) | undefined,
): void => {
  if (onLine === undefined) {
    return;
  }
  const lines = (state.partial + chunk).split("\n");
  state.partial = lines.pop() ?? "";
  for (const line of lines) {
    onLine(line);
  }
};

const finishLines = (
  state: { partial: string },
  onLine: ((line: string) => void) | undefined,
): void => {
  if (onLine !== undefined && state.partial !== "") {
    onLine(state.partial);
    state.partial = "";
  }
};

/** Collect process logs, streaming stdout lines as they arrive. */
const collectLogs = async (
  proc: Process,
  onLine: ((line: string) => void) | undefined,
): Promise<{ stdout: string; stderr: string }> => {
  let stdout = "";
  let stderr = "";
  const lineState = { partial: "" };
  for await (const entry of proc.logs() as AsyncIterable<ProcessLogEntry>) {
    if (entry.type === "stdout") {
      stdout += entry.data;
      emitLines(entry.data, lineState, onLine);
    } else if (entry.type === "stderr") {
      stderr += entry.data;
    } else if (entry.type === "gap") {
      const missed = entry.missedBytes ?? 0;
      stderr += `\n[sandcastle-tangle] process output dropped ${String(missed)} bytes\n`;
    }
  }
  finishLines(lineState, onLine);
  return { stdout, stderr };
};

const startProcess = async (
  box: SandboxInstance,
  command: string,
  options: {
    readonly cwd: string;
    readonly env: Record<string, string>;
    readonly stdin?: string;
  },
): Promise<Process> => {
  const spawnOptions = {
    cwd: options.cwd,
    env: options.env,
    // 0 means no timeout, which agent runs need. `box.exec()` is capped.
    timeoutMs: 0,
  };
  if (options.stdin !== undefined) {
    // `spawn` has no stdin. `spawnExact` writes stdin and then closes it.
    return box.process.spawnExact("/bin/sh", ["-c", command], {
      ...spawnOptions,
      stdin: options.stdin,
    });
  }
  return box.process.spawn(command, spawnOptions);
};

const killTree = async (proc: Process): Promise<void> => {
  await proc.kill("SIGKILL", { tree: true });
};

/**
 * Run one command in the sandbox.
 *
 * `sudo: true` is accepted only when the sandbox was created with
 * `privilege: "rootless"` or `"root"`. Tangle's default `user` privilege
 * cannot become root.
 */
export const makeExec =
  (context: {
    readonly box: SandboxInstance;
    readonly worktreePath: string;
    readonly env: Record<string, string>;
    readonly privilege: string | undefined;
  }) =>
  async (command: string, opts?: ExecOptions): Promise<ExecResult> => {
    const signal = opts?.signal;
    if (signal?.aborted) {
      throw signal.reason;
    }
    if (opts?.sudo === true && !ROOT_PRIVILEGES.has(context.privilege ?? "")) {
      throw new Error(
        'tangle(): exec with sudo: true needs privilege "rootless" or "root". ' +
          "Tangle's default user privilege cannot become root.",
      );
    }

    let proc: Process | undefined;
    let aborted = false;
    const onAbort = (): void => {
      aborted = true;
      if (proc !== undefined) {
        void killTree(proc).catch(() => undefined);
      }
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    try {
      proc = await startProcess(context.box, command, {
        cwd: opts?.cwd ?? context.worktreePath,
        env: context.env,
        stdin: opts?.stdin,
      });
      if (aborted || signal?.aborted) {
        await killTree(proc).catch(() => undefined);
        throw signal?.reason ?? new Error("aborted");
      }

      const logs = collectLogs(proc, opts?.onLine);
      const exitCode = await proc.wait();
      const output = await logs;
      if (aborted || signal?.aborted) {
        throw signal?.reason ?? new Error("aborted");
      }
      return {
        stdout: output.stdout,
        stderr: output.stderr,
        exitCode,
      };
    } catch (error) {
      if (aborted || signal?.aborted) {
        if (proc !== undefined) {
          await killTree(proc).catch(() => undefined);
        }
        throw signal?.reason ?? error;
      }
      throw error;
    } finally {
      signal?.removeEventListener("abort", onAbort);
    }
  };

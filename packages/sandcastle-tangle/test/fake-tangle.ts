/**
 * In-memory stand-in for `@tangle-network/sandbox`. Commands run in a real
 * local `sh`. Files live under a temp directory that maps `/home/agent`.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type {
  CreateSandboxOptions,
  Process,
  ProcessLogEntry,
  SandboxInstance,
} from "../src/sdk.js";
import type { TangleClient } from "../src/sdk.js";

const HOME = "/home/agent";

export interface FakeState {
  created: CreateSandboxOptions[];
  isolated: boolean[];
  deleted: string[];
  mkdirShouldFail: boolean;
}

const hostPath = (root: string, sandboxPath: string): string => {
  if (sandboxPath === HOME || sandboxPath.startsWith(`${HOME}/`)) {
    return join(root, sandboxPath.slice(HOME.length));
  }
  return join(root, sandboxPath);
};

const makeProcess = (
  command: string,
  options: {
    cwd?: string;
    env?: Record<string, string>;
    stdin?: string;
    root: string;
  },
): Process => {
  const cwd = hostPath(options.root, options.cwd ?? HOME);
  const child: ChildProcess = spawn("sh", ["-c", command], {
    cwd,
    env: { ...process.env, ...options.env },
    stdio: ["pipe", "pipe", "pipe"],
    detached: true,
  });
  if (options.stdin !== undefined) {
    child.stdin?.end(options.stdin);
  } else {
    child.stdin?.end();
  }

  const pending: ProcessLogEntry[] = [];
  let notify: (() => void) | undefined;
  let closed = false;
  const push = (entry: ProcessLogEntry): void => {
    pending.push(entry);
    notify?.();
  };

  child.stdout?.setEncoding("utf8");
  child.stderr?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    push({ type: "stdout", data: chunk, timestamp: Date.now() });
  });
  child.stderr?.on("data", (chunk: string) => {
    push({ type: "stderr", data: chunk, timestamp: Date.now() });
  });

  let exitCode: number | undefined;
  const exited = new Promise<number>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => {
      exitCode = code ?? 1;
      closed = true;
      notify?.();
      resolve(exitCode);
    });
  });

  return {
    pid: child.pid ?? 0,
    command,
    status: async () => ({
      pid: child.pid ?? 0,
      command,
      running: exitCode === undefined,
      exitCode: exitCode ?? 0,
      startedAt: new Date(),
    }),
    wait: () => exited,
    kill: async () => {
      if (child.pid !== undefined) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      }
      await exited.catch(() => undefined);
    },
    logs: async function* () {
      while (!closed || pending.length > 0) {
        if (pending.length === 0) {
          await new Promise<void>((resolve) => {
            notify = resolve;
            if (closed || pending.length > 0) {
              resolve();
            }
          });
          notify = undefined;
          continue;
        }
        const entry = pending.shift();
        if (entry !== undefined) {
          yield entry;
        }
      }
    },
    stdout: async function* () {
      await exited;
    },
    stderr: async function* () {
      await exited;
    },
  };
};

export const createFakeClient = async (
  state: FakeState,
): Promise<TangleClient> => {
  const start = async (
    options: CreateSandboxOptions | undefined,
    isolated: boolean,
  ): Promise<SandboxInstance> => {
    state.created.push(options ?? {});
    state.isolated.push(isolated);
    const root = join(
      tmpdir(),
      `sandcastle-tangle-fake-${String(Date.now())}-${Math.random().toString(16).slice(2)}`,
    );
    await mkdir(root, { recursive: true });
    const id = `sbx_${String(state.created.length)}`;

    const box = {
      id,
      fs: {
        mkdir: async (path: string) => {
          if (state.mkdirShouldFail) {
            throw new Error("mkdir failed");
          }
          await mkdir(hostPath(root, path), { recursive: true });
        },
        upload: async (localPath: string, remotePath: string) => {
          await mkdir(dirname(hostPath(root, remotePath)), { recursive: true });
          await cp(localPath, hostPath(root, remotePath));
        },
        uploadDir: async (localDir: string, remoteDir: string) => {
          await mkdir(hostPath(root, remoteDir), { recursive: true });
          await cp(localDir, hostPath(root, remoteDir), { recursive: true });
        },
        download: async (remotePath: string, localPath: string) => {
          await mkdir(dirname(localPath), { recursive: true });
          await writeFile(
            localPath,
            await readFile(hostPath(root, remotePath)),
          );
        },
      },
      process: {
        spawn: async (
          command: string,
          spawnOptions?: { cwd?: string; env?: Record<string, string> },
        ) =>
          makeProcess(command, {
            cwd: spawnOptions?.cwd,
            env: spawnOptions?.env,
            root,
          }),
        spawnExact: async (
          _executable: string,
          args: readonly string[],
          spawnOptions?: {
            cwd?: string;
            env?: Record<string, string>;
            stdin?: string;
          },
        ) =>
          makeProcess(args[1] ?? "", {
            cwd: spawnOptions?.cwd,
            env: spawnOptions?.env,
            stdin: spawnOptions?.stdin,
            root,
          }),
      },
      delete: async () => {
        state.deleted.push(id);
        await rm(root, { recursive: true, force: true });
        return { sandboxId: id, outcome: "destroyed" };
      },
    };

    return box as unknown as SandboxInstance;
  };

  return {
    create: (options) => start(options, false),
    createIsolated: (options) => start(options, true),
  };
};

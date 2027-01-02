/**
 * Tangle isolated sandbox provider for Sandcastle.
 *
 * Built on `createIsolatedSandboxProvider()` and `@tangle-network/sandbox`.
 */

import { createIsolatedSandboxProvider } from "@ai-hero/sandcastle";
import type {
  IsolatedSandboxHandle,
  IsolatedSandboxProvider,
} from "@ai-hero/sandcastle";
import { copyFileOut, copyIn } from "./files.js";
import { makeExec } from "./exec.js";
import type {
  CreateSandboxOptions,
  SandboxConfig,
  SandboxInstance,
  TangleClient,
} from "./sdk.js";
import { loadSdk } from "./sdk.js";

/** Repo path inside the sandbox. Tangle's default workspace is `/home/agent`. */
export const TANGLE_WORKTREE_PATH = "/home/agent/workspace";

/**
 * Options for `tangle()`. Create fields other than `env`, `agent` and
 * `ownerContext` pass through to the Tangle SDK.
 */
export interface TangleOptions {
  /** Sandbox API key. Defaults to `TANGLE_API_KEY`. */
  readonly apiKey?: string;
  /** Sandbox API URL. Defaults to the SDK default. */
  readonly baseUrl?: string;
  /** Extra client settings passed to `new Sandbox()`. */
  readonly clientConfig?: Omit<SandboxConfig, "apiKey" | "baseUrl">;
  /** Env vars this provider injects. Merged with the agent provider's env. */
  readonly env?: Record<string, string>;
  /**
   * Create options forwarded to `client.create()` or `createIsolated()`.
   * `env` is owned by this provider. `agent` defaults to `false` because
   * Sandcastle starts the agent itself.
   */
  readonly create?: Omit<CreateSandboxOptions, "env">;
  /**
   * When true (the default), create with `createIsolated()` so the sandbox
   * does not inherit owner secrets, startup scripts or Hub authority.
   */
  readonly isolated?: boolean;
  /**
   * Injected client, for tests. Production code leaves this unset and
   * constructs `new Sandbox()`.
   */
  readonly client?: TangleClient;
}

const isNotFound = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "catalogCode" in error &&
  error.catalogCode === "NOT_FOUND";

const deleteSandbox = async (box: SandboxInstance): Promise<void> => {
  try {
    await box.delete();
  } catch (error) {
    if (!isNotFound(error)) {
      throw error;
    }
  }
};

const prepareWorktree = async (box: SandboxInstance): Promise<void> => {
  await box.fs.mkdir(TANGLE_WORKTREE_PATH, { recursive: true });
};

const resolveClient = async (options: TangleOptions): Promise<TangleClient> => {
  if (options.client !== undefined) {
    return options.client;
  }
  const { Sandbox } = await loadSdk();
  return new Sandbox({
    ...options.clientConfig,
    ...(options.apiKey === undefined || options.apiKey === ""
      ? {}
      : { apiKey: options.apiKey }),
    ...(options.baseUrl === undefined || options.baseUrl === ""
      ? {}
      : { baseUrl: options.baseUrl }),
  });
};

const createOptions = (
  options: TangleOptions,
  env: Record<string, string>,
): CreateSandboxOptions => ({
  ...options.create,
  // Sandcastle starts the agent CLI. Tangle's default create also provisions
  // a coding agent, which this provider does not use.
  agent: options.create?.agent ?? false,
  env,
});

/**
 * Returns an isolated sandbox provider that runs the agent in a Tangle sandbox.
 */
export const tangle = (options: TangleOptions = {}): IsolatedSandboxProvider =>
  createIsolatedSandboxProvider({
    name: "tangle",
    env: options.env,
    create: async ({ env }): Promise<IsolatedSandboxHandle> => {
      const client = await resolveClient(options);
      const created = createOptions(options, env);
      const isolated = options.isolated ?? true;
      const box = isolated
        ? await client.createIsolated(created)
        : await client.create(created);
      try {
        await prepareWorktree(box);
      } catch (error) {
        await deleteSandbox(box).catch(() => undefined);
        throw new Error(
          `tangle(): could not create ${TANGLE_WORKTREE_PATH}: ${
            error instanceof Error ? error.message : String(error)
          }`,
          { cause: error },
        );
      }

      let closed = false;
      return {
        worktreePath: TANGLE_WORKTREE_PATH,
        sandboxId: box.id,
        exec: makeExec({
          box,
          worktreePath: TANGLE_WORKTREE_PATH,
          env,
          privilege: created.privilege,
        }),
        copyIn: (hostPath, sandboxPath) => copyIn(box, hostPath, sandboxPath),
        copyFileOut: (sandboxPath, hostPath) =>
          copyFileOut(box, sandboxPath, hostPath),
        close: async () => {
          if (closed) {
            return;
          }
          closed = true;
          await deleteSandbox(box);
        },
      };
    },
  });

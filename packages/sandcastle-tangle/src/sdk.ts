/**
 * The Tangle SDK surface this provider calls. Types come from
 * `@tangle-network/sandbox`; the runtime import is deferred so tests can
 * inject a fake client.
 */

import type {
  CreateSandboxOptions,
  ExactProcessSpawnOptions,
  Process,
  ProcessLogEntry,
  ProcessSpawnOptions,
  SandboxConfig,
  SandboxInstance,
} from "@tangle-network/sandbox";

export type {
  CreateSandboxOptions,
  ExactProcessSpawnOptions,
  Process,
  ProcessLogEntry,
  ProcessSpawnOptions,
  SandboxConfig,
  SandboxInstance,
};

/** The client methods this provider uses. */
export interface TangleClient {
  create(options?: CreateSandboxOptions): Promise<SandboxInstance>;
  createIsolated(
    options: Omit<CreateSandboxOptions, "ownerContext">,
  ): Promise<SandboxInstance>;
}

/** Load the published SDK. */
export const loadSdk = async (): Promise<{
  Sandbox: new (config?: SandboxConfig) => TangleClient;
  SandboxError: new (
    ...args: never[]
  ) => Error & {
    readonly catalogCode: string;
    readonly code: string;
  };
}> => {
  const sdk = await import("@tangle-network/sandbox");
  return {
    Sandbox: sdk.Sandbox,
    SandboxError: sdk.SandboxError,
  };
};

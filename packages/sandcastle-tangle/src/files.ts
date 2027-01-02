/**
 * File copy for the Tangle provider, using the documented `box.fs` methods.
 */

import { stat } from "node:fs/promises";
import { dirname } from "node:path";
import type { SandboxInstance } from "./sdk.js";

/** Copy a host file or directory into the sandbox. */
export const copyIn = async (
  box: SandboxInstance,
  hostPath: string,
  sandboxPath: string,
): Promise<void> => {
  const info = await stat(hostPath);
  if (info.isDirectory()) {
    await box.fs.mkdir(sandboxPath, { recursive: true });
    await box.fs.uploadDir(hostPath, sandboxPath);
    return;
  }
  await box.fs.mkdir(dirname(sandboxPath), { recursive: true });
  await box.fs.upload(hostPath, sandboxPath);
};

/** Copy one sandbox file to the host. `download` creates local parents. */
export const copyFileOut = async (
  box: SandboxInstance,
  sandboxPath: string,
  hostPath: string,
): Promise<void> => {
  await box.fs.download(sandboxPath, hostPath);
};

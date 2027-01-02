import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { tangle, TANGLE_WORKTREE_PATH } from "../src/index.js";
import { createFakeClient, type FakeState } from "./fake-tangle.js";

const states: FakeState[] = [];

const setup = async (overrides?: Partial<FakeState>) => {
  const state: FakeState = {
    created: [],
    isolated: [],
    deleted: [],
    mkdirShouldFail: false,
    ...overrides,
  };
  states.push(state);
  const client = await createFakeClient(state);
  return { state, client };
};

afterEach(() => {
  states.length = 0;
});

describe("tangle()", () => {
  it("returns an isolated provider named tangle", () => {
    const provider = tangle({
      client: {
        create: async () => {
          throw new Error("unused");
        },
        createIsolated: async () => {
          throw new Error("unused");
        },
      },
    });
    expect(provider.tag).toBe("isolated");
    expect(provider.name).toBe("tangle");
  });

  it("creates an isolated sandbox with agent: false and the merged env", async () => {
    const { state, client } = await setup();
    const provider = tangle({
      client,
      env: { FROM_PROVIDER: "1" },
    });
    const handle = await provider.create({
      env: { FROM_PROVIDER: "1", FROM_RUN: "2" },
    });
    expect(state.isolated).toEqual([true]);
    expect(state.created[0]).toMatchObject({
      agent: false,
      env: { FROM_PROVIDER: "1", FROM_RUN: "2" },
    });
    expect(handle.worktreePath).toBe(TANGLE_WORKTREE_PATH);
    expect(handle.sandboxId).toBe("sbx_1");
    expect(handle.interactiveExec).toBeUndefined();
    await handle.close();
  });

  it("streams stdout lines, returns stderr and the exit code, and honours cwd", async () => {
    const { client } = await setup();
    const handle = await tangle({ client }).create({ env: { GREETING: "hi" } });
    const lines: string[] = [];
    const result = await handle.exec(
      'printf "%s\\n" "$GREETING" "second"; echo err >&2; exit 7',
      {
        onLine: (line) => {
          lines.push(line);
        },
      },
    );
    expect(lines).toEqual(["hi", "second"]);
    expect(result.stdout).toBe("hi\nsecond\n");
    expect(result.stderr).toContain("err");
    expect(result.exitCode).toBe(7);

    const cwdResult = await handle.exec("pwd", { cwd: "/home/agent" });
    expect(cwdResult.exitCode).toBe(0);
    expect(cwdResult.stdout).toContain("sandcastle-tangle-fake");
    await handle.close();
  });

  it("pipes stdin through spawnExact", async () => {
    const { client } = await setup();
    const handle = await tangle({ client }).create({ env: {} });
    const result = await handle.exec("cat", { stdin: "from-stdin\n" });
    expect(result.stdout).toBe("from-stdin\n");
    expect(result.exitCode).toBe(0);
    await handle.close();
  });

  it("rejects sudo unless the sandbox privilege is rootless or root", async () => {
    const { client } = await setup();
    const handle = await tangle({ client }).create({ env: {} });
    await expect(handle.exec("id", { sudo: true })).rejects.toThrow(
      /privilege "rootless" or "root"/,
    );
    await handle.close();

    const rootless = await setup();
    const rootHandle = await tangle({
      client: rootless.client,
      create: { privilege: "rootless", runtime: "firecracker" },
    }).create({ env: {} });
    const result = await rootHandle.exec("echo rooted", { sudo: true });
    expect(result.stdout.trim()).toBe("rooted");
    await rootHandle.close();
  });

  it("kills the process tree and rejects with the abort reason", async () => {
    const { client } = await setup();
    const handle = await tangle({ client }).create({ env: {} });
    const controller = new AbortController();
    const running = handle.exec("sleep 30", { signal: controller.signal });
    controller.abort(new Error("stop"));
    await expect(running).rejects.toThrow("stop");
    await handle.close();
  });

  it("rejects immediately when the signal is already aborted", async () => {
    const { client } = await setup();
    const handle = await tangle({ client }).create({ env: {} });
    const controller = new AbortController();
    controller.abort(new Error("already"));
    await expect(
      handle.exec("echo no", { signal: controller.signal }),
    ).rejects.toThrow("already");
    await handle.close();
  });

  it("copies a directory in, including nested files, and copies a file out", async () => {
    const { client } = await setup();
    const handle = await tangle({ client }).create({ env: {} });
    const host = await mkdtemp(join(tmpdir(), "sandcastle-tangle-host-"));
    await mkdir(join(host, "src"), { recursive: true });
    await writeFile(join(host, "src", "readme.txt"), "hello\n");
    await writeFile(join(host, ".gitkeep"), "");
    await handle.copyIn(host, handle.worktreePath);

    const listed = await handle.exec("ls -a");
    expect(listed.stdout).toContain("src");
    expect(listed.stdout).toContain(".gitkeep");
    const nested = await handle.exec("cat src/readme.txt");
    expect(nested.stdout).toBe("hello\n");

    const out = join(host, "out", "readme.txt");
    await handle.copyFileOut(`${handle.worktreePath}/src/readme.txt`, out);
    expect(await readFile(out, "utf8")).toBe("hello\n");
    await handle.close();
  });

  it("deletes the sandbox on close, and close is idempotent", async () => {
    const { state, client } = await setup();
    const handle = await tangle({ client }).create({ env: {} });
    await handle.close();
    await handle.close();
    expect(state.deleted).toEqual(["sbx_1"]);
  });

  it("deletes the sandbox when worktree setup fails", async () => {
    const { state, client } = await setup({ mkdirShouldFail: true });
    await expect(tangle({ client }).create({ env: {} })).rejects.toThrow(
      /could not create/,
    );
    expect(state.deleted).toEqual(["sbx_1"]);
  });

  it("can create with owner context inherited when isolated is false", async () => {
    const { state, client } = await setup();
    const handle = await tangle({ client, isolated: false }).create({
      env: {},
    });
    expect(state.isolated).toEqual([false]);
    await handle.close();
  });
});

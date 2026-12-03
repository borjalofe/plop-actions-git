import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import nodePlop from "node-plop";
import { afterEach, describe, expect, it } from "vitest";

// The README teaches a plopfile, not an API call: what matters is that the
// snippet it shows runs as written. `plop.load` is asynchronous and node-plop
// awaits the plopfile function without awaiting a promise started inside it, so
// the snippet awaits the load. This test runs a real plopfile through
// `nodePlop` and then runs a generator immediately, which is the moment the
// missing `await` used to break: registration landed around 110 ms later and
// the first action was reported as `Invalid action`.
const PACKAGE_ROOT = fileURLToPath(new URL("..", import.meta.url));

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const SEVEN_ACTIONS = [
  "init",
  "remote",
  "worktree",
  "commit",
  "push",
  "commit-and-push",
  "gitCommit",
];

describe("the plopfile the README teaches", () => {
  it("registers every action type before the first run and runs it without failures", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "plop-consumer-"));
    tempDirs.push(dir);
    const repoPath = path.join(dir, "generated");
    await mkdir(repoPath);
    const plopfile = path.join(dir, "plopfile.mjs");

    await writeFile(
      plopfile,
      `export default async function (plop) {
  await plop.load(${JSON.stringify(PACKAGE_ROOT)});

  plop.setGenerator("example", {
    prompts: [],
    actions: [
      {
        type: "init",
        path: ${JSON.stringify(repoPath)},
        initialBranch: "trunk",
        author: { name: "generator", email: "generator@localhost" },
      },
      { type: "add", path: ${JSON.stringify(path.join(repoPath, "notes/hello.md"))}, template: "# hello\\n" },
      {
        type: "commit",
        path: ${JSON.stringify(repoPath)},
        message: "docs: add hello",
        all: true,
      },
    ],
  });
}
`,
      "utf8",
    );

    const plop = await nodePlop(plopfile);

    for (const name of SEVEN_ACTIONS) {
      expect(plop.getActionTypeList(), name).toContain(name);
    }

    const result = await plop.getGenerator("example").runActions({});
    expect(result.failures).toStrictEqual([]);
    const [initChange, addChange, commitChange] = result.changes;
    expect(initChange).toStrictEqual({ type: "init", path: "Initialized repository on trunk" });
    expect(addChange.type).toBe("add");
    expect(addChange.path).toMatch(/generated[/\\]notes[/\\]hello\.md$/);
    expect(commitChange).toStrictEqual({ type: "commit", path: "Committed: docs: add hello" });
  });
});

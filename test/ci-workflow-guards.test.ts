import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The repository carries no YAML dependency on purpose, so the workflows are read
// as text. These assertions pin the properties that decide whether a release is
// safe: what triggers it, what a job is allowed to write, how the artifact is
// compared, and in which order the tag, the notes and the publish happen.
const CI = readFileSync(
  fileURLToPath(new URL("../.github/workflows/ci.yml", import.meta.url)),
  "utf8",
);
const RELEASE = readFileSync(
  fileURLToPath(new URL("../.github/workflows/release.yml", import.meta.url)),
  "utf8",
);

const JOB = /^ {2}([a-z0-9-]+):$/m;

/** Returns the body of the job with that name, up to the next job. */
function job(source: string, name: string): string {
  const start = new RegExp(`^ {2}${name}:$`, "m").exec(source);
  if (!start) throw new Error(`no job named ${name}`);
  const rest = source.slice(start.index + start[0].length);
  const next = JOB.exec(rest);
  return next ? rest.slice(0, next.index) : rest;
}

/** Returns the body of the step with that exact `name` inside a job body. */
function step(body: string, name: string): string {
  const header = new RegExp(`^\\s*- name: ${name}\\s*$`, "m").exec(body);
  if (!header) throw new Error(`no step named ${name}`);
  const rest = body.slice(header.index + header[0].length);
  const next = /^\s*- (?:name|uses):/m.exec(rest);
  return next?.index === undefined ? rest : rest.slice(0, next.index);
}

const DIST_JOB = job(CI, "dist-without-version-bump");
const RELEASE_JOB = job(CI, "release-on-version-change");

describe("dist guard", () => {
  it("runs only for a push on main", () => {
    expect(DIST_JOB).toContain(
      "if: github.event_name == 'push' && github.ref == 'refs/heads/main'",
    );
  });

  it("builds the pushed commit and its first parent before comparing them", () => {
    expect(step(DIST_JOB, "Build the pushed commit")).toContain("pnpm build");
    const parent = step(DIST_JOB, "Build the parent commit");
    expect(parent).toContain("git checkout --detach --quiet 'HEAD^1'");
    expect(parent).toContain("pnpm build");
    expect(step(DIST_JOB, "Refuse a changed artifact without a version bump")).toContain(
      "diff -r dist",
    );
  });

  it("builds both commits in the same directory, never in a second checkout", () => {
    expect(DIST_JOB).not.toContain("git worktree");
    expect(DIST_JOB.match(/uses: actions\/checkout/g)).toHaveLength(1);
  });

  it("fails a changed artifact while the version stands still", () => {
    const body = step(DIST_JOB, "Refuse a changed artifact without a version bump");
    expect(body).toContain('if [ "$BASE_VERSION" = "$PUSHED_VERSION" ]');
    expect(body).toContain("Bump the version");
    expect(/exit 1/.test(body)).toBe(true);
  });

  it("compares the versions the step resolved, not a version read after the checkout", () => {
    const resolve = step(DIST_JOB, "Resolve the two versions");
    expect(resolve).toContain("HEAD^1:package.json");
    expect(DIST_JOB).toMatch(/BASE_VERSION: .*steps\.versions\.outputs\.base/);
    expect(DIST_JOB).toMatch(/PUSHED_VERSION: .*steps\.versions\.outputs\.pushed/);
  });

  it("names both commits from the resolved head, not from the event payload", () => {
    expect(DIST_JOB).toMatch(/PUSHED_SHA: .*steps\.versions\.outputs\.pushed_sha/);
    expect(DIST_JOB).not.toContain("GITHUB_SHA");
  });

  it("lets a commit without a parent through", () => {
    expect(step(DIST_JOB, "Resolve the two versions")).toContain("HEAD^1^{commit}");
    expect(step(DIST_JOB, "Build the pushed commit")).toContain(
      "if: steps.versions.outputs.root == 'false'",
    );
  });
});

describe("release on a version change", () => {
  it("runs only for a push on main", () => {
    expect(RELEASE_JOB).toContain(
      "if: github.event_name == 'push' && github.ref == 'refs/heads/main'",
    );
  });

  it("keeps its write permissions on the job, never on the workflow", () => {
    expect(CI).not.toMatch(/^permissions:/m);
    expect(RELEASE_JOB).toMatch(/^\s+contents: write$/m);
    expect(RELEASE_JOB).toMatch(/^\s+id-token: write$/m);
  });

  it("carries no registry credential", () => {
    expect(CI).not.toMatch(/NPM_TOKEN|NODE_AUTH_TOKEN|_AUTH_TOKEN/);
    expect(CI).not.toMatch(/secrets\./);
  });

  it("releases nothing while the version stands still", () => {
    const resolve = step(RELEASE_JOB, "Resolve whether the release is due");
    expect(resolve).toContain("HEAD^1:package.json");
    expect(resolve).toContain('if [ "$base" = "$head" ]');
    expect(RELEASE_JOB).toContain("if: steps.version.outputs.released == 'true'");
  });

  it("decides before it sets up the toolchain", () => {
    const resolve = RELEASE_JOB.indexOf(step(RELEASE_JOB, "Resolve whether the release is due"));
    const pnpmSetup = RELEASE_JOB.indexOf("pnpm/action-setup");
    const nodeSetup = RELEASE_JOB.indexOf("actions/setup-node");

    expect(resolve).toBeGreaterThan(-1);
    expect(resolve).toBeLessThan(pnpmSetup);
    expect(resolve).toBeLessThan(nodeSetup);

    // A cache configured before the decision sends setup-node looking for a
    // pnpm store that a skipped install never creates, and its post step fails
    // the job with "Path Validation Error". Both setup steps wait for it.
    const setups = RELEASE_JOB.split(/\n(?= {6}- )/).filter((entry) =>
      /pnpm\/action-setup@v4|actions\/setup-node@v4/.test(entry),
    );

    expect(setups.length).toBe(2);

    for (const setup of setups) {
      expect(setup).toContain("if: steps.version.outputs.released == 'true'");
    }
  });

  it("releases once for a tag that already points at this commit, and fails on any other", () => {
    const resolve = step(RELEASE_JOB, "Resolve whether the release is due");
    expect(resolve).toContain("refs/tags/$tag^{commit}");
    expect(resolve).toContain('if [ "$tagged" = "$(git rev-parse HEAD)" ]');
    expect(resolve).toContain("exit 1");
  });

  it("refuses to publish a version the changelog does not describe", () => {
    expect(step(RELEASE_JOB, "Extract release notes")).toContain(
      'node scripts/release-notes.mjs "$VERSION"',
    );
  });

  it("gates on the full check before it tags, releases, and publishes", () => {
    const check = RELEASE_JOB.indexOf("run: pnpm check");
    const notes = RELEASE_JOB.indexOf("node scripts/release-notes.mjs");
    const tag = RELEASE_JOB.indexOf("git tag -a");
    const release = RELEASE_JOB.indexOf("gh release create");
    const publish = RELEASE_JOB.indexOf("pnpm publish");

    expect(check).toBeGreaterThan(-1);
    expect(notes).toBeGreaterThan(check);
    expect(tag).toBeGreaterThan(notes);
    expect(release).toBeGreaterThan(tag);
    expect(publish).toBeGreaterThan(release);
  });

  it("gates every step after the resolution on the release being due", () => {
    const resolve = step(RELEASE_JOB, "Resolve whether the release is due");
    const tail = RELEASE_JOB.slice(RELEASE_JOB.indexOf(resolve) + resolve.length);
    const names = [...tail.matchAll(/^\s*- name: (.+)$/gm)].map((match) => match[1].trim());

    expect(names.length).toBe(6);

    for (const name of names) {
      expect(step(tail, name)).toContain("if: steps.version.outputs.released == 'true'");
    }
  });

  it("pins an npm that speaks OIDC, and publishes with provenance", () => {
    const pin = RELEASE_JOB.indexOf("npm@^11.5.1");
    const publish = step(RELEASE_JOB, "Publish to npm");

    expect(pin).toBeGreaterThan(-1);
    expect(pin).toBeLessThan(RELEASE_JOB.indexOf("pnpm publish"));
    expect(publish).toContain("--provenance");
    expect(publish).toContain("--no-git-checks");
    expect(publish).not.toMatch(/^\s*env:/m);
  });

  it("never cancels a release that already started", () => {
    expect(RELEASE_JOB).toContain("cancel-in-progress: false");
  });
});

describe("the human release path keeps its trust boundary", () => {
  it("still skips a release authored by the workflow token", () => {
    expect(RELEASE).toContain("if: github.event.release.author.login != 'github-actions[bot]'");
  });

  it("is not made to publish on a push as well", () => {
    expect(RELEASE).not.toMatch(/^\s*push:/m);
  });
});

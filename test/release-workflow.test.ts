import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The repository carries no YAML dependency on purpose, so the release workflow
// is read as text. These assertions pin the properties that make a publish safe,
// not the shape of the file: deleting one of them has to fail the gate instead
// of shipping a release that runs from a tag outside main, without provenance,
// or on an unlocked dependency set.
const WORKFLOW_PATH = fileURLToPath(new URL("../.github/workflows/release.yml", import.meta.url));
const SOURCE = readFileSync(WORKFLOW_PATH, "utf8");

/** Returns the body of the step with that exact `name`, comments included. */
function step(name: string): string {
  const header = new RegExp(`^\\s*- name: ${name}\\s*$`, "m").exec(SOURCE);
  if (!header) throw new Error(`no step named ${name}`);
  const rest = SOURCE.slice(header.index + header[0].length);
  const next = /^\s*- (?:name|uses):/m.exec(rest);
  return next?.index === undefined ? rest : rest.slice(0, next.index);
}

describe("release workflow", () => {
  it("groups releases by the ref instead of a release-only field", () => {
    expect(SOURCE).toMatch(/^\s*group: release-\$\{\{ github\.ref_name \}\}$/m);
    expect(SOURCE).not.toMatch(/^\s*group: .*github\.event\.release\./m);
  });

  it("never cancels a release that already started", () => {
    expect(SOURCE).toMatch(/^\s*cancel-in-progress: false$/m);
  });

  it("runs only on a published release, with the token trusted publishing needs", () => {
    expect(SOURCE).toMatch(/^\s*types: \[published\]$/m);
    expect(SOURCE).toMatch(/^\s*id-token: write$/m);
  });

  it("checks out enough history for the ancestry guard to walk", () => {
    expect(SOURCE).toMatch(/uses: actions\/checkout@v\d+[\s\S]{0,200}?fetch-depth: 0/);
  });

  it("installs the locked dependency set", () => {
    expect(SOURCE).toMatch(/^\s*run: pnpm install --frozen-lockfile$/m);
  });

  it("refuses a tag that is not an ancestor of main", () => {
    const body = step("Refuse a tag that is not on main");
    expect(body).toContain("refs/heads/main");
    expect(body).toContain("git merge-base --is-ancestor HEAD origin/main");
  });

  it("runs the gate before it publishes, and publishes with provenance", () => {
    const checks = SOURCE.indexOf("run: pnpm check");
    const publish = SOURCE.indexOf("pnpm publish");
    expect(checks).toBeGreaterThan(-1);
    expect(publish).toBeGreaterThan(checks);
    expect(step("Publish to npm")).toContain("--provenance");
  });
});

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The published tarball is the product of this repository, and npm decides what
// enters it from `files` plus the entry fields. These assertions read
// `package.json` as JSON instead of running `npm pack`, so they stay fast and
// never start a build inside `vitest`.
const PACKAGE_PATH = fileURLToPath(new URL("../package.json", import.meta.url));

interface ExportCondition {
  types?: string;
  default?: string;
}

interface PackageManifest {
  files?: string[];
  main?: string;
  module?: string;
  types?: string;
  exports?: Record<string, { import?: ExportCondition; require?: ExportCondition }>;
}

const manifest: PackageManifest = JSON.parse(readFileSync(PACKAGE_PATH, "utf8"));

describe("published package contents", () => {
  it("ships the built output and the changelog", () => {
    expect(manifest.files).toContain("dist");
    expect(manifest.files).toContain("CHANGELOG.md");
  });

  it("keeps the tarball scope fixed", () => {
    expect(manifest.files).toStrictEqual(["dist", "CHANGELOG.md"]);
  });

  it("keeps every entry field inside dist", () => {
    for (const field of [manifest.main, manifest.module, manifest.types]) {
      expect(field).toMatch(/^\.\/dist\//);
    }
  });

  it("keeps both export conditions inside dist", () => {
    const root = manifest.exports?.["."];
    for (const condition of [root?.import, root?.require]) {
      expect(condition?.types).toMatch(/^\.\/dist\//);
      expect(condition?.default).toMatch(/^\.\/dist\//);
    }
  });
});

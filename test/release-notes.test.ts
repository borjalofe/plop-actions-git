import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findVersionSection, renderReleaseNotes } from "../scripts/release-notes.mjs";

const CHANGELOG = readFileSync(fileURLToPath(new URL("../CHANGELOG.md", import.meta.url)), "utf8");

describe("release notes", () => {
  it("resolves a version's notes from the real changelog", () => {
    const notes = renderReleaseNotes(CHANGELOG, "0.2.2");

    expect(notes.startsWith("## [0.2.2] - 2026-12-05")).toBe(true);
    expect(notes).toContain("`failOnPushError` on the `push` and `commit-and-push` configs.");
    expect(notes).not.toContain("## [0.2.1]");
    expect(notes).not.toContain("## [Unreleased]");
  });

  it("keeps the heading and the body of the requested section", () => {
    const section = findVersionSection(CHANGELOG, "0.2.2");

    expect(section.heading).toBe("## [0.2.2] - 2026-12-05");
    expect(section.body.startsWith("### Added")).toBe(true);
  });

  it("stops at the next version heading", () => {
    const changelog = "## [1.0.0] - 2026-01-01\n\n- first\n\n## [0.9.0] - 2025-12-01\n\n- older\n";

    expect(findVersionSection(changelog, "1.0.0").body).toBe("- first");
    expect(findVersionSection(changelog, "0.9.0").body).toBe("- older");
  });

  it("refuses a version the changelog does not describe", () => {
    expect(() => renderReleaseNotes(CHANGELOG, "9.9.9")).toThrow(/no section for version 9\.9\.9/);
  });

  it("does not read a version named in prose as a section", () => {
    const changelog = "The 0.2.2 release fixed a bug in the push action.\n";

    expect(() => renderReleaseNotes(changelog, "0.2.2")).toThrow(/no section for version 0\.2\.2/);
  });

  it("does not confuse a longer version with the requested one", () => {
    const changelog = "## [0.2.20] - 2026-01-01\n\n- later\n";

    expect(() => renderReleaseNotes(changelog, "0.2.2")).toThrow(/no section for version 0\.2\.2/);
  });

  it("refuses a duplicate section instead of choosing one", () => {
    const changelog = "## [1.0.0] - a\n\n- one\n\n## [1.0.0] - b\n\n- two\n";

    expect(() => renderReleaseNotes(changelog, "1.0.0")).toThrow(/2 sections for version 1\.0\.0/);
  });

  it("refuses a section with no notes", () => {
    const changelog = "## [1.0.0]\n\n## [0.9.0] - 2025-12-01\n\n- older\n";

    expect(() => renderReleaseNotes(changelog, "1.0.0")).toThrow(/no notes for version 1\.0\.0/);
  });
});

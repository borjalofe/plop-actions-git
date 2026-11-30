import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The repository carries no YAML dependency on purpose: the config parser used
// to verify this file at review time runs through `pnpm dlx` and is never added
// to the package. These assertions therefore read the update entries as blocks
// of text, keeping indentation flexible and the field values exact.
const CONFIG_PATH = fileURLToPath(new URL("../.github/dependabot.yml", import.meta.url));
const SOURCE = readFileSync(CONFIG_PATH, "utf8");

interface UpdateEntry {
  ecosystem: string;
  block: string;
}

function updateEntries(source: string): UpdateEntry[] {
  const entries: UpdateEntry[] = [];
  for (const line of source.split(/\r?\n/)) {
    const start = /^\s*- package-ecosystem:\s*(\S+)\s*$/.exec(line);
    if (start) entries.push({ ecosystem: start[1] ?? "", block: "" });
    else if (entries.length > 0) {
      const last = entries[entries.length - 1];
      if (last) last.block += `${line}\n`;
    }
  }
  return entries;
}

const ENTRIES = updateEntries(SOURCE);

function entry(ecosystem: string): UpdateEntry {
  const found = ENTRIES.find((candidate) => candidate.ecosystem === ecosystem);
  if (!found) throw new Error(`no update entry for the ${ecosystem} ecosystem`);
  return found;
}

function fieldValue(block: string, key: string): string[] {
  const matches = [...block.matchAll(new RegExp(`^\\s*${key}:\\s*(\\S.*?)\\s*$`, "gm"))];
  return matches.map((match) => match[1] ?? "");
}

describe("dependabot configuration", () => {
  it("watches both the npm and the github-actions ecosystems", () => {
    expect(ENTRIES.map((candidate) => candidate.ecosystem)).toEqual(["npm", "github-actions"]);
    expect(SOURCE).toMatch(/^version: 2$/m);
  });

  it("schedules both ecosystems every Monday", () => {
    for (const ecosystem of ["npm", "github-actions"]) {
      const { block } = entry(ecosystem);
      expect(fieldValue(block, "interval")).toEqual(["weekly"]);
      expect(fieldValue(block, "day")).toEqual(["monday"]);
    }
  });

  it("cools both ecosystems for 7 days and holds majors for 30", () => {
    for (const ecosystem of ["npm", "github-actions"]) {
      const { block } = entry(ecosystem);
      expect(block).toMatch(/^\s*cooldown:\s*$/m);
      expect(fieldValue(block, "default-days")).toEqual(["7"]);
      expect(fieldValue(block, "semver-major-days")).toEqual(["30"]);
    }
  });

  it("keeps the npm limits and both dependency-type groups", () => {
    const { block } = entry("npm");
    expect(fieldValue(block, "open-pull-requests-limit")).toEqual(["10"]);
    expect(fieldValue(block, "dependency-type")).toEqual(["development", "production"]);
    expect(block.match(/^\s*- "\*"\s*$/gm)).toHaveLength(2);
  });

  it("groups only minor and patch action updates into one pull request", () => {
    const { block } = entry("github-actions");
    expect(fieldValue(block, "open-pull-requests-limit")).toEqual(["5"]);
    expect(block).toMatch(/^\s*github-actions-minor-patch:\s*$/m);
    expect(block).toMatch(/^\s*update-types:\s*\n\s*- minor\s*\n\s*- patch\s*$/m);
    expect(block).not.toMatch(/^\s*- major\s*$/m);
  });
});

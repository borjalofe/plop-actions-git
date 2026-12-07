#!/usr/bin/env node
/**
 * Prints the release notes of one version, read from CHANGELOG.md.
 *
 * The heading is matched anchored to the start of a line, so a version named in
 * prose is not a section and `0.2.2` does not match `## [0.2.20]`. A version
 * that appears twice, or once with no notes under it, is an error: publishing an
 * empty or ambiguous body is worse than failing the release.
 */
import { readFileSync } from "node:fs";

const VERSION_HEADING = /^## \[([^\]]+)\](?: .*)?$/gm;

export function findVersionSection(changelog, version) {
  const headings = [...changelog.matchAll(VERSION_HEADING)];
  const matches = headings.filter((heading) => heading[1] === version);

  if (matches.length === 0) {
    throw new Error(
      `CHANGELOG.md has no section for version ${version}: add a "## [${version}]" heading`,
    );
  }

  if (matches.length > 1) {
    throw new Error(`CHANGELOG.md has ${matches.length} sections for version ${version}`);
  }

  const [match] = matches;
  const start = match.index + match[0].length;
  const next = headings.find((heading) => heading.index > match.index);
  const end = next ? next.index : changelog.length;
  const body = changelog.slice(start, end).trim();

  if (body.length === 0) {
    throw new Error(`CHANGELOG.md has no notes for version ${version}`);
  }

  return { heading: match[0].trim(), body };
}

export function renderReleaseNotes(changelog, version) {
  const { heading, body } = findVersionSection(changelog, version);
  return `${heading}\n\n${body}\n`;
}

if (process.argv[1]?.endsWith("release-notes.mjs")) {
  const version = process.argv[2];

  if (!version) {
    console.error("Usage: node scripts/release-notes.mjs <version>");
    process.exit(1);
  }

  try {
    process.stdout.write(renderReleaseNotes(readFileSync("CHANGELOG.md", "utf8"), version));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

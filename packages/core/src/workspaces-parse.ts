// Regex for parsing pnpm-workspace.yaml list items. No end-of-line anchor, so an inline
// comment (`- packages/* # comment`) still matches; the capture is trimmed afterwards.
const LIST_ITEM_PATTERN = /^\s*-\s+["']?(?<pattern>[^"'#]+)["']?/u;

// Matches the `packages:` section header, optionally followed by an inline comment
// (`packages: # workspace packages`), which is valid YAML and must still open the section.
const PACKAGES_HEADER_PATTERN = /^packages:\s*(?:#.*)?$/u;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** One declared pattern, with WHERE the repository declared it.
 *
 * The pattern is checkout text — any string, of any length, newlines included — so a diagnostic
 * about it names the locator instead of quoting it. In package.json that is the entry's 0-based
 * position in the repository's own list, counting entries the scanner skips
 * (`package.json workspaces[1]`); in pnpm-workspace.yaml it is the 1-based source line
 * (`pnpm-workspace.yaml:5`), because a line parser cannot know YAML's own list index. */
type DeclaredPattern = { locator: string; pattern: string };

// The list the `workspaces` field declares — an array, or `{packages: []}` — and its path.
const npmWorkspaceList = (workspacesField: unknown): { items: unknown[]; path: string } => {
  if (Array.isArray(workspacesField)) {
    return { items: workspacesField, path: 'workspaces' };
  }
  const packages = isPlainObject(workspacesField) ? workspacesField['packages'] : undefined;
  return { items: Array.isArray(packages) ? packages : [], path: 'workspaces.packages' };
};

// Parse package.json workspaces field (array or {packages: []})
const parseNpmWorkspaceEntries = (workspacesField: unknown): DeclaredPattern[] => {
  const { items, path } = npmWorkspaceList(workspacesField);
  return items.flatMap((item, index) =>
    typeof item === 'string' ? [{ locator: `package.json ${path}[${index}]`, pattern: item }] : [],
  );
};

const parseNpmWorkspaces = (workspacesField: unknown): string[] =>
  parseNpmWorkspaceEntries(workspacesField).map((entry) => entry.pattern);

// Sentinel deliberately distinct from every possible pattern string — a list item literally
// named "end-of-section" must still be collected, never misread as the section ending.
const END_OF_SECTION = Symbol('end-of-section');

const NO_HEADER_FOUND = -1;
// The header's 0-based index, plus one for the line after it, plus one to count from 1.
const FIRST_SECTION_LINE_FROM_HEADER_INDEX = 2;

// Classifies one line inside the `packages:` section: END_OF_SECTION for a non-list `key:` line,
// the trimmed pattern for a list item, or `undefined` for a line to skip (blank lines, comments,
// list items without a usable pattern).
const consumeSectionLine = (line: string): string | typeof END_OF_SECTION | undefined => {
  const trimmed = line.trim();
  // A repeated column-0 `packages:` header re-opens the already-open section (a no-op), so only
  // any OTHER non-list `key:` line ends the section.
  if (
    trimmed &&
    !trimmed.startsWith('-') &&
    trimmed.includes(':') &&
    !PACKAGES_HEADER_PATTERN.test(line)
  ) {
    return END_OF_SECTION;
  }
  if (!trimmed.startsWith('-')) {
    return undefined;
  }
  const patternValue = LIST_ITEM_PATTERN.exec(line)?.groups?.['pattern']?.trim();
  if (patternValue) {
    return patternValue;
  }
  return undefined;
};

// Collects the patterns from the lines after the `packages:` header, stopping at the line that
// ends the section. `firstLine` is the 1-based source line of the first of them, which is what a
// locator names.
const collectSectionPatterns = (sectionLines: string[], firstLine: number): DeclaredPattern[] => {
  const patterns: DeclaredPattern[] = [];
  for (const [offset, line] of sectionLines.entries()) {
    const consumed = consumeSectionLine(line);
    if (consumed === END_OF_SECTION) {
      break;
    }
    if (consumed !== undefined) {
      patterns.push({ locator: `pnpm-workspace.yaml:${firstLine + offset}`, pattern: consumed });
    }
  }
  return patterns;
};

// Consume a scalar and its delimiter together. Never return a prefix of an unsupported list.
const inlineItem = (line: string, start: number) => {
  const item =
    /\s*(?:"(?<double>[^"\\]+)"|'(?<single>[^']+)'|(?<plain>[a-zA-Z_./][\w./*?-]*))\s*(?:(?<end>(?:,\s*)?\]\s*(?:#.*)?$)|,)/uy;
  item.lastIndex = start;
  const groups = item.exec(line)?.groups;
  const pattern = groups?.['double'] ?? groups?.['single'] ?? groups?.['plain'];
  if (!pattern || (groups?.['plain'] && /^(?:true|false|null)$/iu.test(pattern))) {
    return;
  }
  return { done: Boolean(groups?.['end']), next: item.lastIndex, pattern };
};

const inlinePatterns = (line: string, index: number): DeclaredPattern[] => {
  const patterns: DeclaredPattern[] = [];
  let start = line.indexOf('[') + 1;
  for (;;) {
    const item = inlineItem(line, start);
    if (!item) {
      return [];
    }
    patterns.push({ locator: `pnpm-workspace.yaml:${index + 1}`, pattern: item.pattern });
    if (item.done) {
      return patterns;
    }
    start = item.next;
  }
};

// Build list of patterns in packages section
const collectPnpmPatternEntries = (source: string[]): DeclaredPattern[] => {
  const lines = source.map((line, index) => (index === 0 ? withoutBom(line) : line));
  // Tested against the untrimmed line so only a column-0 `packages:` key opens the
  // section; an indented `packages:` (e.g. nested under `catalog:`) must not.
  const headerIndex = lines.findIndex((line) => line.startsWith('packages:'));
  if (headerIndex === NO_HEADER_FOUND) {
    return [];
  }
  const header = lines[headerIndex] ?? '';
  if (!PACKAGES_HEADER_PATTERN.test(header)) {
    return /^packages:\s+\[/u.test(header) ? inlinePatterns(header, headerIndex) : [];
  }
  return collectSectionPatterns(
    lines.slice(headerIndex + 1),
    headerIndex + FIRST_SECTION_LINE_FROM_HEADER_INDEX,
  );
};

const collectPnpmPatterns = (lines: string[]): string[] =>
  collectPnpmPatternEntries(lines).map((entry) => entry.pattern);

const UTF8_BOM = '\uFEFF';

const withoutBom = (text: string): string => (text.startsWith(UTF8_BOM) ? text.slice(1) : text);

/** Parses a JSON manifest, without one leading UTF-8 byte order mark. Node and npm accept one and
 * reject two, and so does this. */
const parseJsonManifest = (raw: string): unknown => JSON.parse(withoutBom(raw));

// Extract name field from package data
const extractPackageName = (data: Record<string, unknown>): string | undefined => {
  const { name } = data;
  if (typeof name === 'string') {
    return name;
  }

  return undefined;
};

/** The manifest's own `version`, when it declares one as a string.
 *
 * It never reaches `config.toml`. It is evidence for `detectTagFormatForVersion`, which uses it to
 * pick out a tag the repository actually wrote and hands back that tag's shape — so what is stored
 * comes from the tag list, as it did before, and this only decides which tag counts. */
const extractPackageVersion = (data: Record<string, unknown>): string | undefined => {
  const { version } = data;
  return typeof version === 'string' ? version : undefined;
};

/** What a caller is told when a manifest could not be turned into an answer.
 *
 * A fixed string, never the parser's own message. `JSON.parse` embeds the offending input in its
 * message for some malformations and not others — measured on Node 24, `{"url":SECRET}` produces
 * ``Unexpected token 'S', "{"url":SECRET}" is not valid JSON`` while a trailing-garbage document
 * produces only a position. A manifest is checkout content, so forwarding that message put
 * third-party bytes into a `refs resolve --json` reason, and which malformations do it is a
 * property of the Node version rather than anything refs decides.
 *
 * A position IS lost. `JSON.parse`'s message sometimes carries one, and Node exposes it nowhere
 * else — so someone debugging their own file gives up a little. That is the deliberate trade: the
 * same message carries the input for other malformations, which of them do so is a property of the
 * Node version, and a manifest belongs to somebody else.
 *
 * Worded for everything the catch covers, not only a syntax error. A manifest that is exactly
 * `null` parses fine and then throws on the first property access, so "not valid JSON" would be a
 * false statement about a valid document. */
const MALFORMED_MANIFEST_REASON = 'manifest could not be read or interpreted';

export {
  MALFORMED_MANIFEST_REASON,
  collectPnpmPatternEntries,
  collectPnpmPatterns,
  extractPackageName,
  extractPackageVersion,
  parseJsonManifest,
  parseNpmWorkspaceEntries,
  parseNpmWorkspaces,
  withoutBom,
};
export type { DeclaredPattern };

import {
  buildSkillVersionCheck,
  readSkillSource,
  skillCliVersionOf,
  unreadableSkillCheck,
} from './doctor-skill-version.ts';
import { readdir, realpath } from 'node:fs/promises';
import type { CheckResult } from './doctor-types.ts';
import type { CliContext } from '../context.ts';
import { activeCodexPluginVersionOf } from './doctor-skill-plugin-version.ts';
import { join } from 'node:path';

// `refs doctor`'s `skill` check: reads the installed skill's YAML frontmatter out of every install
// location it knows about and compares the `metadata.cli_version` it pins against the running CLI
// version. Split out of doctor-checks-basic.ts (which keeps `git`/`node`/`config` — the checks that
// are environment probes rather than filesystem lookups) when the location table below grew past
// what the two could share under the repo's 300-line cap. The version comparison itself lives in
// doctor-skill-version.ts.

const AGENTS_SKILL_SEGMENTS = ['.agents', 'skills', 'refs', 'SKILL.md'] as const;
const AGENT_HOME_SKILL_SEGMENTS = ['skills', 'refs', 'SKILL.md'] as const;
const PROJECT_CLAUDE_SKILL_SEGMENTS = ['.claude', 'skills', 'refs', 'SKILL.md'] as const;
const SKILL_INSTALL_HINT = 'npx skills add kaisers-io/refs';
const PLUGIN_UPDATE_HINT = 'codex plugin marketplace upgrade';

type SkillCandidate = {
  display: string;
  /** The command that updates this copy, quoted by a stale verdict. */
  hint: string;
  label: string;
  path: string;
};

/** A location's base directory paired with the short form the "not found" message names it by. The
 * two always travel together because an env override moves both at once: `$CLAUDE_CONFIG_DIR` does
 * not just change where the check looks, it changes which directory it is honest to name. */
type SkillRoot = {
  display: string;
  path: string;
};

const rootOf = (path: string | undefined, display: string): SkillRoot | undefined =>
  path === undefined ? undefined : { display, path };

/** One agent's own configuration directory, honouring the installer's env override
 * (`$CLAUDE_CONFIG_DIR`, `$CODEX_HOME`) exactly as `vercel-labs/skills`' `src/agents.ts` resolves
 * it: a set, non-blank override wins over `<home>/<dirName>` outright — a user who sets either has
 * no `~/.claude`/`~/.codex` at all. Read through `ctx.env`, never `process.env`, like every other
 * environment read in this package — the overrides still come from the environment, only the home
 * directory behind them does not. An absent home with no override yields no candidate rather than
 * a `join()` on `undefined`. */
type AgentHomeArgs = {
  dirName: string;
  env: NodeJS.ProcessEnv;
  home: string | undefined;
  overrideName: string;
};

const agentHomeOf = (args: AgentHomeArgs): SkillRoot | undefined => {
  const { dirName, env, home, overrideName } = args;
  const override = env[overrideName]?.trim();
  if (override !== undefined && override.length > 0) {
    return { display: override, path: override };
  }
  return rootOf(home === undefined ? undefined : join(home, dirName), `~/${dirName}`);
};

/** The locations an installed skill is looked for — best-effort, and deliberately short.
 *
 * None of these paths is a stable contract. They are `vercel-labs/skills`' implementation detail:
 * the canonical directory has moved before, the README table documenting it is generated from the
 * installer's own source (and is already wrong for Codex), and 74 agents carry a global directory
 * each. Enumerating them is not a strategy, so this covers the installer's canonical location plus
 * the two agents `refs` documents an invocation for, Claude Code and Codex. Three consequences
 * worth knowing:
 *
 * - Project scope is the installer's DEFAULT (`-g` is opt-in), and `skills add` implies `-y` when
 *   it detects it is running inside an agent — so an agent-driven install lands in
 *   `<cwd>/.agents/skills/refs` and never touches `$HOME`. That is why the project entries exist.
 * - A single-target install (`skills add … -a claude-code`, with or without `-g`) silently switches
 *   to copy mode, as does a symlink failure on a filesystem without symlink support, so the
 *   per-agent directories can hold real, independent copies that drift from the shared one — not
 *   just symlinks into it.
 * - Copy mode skips the canonical directory outright, so `-a claude-code` at project scope — the
 *   installer's default scope — writes ONLY `<cwd>/.claude/skills/refs`, and nothing under
 *   `.agents` at all. That is the last entry, and note it takes NO env override: unlike the global
 *   directory, the installer's project path is a literal relative `.claude/skills`, so
 *   `$CLAUDE_CONFIG_DIR` does not move it. Codex needs no counterpart: it is a universal agent, so
 *   its project install resolves to `./.agents/skills` in every mode, copy included.
 *
 * The three global entries resolve their base from `ctx.homedir`, which `realContext()` fills from
 * `os.homedir()` — the same call the installer makes. Reading `$HOME` instead used to agree with it
 * everywhere except native Windows, where the variable is typically unset: all three entries
 * vanished there and a correctly installed skill reported as missing.
 *
 * A miss here is a `warn`, never a `fail`, and that is not a hedge: the skill's own capability gate
 * (`SKILL.md` §1) depends on none of this. It runs `refs --version` and compares the result against
 * the pin in the file the agent has already loaded, so a skill this check cannot see still gates
 * itself correctly. This check is a convenience for whoever runs `refs doctor`, not the gate.
 *
 * Order: the canonical global first, so a symlinked install is named by the directory holding the
 * real copy rather than by whichever agent links at it (`uniqueByRealPath` keeps the first entry);
 * then the two per-agent globals; then project scope last — the narrowest reach, and the only pair
 * whose meaning depends on where `refs doctor` happened to be run, canonical before per-agent there
 * too, for the same reason. */
// An empty `homedir` is treated as no home at all: `os.homedir()` returns a string on every platform,
// but a blank one would turn `join(home, '.agents')` into a path relative to the process's cwd — a
// lookup somewhere nobody installs to, reported as if it were `~`.
const homeOf = (ctx: CliContext): string | undefined =>
  ctx.homedir.length > 0 ? ctx.homedir : undefined;

const codexRootOf = (ctx: CliContext): SkillRoot | undefined =>
  agentHomeOf({ dirName: '.codex', env: ctx.env, home: homeOf(ctx), overrideName: 'CODEX_HOME' });

const skillCandidatesOf = (ctx: CliContext): SkillCandidate[] => {
  const home = homeOf(ctx);
  const locations = [
    { label: 'shared ~/.agents', root: rootOf(home, '~/.agents'), segments: AGENTS_SKILL_SEGMENTS },
    {
      label: 'Claude Code',
      root: agentHomeOf({
        dirName: '.claude',
        env: ctx.env,
        home,
        overrideName: 'CLAUDE_CONFIG_DIR',
      }),
      segments: AGENT_HOME_SKILL_SEGMENTS,
    },
    {
      label: 'Codex',
      root: codexRootOf(ctx),
      segments: AGENT_HOME_SKILL_SEGMENTS,
    },
    {
      label: 'project ./.agents',
      root: rootOf(ctx.cwd, './.agents'),
      segments: AGENTS_SKILL_SEGMENTS,
    },
    {
      label: 'project ./.claude',
      root: rootOf(ctx.cwd, './.claude'),
      segments: PROJECT_CLAUDE_SKILL_SEGMENTS,
    },
  ];
  return locations.flatMap(({ label, root, segments }) =>
    root === undefined
      ? []
      : [
          {
            display: root.display,
            hint: SKILL_INSTALL_HINT,
            label,
            path: join(root.path, ...segments),
          },
        ],
  );
};

// Where `codex plugin add refs@kaisers-io` puts the skill. Codex installs a plugin into
// `<codex home>/plugins/cache/<marketplace>/<plugin>/<version>/` and loads it from there, and this
// repository's plugin root is `skills/`, whose manifest names `./refs` as its skill root — so the
// file is `<version>/refs/SKILL.md`.
//
// Only the plugin this repository publishes is looked at: `refs@kaisers-io`, the marketplace name
// coming from `.agents/plugins/marketplace.json`. Codex refuses to install a plugin whose manifest
// name differs from its directory, so the `refs` directory already says the manifest is named
// `refs`; the marketplace directory is the rest of the identity. Another marketplace can publish a
// plugin called `refs` too, and Codex then loads its skill under the same `refs:refs` name, but
// what it ships is not this skill and `codex plugin marketplace upgrade` is not what fixes it.
//
// Only the version directory Codex loads is checked (see doctor-skill-plugin-version.ts), not every
// one left in the cache.
//
// Whether Codex has the plugin ENABLED is not checked, and the label says so. Codex resolves that
// from layered configuration — the user's `config.toml`, a trusted project's `.codex/config.toml`
// that overrides it, managed and cloud settings — and the only supported reader of the result is
// `codex plugin list`: a run of a binary that may not be on PATH, measured at 5.7 s cold. A
// disabled plugin keeps its cache, and `codex plugin marketplace upgrade` refreshes a disabled
// plugin's files as well, so the hint below still fixes the copy it names.
const PLUGIN_CACHE_SEGMENTS = ['plugins', 'cache'] as const;
const PLUGIN_MARKETPLACE = 'kaisers-io';
const PLUGIN_NAME = 'refs';
const PLUGIN_LABEL = `Codex plugin ${PLUGIN_NAME}@${PLUGIN_MARKETPLACE} (enabled state not checked)`;
const PLUGIN_SKILL_SEGMENTS = ['refs', 'SKILL.md'] as const;

/** Directory names under `path`, or none: an absent or unreadable directory means nothing is
 * installed there that this check can see, never a problem of its own. */
const subdirectoriesOf = async (path: string): Promise<string[]> => {
  try {
    const entries = await readdir(path, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    return [];
  }
};

const PLUGIN_SEGMENTS = [...PLUGIN_CACHE_SEGMENTS, PLUGIN_MARKETPLACE, PLUGIN_NAME] as const;

const pluginCacheDisplayOf = (codexRoot: SkillRoot): string =>
  [codexRoot.display, ...PLUGIN_SEGMENTS].join('/');

const codexPluginCandidatesOf = async (codexRoot: SkillRoot): Promise<SkillCandidate[]> => {
  const pluginDir = join(codexRoot.path, ...PLUGIN_SEGMENTS);
  const version = activeCodexPluginVersionOf(await subdirectoriesOf(pluginDir));
  if (version === undefined) {
    return [];
  }
  const path = join(pluginDir, version, ...PLUGIN_SKILL_SEGMENTS);
  const display = pluginCacheDisplayOf(codexRoot);
  return [{ display, hint: PLUGIN_UPDATE_HINT, label: PLUGIN_LABEL, path }];
};

type FoundSkill = {
  hint: string;
  label: string;
  realPath: string;
  /** `undefined`: something is there, but not a skill file `readSkillSource` will read. */
  source: string | undefined;
};

/** `realpath` before the read so a symlinked install can be recognised as one copy rather than
 * several. An absent path (the usual case — nobody has all five) means "nothing to compare
 * here", and an install that exists nowhere falls through to `notFoundOf` below. Something present
 * that cannot be read as a skill file is reported instead (`readSkillSource`). Read-only
 * throughout: `refs` writes nothing outside `REFS_HOME`. */
const readSkillAt = async (candidate: SkillCandidate): Promise<FoundSkill | undefined> => {
  const { hint, label, path } = candidate;
  try {
    const realPath = await realpath(path);
    return { hint, label, realPath, source: await readSkillSource(realPath) };
  } catch {
    return undefined;
  }
};

/** Keeps the first entry per resolved path. `skills add` leaves `~/.claude/skills/refs` (and
 * others) pointing at `~/.agents/skills/refs`, so without this the one installed copy would be read
 * twice and reported as if separate installs agreed — or, once the location list grows, disagreed.
 * `Map` iteration is insertion-ordered, so the earliest location wins. */
const uniqueByRealPath = (entries: readonly FoundSkill[]): FoundSkill[] => {
  const byRealPath = new Map<string, FoundSkill>();
  for (const entry of entries) {
    if (!byRealPath.has(entry.realPath)) {
      byRealPath.set(entry.realPath, entry);
    }
  }
  return [...byRealPath.values()];
};

/** Deliberately not "refs skill not found": with env-overridable per-agent directories, project
 * scope as the installer's default, and 70-odd agent directories this deliberately does not look
 * at, "it is not installed" is not a claim this check can make. So it says what it actually knows —
 * which places it looked — and keeps the install hint for the case where the skill really is
 * missing. One line, because both a human and an agent read it.
 *
 * Derived from the candidates rather than written out, so the list is true in every configuration.
 * A hardcoded `~/.claude` would be a lie under `$CLAUDE_CONFIG_DIR`, which MOVES the search rather
 * than widening it: the message would send its reader — quite possibly an agent acting on it — to
 * inspect the one directory this check has just finished arguing nothing reads. */
const notFoundOf = (displays: readonly string[]): CheckResult => ({
  detail: `refs skill not found in the locations this check knows about (${displays.join(', ')}) — an install anywhere else is invisible here and still works; if it really is missing: ${SKILL_INSTALL_HINT}`,
  name: 'skill',
  status: 'warn',
});

/** Reports the skill as installed AND in step with this CLI. The skill and the CLI ship through
 * different channels (`skills add` from git, `npm i -g` from the registry), so they can drift
 * silently; the skill pins the CLI version it was written against in its frontmatter, and this
 * check is the only thing that ever compares the two.
 *
 * Every distinct copy is checked, and a problem in ANY of them wins over an `ok` in the others:
 * `doctor` cannot know which agent is about to read the skill, so a stale Claude Code copy must
 * not be hidden by a current shared one. The `detail` names the location so the fix is
 * unambiguous. */
const checkSkill = async (ctx: CliContext): Promise<CheckResult> => {
  const codexRoot = codexRootOf(ctx);
  const plugins = codexRoot === undefined ? [] : await codexPluginCandidatesOf(codexRoot);
  const candidates = [...skillCandidatesOf(ctx), ...plugins];
  const found = await Promise.all(candidates.map((candidate) => readSkillAt(candidate)));
  const checks = uniqueByRealPath(found.filter((entry) => entry !== undefined)).map((entry) =>
    entry.source === undefined
      ? unreadableSkillCheck(entry)
      : buildSkillVersionCheck({
          cliVersion: ctx.cliVersion,
          hint: entry.hint,
          label: entry.label,
          skillVersion: skillCliVersionOf(entry.source),
        }),
  );
  const pluginCache = codexRoot === undefined ? [] : [pluginCacheDisplayOf(codexRoot)];
  const searched = new Set([...candidates.map((candidate) => candidate.display), ...pluginCache]);
  return checks.find((check) => check.status !== 'ok') ?? checks[0] ?? notFoundOf([...searched]);
};

export { checkSkill };

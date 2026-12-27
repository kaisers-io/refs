import { join } from 'node:path';

// The base directories `refs doctor`'s `skill` check looks in (`doctor-checks-skill.ts`).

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

export { agentHomeOf, rootOf };
export type { SkillRoot };

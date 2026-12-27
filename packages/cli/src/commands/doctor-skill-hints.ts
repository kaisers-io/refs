import { join } from 'node:path';
import { rmCommand } from '../shell-quote.ts';

// The commands `refs doctor`'s `skill` check prints, by where the outdated copy is.

const SKILL_INSTALL_HINT = 'npx skills add kaisers-io/refs';
// Without `-g` the installer writes to the project and leaves a stale global copy as it is.
const SKILL_GLOBAL_HINT = `${SKILL_INSTALL_HINT} -g`;
const PLUGIN_UPDATE_HINT = 'codex plugin marketplace upgrade';

/** The installer has no way to update a copy in Codex's own directory: for Codex it writes to
 * `~/.agents`, which Codex reads too. So the old copy has to go first. */
const codexHintOf = (codexHome: string | undefined): string => {
  const removal =
    codexHome === undefined ? undefined : rmCommand(join(codexHome, 'skills', 'refs'));
  return removal === undefined
    ? `remove that copy, then: ${SKILL_GLOBAL_HINT}`
    : `${removal} && ${SKILL_GLOBAL_HINT}`;
};

export { PLUGIN_UPDATE_HINT, SKILL_GLOBAL_HINT, SKILL_INSTALL_HINT, codexHintOf };

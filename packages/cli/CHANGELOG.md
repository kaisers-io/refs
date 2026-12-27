# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.22.0] - 2026-12-27

### Fixed

- **Credentials are redacted in more url shapes.** `ssh:user:password@host/path`, a password that
  holds an `@`, and a token longer than 256 characters could appear in a message or in `refs show`, and
  the hint `refs add --description` prints repeated the source url with its user name.
- **`refs doctor` no longer reports `ssh-auth` as `ok` when it could not connect.** An ssh url whose
  user name begins with `-` was read by ssh as an option, and an unreachable host or network, or a
  server that hung up, counted as success. All of these are now a warning.
- **`refs doctor` no longer names a repair that does nothing after the refs home was moved.** Each
  checkout stores the path of the hooks directory, so `hooks-guard` fails for all of them. It named
  `refs init`, which does not touch checkouts, and the same failure came back. It now shows the path
  each checkout stores and says how to have it cloned again. A checkout whose git configuration cannot
  be read is reported as that.
- **refs refuses a git config include inside the checkout under any spelling of its path.** When the
  include and the checkout named the same directory differently, one of them through a symlink, refs
  started git with it. When refs or git cannot read a checkout's configuration, `refs sync`
  says so and no longer advises deleting the checkout as one refs did not make.
- **`refs add` and `refs sync` work when your git configuration rewrites the url.** With a mirror or
  an ssh rewrite (`url.<base>.insteadOf`), `refs add` cloned and then refused its own checkout with
  `conflict`, because it compared the rewritten url. It now compares the url stored in the checkout.
  A checkout that rewrites urls in its own configuration, or that ends up with several origin urls,
  is refused.
- **An empty `REFS_HOME` is refused instead of turning the current directory into the refs home.**
  `REFS_HOME="" refs init` created `config.toml`, `hooks/`, `locks/` and `sources/` in the current
  directory and set its mode to 0700. Every command now fails with a validation error (exit 3).
- Leave symlink targets unchanged when `refs init` repairs permissions on `config.toml` and `state.json`.
- **`refs doctor` prints the command that updates the copy it found.** For an outdated skill in a
  global directory it printed `npx skills add kaisers-io/refs`, which installs a second copy into the
  current project and leaves the global one as it was. The command now ends in `-g` for a global
  copy. For one in `~/.codex/skills`, which the installer never writes to, it also removes the old
  copy.
- Correct doctor advice and progress labels, list only editable ref fields, and report malformed file URL escapes as validation errors.
- **A `package.json` or `pnpm-workspace.yaml` that starts with a UTF-8 byte order mark is read.** The
  package was reported as `manifest_unreadable` and left out, or the workspace as undeclared. Node,
  npm and pnpm accept the mark, and refs now does so wherever it reads a manifest.
- Read simple inline pnpm workspace lists during scans and when comparing Git revisions.
- **`refs resolve --project` now resolves a symlinked project directory to its real path before
  looking up `node_modules`.** Node walks from the module's physical path by default, so walking from
  the lexical symlink path could report a different installed version than the one Node loads.
  When the real path cannot be resolved, `installed` is `unverifiable` with the new reason
  `project_unreadable`.
- **Removing a ref no longer deletes another ref's checkout.** When one repository path is a
  segment prefix of another, such as `platform/build` and `platform/build/soong` on
  android.googlesource.com, the second checkout lies inside the first, and `refs remove` on the
  outer ref deleted both. It now keeps the checkouts of other configured refs. `refs add` refuses
  to create such a pair, in either order, with a `conflict` naming the ref it overlaps, and
  `refs doctor` reports a pair an earlier version let in, as well as an orphaned checkout inside
  another one.
- **A ref removed while `refs sync` is running stays removed.** Sync could clone it again and write
  its state entry back, leaving an orphaned checkout after both commands had reported success. Sync
  now looks the ref up again before it touches the checkout and reports it as `failed`, naming the
  removal, and `refs remove` keeps the ref locked until its entry is gone, so that a sync cannot
  start in between.
- **`refs edit <ref> url` leaves a clone refs did not make alone.** It rewrote the clone's `origin`, where
  `refs sync` refuses to touch it. It now fails with `conflict` and changes nothing. It also waits for
  another command that is working on the same ref.

## [0.21.0] - 2026-12-21

### Changed

- **refs now requires Node.js 26 or newer.** Node 26 is the active LTS line; the floor was 24.2.
  The `refs` executable, `refs doctor`'s `node` check and the published `engines.node` all moved
  together, and the bundle now targets Node 26. On an older Node, `refs` exits with a message
  naming the required version instead of running.

- **The bundled `minimatch` moves from 11.0.10 to 11.0.20.** The releases in between fix three
  security advisories (GHSA-2mvf-44v5-7m6v, GHSA-49wm-jrhm-7jr8, GHSA-x3pc-7mcg-p4r2), bound the
  work done per match, and speed up partial matching of patterns with several `**`. The other
  fixes concern bracket, brace, extglob, `dot`, escape and Windows device-path handling, which the
  workspace patterns refs accepts never reach, so which packages are detected is unchanged.

## [0.20.0] - 2026-12-06

### Changed

- **A workspace pattern refs cannot expand is named by where it is declared, not by its text.**
  The `refs add --dry-run` warning, the `config-drift` detail and `structure.discovery_incomplete`
  used to quote the pattern, which is any string the repository wrote, of any length, newlines
  included, inside refs' own sentence. They now say `package.json workspaces[1]: unsupported_pattern`
  (counted from 0 in the repository's own list) or `pnpm-workspace.yaml:5` (the source line). A
  budget stop in a recursive pattern is named the same way. A failed lookup at a place the
  declaration built (a base directory, a literal directory, a literal suffix after a wildcard)
  used to report that built path, pattern text included; it now names the locator, plus the
  directory refs did observe when there is one (`package.json workspaces[1] at packages/a:
  manifest_unreadable`). A diagnostic's `path` is now always a path refs observed. Which packages
  are detected is unchanged.

- **The bundled `minimatch` moves from 11.0.9 to 11.0.10.** The release copies match options into
  an object without a prototype, so a `__proto__` key is read as a plain key. refs passes no
  options, so pattern matching is unchanged.

- **New managed checkouts skip git's init template.** `refs add` and the re-clone in `refs sync`
  pass an empty `--template=`, so nothing from a template set through `init.templateDir` or
  `GIT_TEMPLATE_DIR` is copied into the checkout: no configuration, hooks, filters or ignore
  rules. Checkouts cloned earlier keep their local settings; remove and re-add a ref to drop them.

### Fixed

- **Default-branch detection reads the remote ref, not git's abbreviation of it.** A repository
  with a tag named `origin/main` made `refs add` record `default_branch = "remotes/origin/main"`,
  and every later `refs sync` failed; deleting the tag upstream did not recover, because a fetch
  does not prune tags. refs now reads the full `refs/remotes/origin/HEAD` target and takes the
  branch after `refs/remotes/origin/`. `refs sync` likewise resets to the remote-tracking commit
  rather than `origin/<branch>`, which git refuses as ambiguous while such a tag exists. A config
  that recorded `remotes/origin/main` is corrected on the next sync.

- **`refs sync` refuses a default branch git will not accept when it re-clones a missing
  checkout.** The re-clone recorded whatever the repository's `HEAD` named, so a `HEAD` pointing
  at `-x` was written to config and broke every later sync. The ref now fails that sync and its
  configured `default_branch` is kept. `refs add` and the sync of an existing checkout apply the
  same check, with the same message.

- **`refs resolve` prints a remedy for an ambiguous package name that runs as printed.** When two
  refs register the same name, the suggested `refs resolve` put the name first and unguarded, so a
  name beginning with `-` was read as an option and the line exited with `unknown option`. It now
  attaches `--ref=`, ends options with `--` before such a name, and carries `--json` ahead of
  that `--`, so the line is already in the form an agent runs. A name with a control character in
  it gets the advice in words instead of a command, and the names and keys in the message are shown
  with control characters replaced, so a line break in a manifest cannot add a line to it.

- **These recovery messages no longer end in a command with a placeholder in it.** `refs list` on
  an empty config, `refs resolve` on an untracked or unusable url, `refs add --dry-run`, `refs add
  npm:` for a package without a repository field, `refs edit` given `--path` outside the package
  modes, and `refs tag` on a ref or package without a `tag_format` each suggested a line with
  `<source>`, `<url>`, `<file>`, `<ref>` or `<format>` in it, which a shell reads as an input
  redirection. `refs resolve` on an untracked url now prints the dry-run for that url; the others
  say what to pass, or name the `--help` that documents it.

- **`package.json` and `SKILL.md` reads are bounded.** Workspace detection, identity
  verification, entry points and `resolve --project` read each `package.json` whole, and `doctor`
  read each installed `SKILL.md` whole; detection also read every candidate manifest twice, with no
  limit on how many at once. Fifty `package.json` symlinks to one 20 MiB file took
  `refs add --dry-run` to 2.7 GB of memory, and a FIFO in place of a project's `SKILL.md` made
  `refs doctor` wait for a writer. These files are now read once each, as regular files of at most
  4 MiB for a manifest or workspace declaration and 64 KiB for every installed skill copy, opened
  non-blocking on POSIX (Windows has no such flag), and probed in batches of at most 16. A manifest
  that is a FIFO, a device or over the cap is left out of the package list and reported as
  `manifest_unreadable`, which marks the scan unreliable. A skill copy that is a FIFO, a device, a
  directory, unreadable, or over 64 KiB gets a `doctor` warning naming its location instead of
  counting as not installed.

- **`refs resolve` bounds the work it does on a package's entry-point declaration.** Every
  declared target cost a probe, and every node a place in the reply, with no limit on how many: a
  manifest declaring 20 000 subpaths took over a gigabyte of memory. A declaration past 16 384
  nodes, about three times the largest real one measured, is now reported as
  `entry_points.status: "unverifiable"` with `reason: "entry_points_budget_exceeded"` before any
  target is probed, and targets are probed a bounded number at a time.

- **A git url must spell its scheme with `://`.** refs now rejects `https:host/owner/repo` and
  `https:/host/owner/repo` with a validation error instead of accepting them; an npm package whose
  `repository.url` has that shape counts as having no usable repository field, and `refs sync`
  reports a ref whose stored url has it as failed instead of re-cloning a missing checkout from it.
  Urls written as `https://`, `ssh://`, `file://` and `git@host:path` are unchanged.

## [0.19.3] - 2026-11-21

### Fixed

- **`refs add --proposal` prints recovery commands that run as printed.** When the checkout a
  dry-run created was missing, the message said `run: refs add <source> --dry-run first`, a
  placeholder a shell reads as an input redirection. It now names the proposal's own url and the
  proposal file. When that checkout was corrupt, it said to run `refs remove`, which answers
  `not_found` for a ref that is not configured yet and leaves the checkout in place, followed by a
  `<source>` placeholder. It now prints the `rm -rf` that clears the checkout and the dry-run that
  recreates it. `refs sync`, where the ref is configured, keeps `refs remove`. A url that cannot be
  printed safely, such as one with credentials in it, gets the advice in words instead of a command.

## [0.19.2] - 2026-11-21

### Changed

- **The bundled `minimatch` moves from 11.0.5 to 11.0.9.** 11.0.7 removes a quadratic compile time
  for long wildcard patterns, a regression introduced in 11.0.0; refs compiles the workspace
  patterns read from a checkout, and a checkout is third-party content. No advisory was published
  for it. The bundled `commander` moves from 15.0.0 to 15.1.0, a release of parser fixes.

## [0.19.1] - 2026-11-08

### Security

- **Development installs resolve from the public npm registry, and stop on an unsupported Node.**
  The root `.npmrc` now pins `registry=https://registry.npmjs.org/`, so a user-level default
  registry such as a company mirror no longer decides where installs in this repository resolve,
  which trust-policy evidence and advisories they see, or which tarball URLs reach the lockfile. A
  user-level registry for a single scope (`@scope:registry=`) still applies to that scope.
  Its two previous settings were not read by pnpm 12, which takes only auth, registry, TLS and
  proxy settings from `.npmrc`. They now live in `pnpm-workspace.yaml` as `saveExact` and
  `engineStrict`, so `pnpm add` writes exact versions again and `pnpm install --frozen-lockfile`
  fails on a Node outside `engines.node`. The published CLI is unchanged.

### Changed

- **A re-run release job can no longer move the GitHub Latest release backwards.** The job that
  creates the GitHub release used to leave Latest to the API, which makes every new release Latest.
  Re-running a failed one for an older version after a newer release had shipped would therefore
  have marked the older version Latest. It now compares the tag with the current Latest release
  and always states the decision, and release entries for different tags are created one at a
  time.

- **Every release is now installed from npm on Linux, macOS and Windows after it is published.**
  The release workflow used to test only a tarball it packed itself, on Linux, while the package it
  published was assembled separately and never installed. A new job waits until the registry serves
  the version, installs it the way a user does, and runs the same smoke test that pull requests now
  run on all three platforms: add, list, sync, resolve and remove of a local repository, each
  outcome checked. It runs after publication and cannot stop a release; `CONTRIBUTING.md` says what
  to do when it fails.

### Documentation

- **`refs edit --remove`, `--decline` and `--undecline` are in the command references.**
  `docs/commands.md` lacked all three and the skill's `COMMANDS.md` lacked `--remove`, although
  they shipped in 0.13.1 and 0.14.0. Both now give the synopsis, the `--json` data each mode
  returns, and its exit codes. A test now fails when a registered command or option is missing
  from either reference.

- **The README says how to upgrade.** A new `Upgrading` section gives the commands that move the
  CLI and the skill (or the Codex plugin) to a new release together, notes that a global skill
  install needs `-g` again, and points at `refs doctor` and the changelog for what follows.
  `docs/install.md` and the npm package README link to it.

- **`SECURITY.md` is the policy again, and the security model has its own page.** The reporting
  process, supported versions and scope lists stay in `SECURITY.md`, which GitHub shows as the
  repository's security policy. The account of the git processes refs starts, of configured hooks,
  filters and `core.fsmonitor`, and of untrusted checkout content moved unchanged to
  `docs/security.md`. A report now names what a useful one contains.

## [0.19.0] - 2026-11-07

### Security

- **`SECURITY.md` now describes the git processes refs starts.** A new section states which
  inherited git variables refs removes and which it keeps (command-scope configuration, and
  settings such as `GIT_SSH_COMMAND`), which commands pin refs' hooks directory above an inherited
  `core.hooksPath` and which do not, how the time limit ends git and the processes it started and
  where that cannot be confirmed, when a failed clone is removed and when it is kept but unmarked,
  how refs' `core.fsmonitor` and configured-hook overrides work on git 2.54 and later and what they
  cost, what still runs (content filters, during `refs add`'s clone too), and which git versions
  the controls were measured on. refs enforces no minimum git version, and the section says so. The
  section describes the controls of #249, #251 and #252 and holds only for a release that contains
  them (#217).

- **A program inside a checkout can no longer run in place of git.** refs starts git with its
  working directory inside a checkout, and on Windows the process spawn looks in that directory
  before `PATH`, so a `git.exe` or `git.com` tracked at a reference's root ran on the next
  `refs sync` or `refs doctor`. On every platform, an empty or relative `PATH` entry pointed at the
  same directory. refs now resolves every program it starts through absolute `PATH` entries only
  and starts that absolute path; a program found nowhere else fails as not found.

- **refs' own git no longer runs a configured fsmonitor command or configured hooks.** Every git
  process refs starts now carries `-c core.fsmonitor=` and `-c hook.<event>.enabled=false` for
  each event refs causes (`post-checkout`, `post-index-change`, `pre-auto-gc`,
  `reference-transaction`). Both mechanisms come from the user's own git configuration and both
  could run a script the checkout tracks, which `core.hooksPath` does not prevent. The fsmonitor
  override uses the empty value because git 2.35.1 and older would run `false` as a program. The
  event switch exists from git 2.55, but there a hook label named after an event turns it into
  that label's switch and the event's other hooks still run; git 2.54 can disable a configured
  hook only by its label. So on git 2.54 and later refs also reads every label from the
  configuration and all of its includes, conditional ones included whether or not they apply yet,
  and disables each one. When it cannot read the whole include graph, it refuses to start git
  instead. It reads them once per refs process and again only when a file it read changes, so a
  sync starts a handful of extra git processes rather than several per git command. Content
  filters stay enabled, because turning one off changes what a checkout contains (#194).

- **Development installs refuse dependency versions published with weaker trust evidence.**
  `pnpm-workspace.yaml` sets pnpm's `trustPolicy: no-downgrade`: a version published without the
  trusted-publisher or provenance evidence an earlier release of the same package had now fails
  `pnpm install`, including when it is already in the lockfile. Such a downgrade does not prove a
  compromise, but it is what a publish with a leaked token would look like, so the version is held
  back until someone reviews it. A test fails if the setting is removed or weakened, while a
  reviewed exception pinned to an exact version stays possible. The release build installs through
  the same policy, so this also covers the libraries bundled into the published CLI; the CLI's
  runtime behaviour is unchanged.

- **Every package in the lockfile is audited for advisories again.** Since the move to pnpm 12 the
  lockfile holds two YAML documents, and GitHub's dependency graph sees only part of it: the
  transitive packages bundled into the CLI, such as `brace-expansion` via `minimatch`, dropped out of
  Dependabot alerts. A new CI workflow runs `pnpm audit` over the whole lockfile on every pull
  request and weekly. It fails when the audit reports fewer packages than the lockfile holds
  registry packages, so a scanner that reads one document cannot pass as a clean result; this
  compares counts, a plausibility floor, and does not prove that each individual package was
  audited. A report it cannot fully read, such as an advisory with an unknown severity, fails as an
  incomplete audit rather than passing. Advisories listed in pnpm's `auditConfig.ignoreGhsas` are
  honoured.

### Added

- **`REFS_SYNC_CONCURRENCY` sets how many refs `refs sync` works on at once.** The default is
  still four. A whole number is clamped to 1–16, since every slot is a connection to a forge; any
  other value is ignored.

- **The skill installs as a Codex plugin.** `codex plugin marketplace add kaisers-io/refs` and
  `codex plugin add refs@kaisers-io` install the same skill `npx skills add` does, from the same
  directory, with nothing else from the repository. In Codex it is `$refs:refs`. The plugin does
  not install the CLI. `npx skills add`, the manual copy and the npm CLI work as before.

- **`refs doctor` recognises a Codex plugin install.** The `skill` check looks in Codex's plugin
  cache, so a plugin-only install no longer reads as missing, and a stale plugin is told to run
  `codex plugin marketplace upgrade` rather than `npx skills add`, which would add a second copy.
  The skill's own version gate gives the plugin copy the same advice. Doctor reads the copy
  Codex loads, from `refs@kaisers-io` only, and says that it does not check whether the plugin
  is enabled.

### Changed

- **`refs add --dry-run` warns about what git will run before it clones.** A `warnings` entry
  beginning `git-exec-surfaces:` repeats `refs doctor`'s check of that name: content filters, and
  any configured hook refs did not disable. `refs doctor` no longer reports an fsmonitor command
  or the configured hooks refs disables, because refs' own git no longer runs them.
  refs' own `status`, `checkout` and `reset` also refresh the index without fsmonitor's help,
  which is measurable on a very large tree (#194).

- **refs' git commands no longer follow a `GIT_DIR` inherited from the caller.** refs names each
  checkout by its working directory, but git lets `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE` and
  their siblings override that, and git exports them to every hook. A `refs add` or `refs sync`
  started from a hook, an alias or a wrapper therefore wrote refs' hooks path into the caller's
  repository (blocking its commits) and could `reset --hard` and `clean -fd` the caller's working
  tree, discarding uncommitted work. refs now removes git's repository-locating variables from
  every process it starts, the same set git itself removes before running a command in another
  repository. Command-scope configuration (`GIT_CONFIG_PARAMETERS`, `GIT_CONFIG_COUNT` and its
  pairs) and settings such as `GIT_SSH_COMMAND`, `GIT_ASKPASS` and proxies still pass through.

- **An inherited `core.hooksPath` no longer runs a checkout's own hooks.** refs marks each
  checkout with a repository-local `core.hooksPath`, but command-scope configuration outranks it,
  and git exports `GIT_CONFIG_PARAMETERS` to every hook started under `git -c`. An inherited
  relative `core.hooksPath=.githooks` therefore made `refs add` and `refs sync` run hooks the
  cloned repository tracks itself. Every git command refs runs now passes refs' hooks directory at
  command scope as well. This covers the clone, every git command of a sync, `refs doctor`'s
  dirty-checkout check (whose `git status` refreshes the index and runs `post-index-change`) and
  the `origin/HEAD` refresh that `add --dry-run` and a re-clone fall back to (which runs
  `reference-transaction` from git 2.54). The pin is applied once, to the process runner every
  command uses, so a git call added later cannot leave it out.

- **`refs doctor` runs at most 8 per-checkout `git` probes at a time.** The `hooks-guard` and
  `dirty-checkouts` checks used to start one `git` process for every checkout at once, so a home
  with hundreds of refs spawned hundreds of processes in one burst. Results are unchanged.

- **The plugin manifest's version is a third release version site.** `pnpm versions --set` and
  `--check` cover `skills/.codex-plugin/plugin.json` alongside the CLI package and the skill pin,
  because Codex installs updates by that version.

- **The docs say which shell a printed command is for.** The repairs `refs doctor` and `refs sync`
  suggest, and the next steps some errors name, are POSIX shell syntax: values are single-quoted
  and an embedded quote is written as `'\''`. PowerShell and cmd.exe read that differently, so on
  Windows the commands belong in Git Bash. The README and install page also claimed the full test
  suite runs on Windows. It runs there, but some tests are skipped, mostly ones that need POSIX
  file modes, a pseudo-terminal, a POSIX shell to run a printed command through, or a file name
  Windows does not allow, and the docs now say so.

### Fixed

- **git can no longer keep `refs add` or `refs sync` waiting forever.** git asks for a missing
  HTTPS username or password on the terminal itself, so a remote that needed credentials, with no
  credential helper set up, left refs at a prompt that an agent cannot answer, while refs held the
  lock for that ref. refs now runs git with `GIT_TERMINAL_PROMPT=0` unless you set it yourself. git
  then fails at that point with a message that names credential helpers. Set
  `GIT_TERMINAL_PROMPT=1` to type credentials by hand again.

- **A git command that stops making progress now ends.** Each git command refs runs gets a time
  limit, `REFS_GIT_TIMEOUT` seconds (default 900, `0` for no limit). When it runs out, refs ends
  git together with the helper processes git started. Before this, those helpers kept running
  after git had exited and refs kept waiting for them. refs waits until the processes it found are
  gone, and forces any that ignore the request to stop; git exiting first does not cut that
  short. A clone that is cut off this way no longer leaves a half-made checkout that the next
  `refs add` or `refs sync` would take for a working one. Only a clone refs itself started is
  removed; anything else at that path is left alone. If refs cannot confirm that every process
  the clone started has ended, it does not delete the checkout under a process that may still be
  writing to it: it leaves it in place, marks it so that refs will not use it, and says so.

- **`refs remove` no longer fails when something appears in a parent directory while it prunes.**
  If another process created an entry in an emptied parent between refs listing it and removing
  it, such as a concurrent `refs add` of another ref under the same owner, the removal reported
  `ENOTEMPTY` and kept the ref registered although its checkout was already deleted. A directory
  that is in use is where pruning stops anyway, so the removal now succeeds and leaves that entry
  alone.

- **The skill's quoting example for `refs edit` names the ref first.** `COMMANDS.md` showed
  `refs edit --package='<name>' path '<new-path>' '<ref>'`. Options may move but positional
  arguments keep their order, so with real values substituted `path` became the ref query and the
  command exited `4` with `no ref matches 'path'`. It now reads
  `refs edit '<ref>' --package='<name>' path '<new-path>' --json`, the form `INVESTIGATE.md`
  already used.

- **The skill no longer says `refs add` cannot register a repository root.** A root is not one of
  its own glob targets, but `refs add` probes a named root separately and proposes it at `.`. An
  unregistered root now reads as what it is: a ref added before that probe, a root named upstream
  later, or one left out or removed since — and not every root is registered, since a nameless root
  has nothing to register and a member declaring the same name wins.

### Documentation

- **Preparing blobless checkouts for offline use.** `docs/configuration.md` now says that
  `clone_mode` only takes effect when a checkout is cloned, and how to get the history's file
  contents onto disk for an existing ref.

## [0.18.2] - 2026-10-13

### Security

- **Bundled dependencies moved past known denial-of-service advisories.** `smol-toml` 1.8.0 →
  1.9.1 fixes quadratic-time parsing ([GHSA-r4xh-jqrq-34v2](https://github.com/advisories/GHSA-r4xh-jqrq-34v2));
  refs parses `config.toml` with it. `brace-expansion` 5.0.9 → 5.0.12, reached through
  `minimatch`, fixes unbounded recursion and quadratic expansion
  ([GHSA-qhr7-859c-m2p7](https://github.com/advisories/GHSA-qhr7-859c-m2p7),
  [GHSA-6j4f-fj2g-mc7p](https://github.com/advisories/GHSA-6j4f-fj2g-mc7p),
  [GHSA-q2hr-2g5m-vwhr](https://github.com/advisories/GHSA-q2hr-2g5m-vwhr)); refs matches
  workspace patterns read from a checkout with it, and a checkout is third-party content. `zod`
  4.6.2 → 4.6.7. All three are bundled into the published CLI.

### Changed

- **An invalid `config.toml` is reported in the new parser's words.** The message still carries
  only the fault and its position, never a line of the file, but the fault is named differently
  and the column points at the offending character rather than the start of the line.
- **Development moved to pnpm 12 and Node 24.21.** The development toolchain moved too: `oxlint`, `oxfmt`,
  `vitest`, `vite`, `tsdown`, and `@types/node` within the 24 line. The published CLI has no pnpm
  requirement of its own.

## [0.18.1] - 2026-09-20

### Changed

- **The README describes what `refs` is for, rather than one thing it does.** It read as a tool for
  looking up a library and diffing two releases. That is one question of several, and the ones it
  left out are the ones people reach for it with: a change you just made and which of your own
  repositories it breaks, source no model has been trained on, a flow that crosses four services.
  Every example is now a prompt you say to an agent, because that is how the tool is used; the CLI
  is shown where typing one is quicker.

  Two documents are new. [`docs/investigations.md`](https://github.com/kaisers-io/refs/blob/main/docs/investigations.md)
  works six questions through and ends each one with what the answer leaves open, which is the part
  a worked example usually omits. [`docs/install.md`](https://github.com/kaisers-io/refs/blob/main/docs/install.md)
  covers installing the skill without `skills add`, and the platform notes.

  Seven claims that did not hold were corrected in the process: reading a version from a lockfile
  (refs answers that itself, and says when it cannot), "no per-file request over the network" (a
  blobless checkout fetches history on demand), a file link presented as always clickable (it
  depends on the terminal), `refs sync` described as fetching only what has gone stale (it fetches
  every ref; `--stale-only` is the flag), and three more. The code is unchanged: this release is
  the package page and the documentation that ships beside it.

## [0.18.0] - 2026-09-20

### Fixed

- **`refs add` derives a tag format from the version a package is at, not from how often a shape
  occurs.** Detection counted: it replaced the version in every tag with `{version}` and proposed
  the most frequent result. That answers "what do most of this repository's tags look like", which
  is a different question from "how does this package tag its releases" and gives a different
  answer whenever the package asked about is not the most-tagged one.

  Measured against the repositories themselves, before this change: `refs tag effect 3.22.2` exited
  `not_found`, because `Effect-TS/effect` has 63 `effect@…` tags against 668 `@effect/platform-node@…`
  and the count named the sibling. `refs tag kysely 0.29.6` exited `not_found`, because
  `kysely-org/kysely` tagged its older releases bare and its current ones with a `v`, and the
  majority is the shape no current release carries. Worse than either, `@effect/vitest` at `0.30.0`
  resolved to `@effect/platform-node@0.30.0` — a tag that exists, at which that package does not.

  Now each package's own manifest version is used as an anchor. A tag that ends in exactly that
  version at a digit boundary is a tag that package's release wrote, and its shape is the format:
  what gets stored is still a real tag the repository published, re-expressed with `{version}` in
  place of the version it carried. Where a repository offers no version to anchor on — every
  repository that ships no `package.json`, and every package whose declared version was never
  tagged — the count is still the answer, unchanged.

  **A tag naming a different package is never an answer.** It is the mistake counting makes, and
  accepting it at one version would only make it quieter. Where two spellings of the same release
  both exist, the anchor yields nothing rather than one of them, and the count answers as before.

  **A format that names a package goes on that package, never on the ref.** A repository-wide tag
  is evidence about the repository; a tag carrying a name is evidence about what it names, and the
  ref's format is what every package WITHOUT one of its own inherits. So `vercel/next.js`, which
  carries a bare `1.0.0` tag from 2016 while a private benchmark package inside it declares version
  `1.0.0`, gets no override for that package — and a repository whose root releases as
  `root@2.0.0` while its members release under a plain `v` keeps the plain `v` on the ref, so a
  member with nothing of its own still resolves. Being at the repository root is evidence about the
  root, not about the members beside it.

  What is left at ref level is the case `kysely` is: a root that releases under the repository-wide
  shape, where counting named a shape no current release carries.

  Across five repositories, 30 of 31 new per-package formats resolve the package they name and the
  31st is the benchmark package above, now not written. Everything else in every proposal is
  byte-identical to before.

- **`refs add` refuses a repository whose default branch is a name git will not accept.**
  `default_branch` was stored as ordinary text, and a branch name is not ordinary text. The value
  is read from the repository's own `HEAD`, not typed by anyone: `git branch` will not create a
  name beginning with `-`, but the ref FORMAT permits one, `update-ref` writes it, it clones
  through, and `HEAD` may point at it. Such a ref was recorded without complaint and then failed at
  every `refs sync` with `fatal: '--upload-pack=id' is not a valid branch name` — git objecting to
  a value the caller never supplied, one command after the one that could have said so.

  `refs add` and `refs edit` now refuse such a name where it enters. Nothing runs: `checkout -B` validates its
  argument as a branch name before anything else, and the values that reach a verb with a
  command-executing option (`--upload-pack` on `clone` and `fetch`) are fixed.

  **The rule is git's own, and no stricter.** The predicate reimplements a rule that lives in git,
  because a Zod refinement is synchronous while `check-ref-format` is a child process — so a test
  runs the real `git check-ref-format --branch` over the generated names and asserts the two never
  disagree. That test caught the first attempt: it was written with `\p{Cc}`, and git accepts all
  32 C1 controls (U+0080-U+009F) that class rejects.

  **The stored schema stays permissive, deliberately.** `readConfig` parses the whole document, and
  `edit` and `remove` both read it before they can change anything — so refusing an old entry would
  turn one unusable ref into an unusable home, with no way left to repair it, and would take every
  unrelated ref in the file with it. The entry points refuse a new bad value instead; an old one
  stays reachable so it can be removed.

### Added

- **`refs doctor` reports a refs home whose access modes are too open.** `refs init` creates and
  repairs everything refs owns with explicit modes — `0700` directories, `0600` files — but `init`
  is run once. A home created by an older refs under a permissive umask keeps whatever it got
  (measured: `umask 002` produced `drwxrwxr-x`, `umask 000` produced `drwxrwxrwx`), and somebody
  who upgrades and only ever runs `sync` was never told. A fix nobody is told about is not one.

  The check names each entry it found and the mode it has, and `hooks/` in particular: that is the
  directory every managed checkout points `core.hooksPath` at, and git resolves hook NAMES against
  it, so a second local principal able to write there gets code executed as the refs user during an
  ordinary `refs sync`. The remedy it prints is `refs init`, which already sets every one of them
  and needs no path interpolated into a command.

  Group and other are reported together rather than judged apart: a shared group may be deliberate,
  and refs cannot read that policy. On Windows the check reports that it does not apply, because the
  mode bits there do not say who may write.

  Two things it is careful not to claim. A path that could not be INSPECTED is reported as such
  rather than counted as nothing found — an `ELOOP` or an `EACCES` is a failure to look, and the
  quiet answer would otherwise assert something it had not established. And `refs init` is offered
  only where it would act: it deliberately does not chmod a symlinked directory, since `chmod`
  follows the link and the target's mode is its own owner's business, so a symlinked `sources/`
  pointing somewhere open is reported with "fix it where it points" instead of a repair that would
  leave the finding standing. The quiet message says "no group or other permission bits" rather than
  "reachable only by its owner", which mode bits alone do not establish.

### Added

- **Every drift finding in `refs doctor --json` carries its repair commands, already quoted.**
  `register`, `decline`, `repoint` and `unregister` sit beside the raw `name` and `path`, so
  nothing has to assemble a command out of values a tracked repository chose. That mattered most
  where the human output gives no command at all: once a directory holds enough unregistered
  packages the per-package line collapses to a count, which is exactly the large-monorepo case an
  agent is routed to `findings` for. A finding that can offer no command honestly carries none.

  Verified by taking three such commands out of `--json` and running them **verbatim** through a
  shell against a real checkout: a package directory with a space, a name containing `$(id)` and a
  name containing a single quote were all declined exactly, with nothing substituted.

### Changed

- **The skill states the quoting rule the CLI has always applied.** `COMMANDS.md`, `VERSIONS.md`,
  `INVESTIGATE.md` and `MAINTAIN.md` gave agent-facing templates with no quoting around values
  refs reports — a package name comes from a tracked repository's own manifest, a path from its
  directory layout, and a tag from its tag list. refs checks that those are true, not that they
  are safe to paste. The rule is now written down once: run the command refs printed; if you must
  build one, single-quote every interpolated value and close-and-reopen the quote around any single
  quote in it. Every RUNNABLE line in those documents follows it, and the command synopses — which
  show a verb's grammar rather than a line to paste — say so explicitly instead of being quoted as
  though they were.

  Two corrections to what those documents asserted. `git tag -l '<prefix>…'` needs a `--` before
  the pattern: a prefix beginning with `-` otherwise fails with
  `options '-v' and '-l' cannot be used together`, and the prefix comes from the repository's own
  tags. And git does not accept every metacharacter in a tag name — a semicolon, a single quote,
  backticks and `$(…)` it creates and lists back, but `git check-ref-format` refuses a space or a
  control character.

### Fixed

- **A checkout's own git hooks can no longer run during the clone that creates it.** `refs` points
  every managed checkout's `core.hooksPath` at its own hooks directory so hooks inside a checkout
  never run, but it set that only _after_ `git clone` returned. The clone's own checkout was
  therefore governed by whatever git config the invoking user already had — and `core.hooksPath`
  may be relative, in which case git resolves it inside the tree being cloned. A user with, say,
  `core.hooksPath = .githooks` set globally would run an upstream-tracked `.githooks/post-checkout`
  during `refs add`, before the proposal that add exists to put in front of a human. The managed
  path is now passed on the clone invocation itself, which git applies after initializing the new
  repository and before fetching and checking out.

- **A git url carrying an ASCII control character is refused.** The url canonicalizer returns the raw
  input as the clone url while deriving the stored ref key from the parsed one, so any character the
  URL parser silently removes can make those two name different repositories — the reason backslashes
  and percent escapes were already rejected. Tab, line feed and carriage return are a third door: the
  parser strips them _before_ it resolves `..`, so `.<TAB>.` reads as three characters to the raw
  check and as `..` to the parser. Git clones that literal path when it exists, so the result was a
  checkout whose recorded identity described a different repository. A sweep of every code point up
  to U+00FF plus the zero-width and bidi suspects found no fourth character with the same effect.

- **A syntax error in `config.toml` no longer reports the surrounding lines.** The TOML parser's
  message ends in a source excerpt — the offending line plus the nonempty lines either side of it —
  and refs forwarded it verbatim. A syntax error next to a ref's `url` therefore reported that url,
  credentials and all, through an ordinary command failure and before any schema or url handling
  ran, so none of the redaction applied elsewhere was reached. The fault and its line and column are
  still reported; the source is not.

### Changed

- **`refs show` redacts a credential in the ref url.** The url field is allowed to hold one: a bare
  ssh username is legal by design, and the read path accepts any non-empty string, so a hand-edited
  config can carry `user:pass@` too. `--json` is the agent contract, so that output leaves the
  terminal. The conventional `git@host` stays readable — redacting it would mark every ordinary ssh
  ref as credential-bearing while telling the reader nothing — but any other userinfo is replaced
  with `<redacted>@`, and the host and path are kept. The decision is made on the parsed url rather
  than by matching the string, and a value that can be neither parsed nor recognised as the scp form
  is redacted in full rather than printed.

### Changed

- **Text that cannot be written back is refused before it becomes configuration.** A lone surrogate
  is a valid JavaScript string with no UTF-8 encoding: the TOML serializer writes it as a `\ud800`
  escape and the parser then rejects that escape, so accepting one produced a home refs itself could
  no longer read — an unreadable configuration rather than a bad entry. The route in was JSON, which
  has an escape for a lone surrogate where TOML has none, so a `refs add --proposal` file could
  carry one into a package name, a description, the url, the default branch, a package path or a tag
  format. All of them now require text that round-trips, and the refusal names the field.

  Nothing narrows by length. The config is validated on every read, so a length bound would make an
  existing home unreadable, and unfixable through a CLI that cannot load it, over a value that
  round-trips perfectly well.

  Writing the config now proves the document can be read back instead of assuming it. `meta` is
  deliberately permissive — a key written by a future CLI passes through untouched — so no field
  schema can cover it, and a schema cannot keep the guarantee when a field is added later. Both
  `refs migrate` and every ordinary write go through the same check, which costs one parse: 0.4 ms
  on a 32 KB config holding 100 refs.

  `refs doctor` and `refs sync` no longer offer a `--decline` command for a name the configuration
  cannot store. The report validated the path alone, so it could print a command the configuration
  then refused. It now asks the shape that would be stored. A package called `constructor` stays
  declinable, which is the documented difference between declining and registering.

- **A tracked repository can no longer add a line to refs' human output.** A workspace member's
  name is taken from its manifest and printed at the head of every drift finding. A newline in that
  name produced a second line on stdout that was byte-for-byte indistinguishable from one refs
  wrote — and the obvious payload is a forged `To register it:` clause, because a genuine finding
  ends in exactly that shape. Every human line now goes through one neutralisation on its way out:
  C0/C1 control characters, the line terminators among them, are replaced with `?`. The name still
  reaches the reader; what it can no longer be is a line. Printable text outside ASCII is untouched,
  so nothing refs writes itself changes.

  An error message keeps its own line breaks — `refs add`'s two-phase instructions put each command
  on its own line, and `--verbose` appends a stack trace — so there the untrusted values are
  neutralised where they are composed INTO that layout instead. The package names that message
  lists come from the same manifests, and before this they could add a line of their own.

  **And no command is printed for a value one cannot carry.** Neutralising a line for display would
  otherwise rewrite the command inside it: `--package='a<LF>b'` becomes `--package='a?b'`, which
  names a different package. This is not a quoting problem — single quotes carry the character
  perfectly well, and a shell would accept the result; what the command stops being is one
  pasteable line that means what it says. Every value a printed command interpolates is subject to
  it: the package name, the path, the ref key, and the filesystem paths in the `rm -rf` and `rmdir`
  suggestions, where naming the wrong target cannot be undone. The builders in `shell-quote.ts`
  return nothing at all for such a value, so a command producer cannot forget the check, and the
  finding is reported without a command and with a pointer to `--json`, which carries the value
  exactly.

  The description placeholder in the register command is single-quoted rather than double-quoted:
  in double quotes a `$(…)` a reader substitutes for it would be expanded by their own shell before
  refs ever saw it.

  The `--json` envelope's parsed identity was never affected, because `JSON.stringify` escapes
  U+0000–U+001F, and it is unchanged.

- **`refs resolve` no longer answers whether a path outside the package exists.** A package's
  `exports` targets are third-party content, and a target could name any absolute path: `join`
  clamps `..` at the filesystem root, so depth was not something the manifest had to guess. The
  probe then reported `unverifiable` when something was there and `absent` when nothing was —
  a clean two-valued answer about a path the package has nothing to do with, with each `exports`
  subpath carrying its own, so one manifest batched many probes into a single reply.

  Nothing was ever read, and the containment rule that refuses to hand back a real path outside the
  checkout always held. What crossed was the classification of the refusal. An absence is now
  reported only where containment can be established, which also covers the shape a `..` guard
  cannot see — a symlink inside the package pointing out of it, in a target with no `..` at all.
  An entry point that is genuinely missing inside the package still reports `absent`, however
  deeply nested.

- **`refs doctor` looks in the hooks directory before reporting the checkouts guarded.** Every
  managed checkout is stamped with `core.hooksPath` pointing at one refs-owned directory, and git
  resolves hook NAMES against that directory — not against the two names refs installed there. The
  check asked only whether `pre-commit` and `pre-push` were present and executable, so it reported
  the guard intact while the directory held something else. Measured on git 2.54: a `post-checkout`
  placed there runs during `refs sync`, and `doctor` still answered `ok`.

  The directory is now enumerated, and anything refs did not install makes the check fail, naming
  every entry and printing one removal that clears all of them. Every failing fact is reported at
  once rather than one per run. A hooks directory that is not there at all says `run: refs init`,
  which is the remedy that fixes it.

  What the check does not claim is that every entry runs — a non-executable file does not. The
  finding is that the directory git resolves hook names against holds something refs cannot
  account for.

- **`refs doctor` no longer quotes a skill's declared CLI version back when it cannot read it.**
  Two of the five places the check looks for a `SKILL.md` are rooted at the working directory —
  for an agent session, whatever repository it happens to be in — and the frontmatter scan accepts
  any quote-free, whitespace-free token of any length. A repository could therefore put
  attacker-chosen prose, unbounded, into the `--json` detail that the bundled skill tells the agent
  to relay verbatim to a human. Measured: a 4208-character detail carrying the planted text.

  A value the version comparison cannot interpret now produces one short line naming both remedies
  and nothing from the file. A value it CAN interpret is bounded too: version components may be
  arbitrarily long, so four thousand digits compared fine and were quoted in full.

### Changed

- **refs chooses the access mode of everything it owns instead of inheriting it.** Every directory
  and file under `REFS_HOME` was created with no mode argument, so which principals could read or
  write them was decided by whatever umask the invoking process happened to carry. Measured:
  `refs init` under `umask 002` left the hooks directory group-writable, and under `umask 000`
  world-writable. That directory is the one every managed checkout points `core.hooksPath` at, and
  git resolves hook names against it — so anyone able to write there gets code run as the refs user
  during an ordinary `refs sync`. Under the default `umask 022` none of that applies, which is
  exactly the problem: refs neither chose nor recorded which of those it got.

  Directories are now `0700` and files `0600`. A refs home is a single-user directory, and this
  makes that explicit rather than incidental.

  `refs init` also applies them to a home that already exists, because `mkdir` sets a mode only on
  what it creates and `init` is the command that repairs a home. The repair removes group and other
  access and restores the owner's own; a directory that is a symlink is left alone, since `chmod`
  follows links and the mode of a directory outside the home is its owner's business. `config.toml`
  is repaired too — nothing rewrites it when the CLI version already matches, so it would otherwise
  keep an old mode forever. Checkouts under `sources/` are not touched: the directory above them is
  what controls access to them.

  A guard hook now gets its mode before it is published rather than after, so it is never briefly
  present and not executable.

- **A file refs cannot parse is no longer quoted back.** Node's `JSON.parse` embeds the offending
  input in its message for some malformations and not others, and refs forwarded that message.
  Measured: a `package.json` carrying a bare token produced the reason
  `SyntaxError: Unexpected token 'L', ...","token":LEAKED_abc"... is not valid JSON` in
  `refs resolve --json` — a manifest is checkout content, so that put third-party bytes into the
  output an agent parses. The same applied to `refs add --proposal`, where the document is one
  someone filled in by hand, quite possibly with a credentialed url in it.

  Both now report a fixed reason. The errno branch is untouched: an `ENOENT` or `EISDIR` is refs'
  own fact rather than a parser's. The position `JSON.parse` sometimes carries is given up, which
  is the deliberate trade — Node exposes it nowhere else, and which malformations carry the input
  along with it is a property of the Node version rather than anything refs decides.

### Changed

- **The guard in front of `refs sync`'s destructive step asks the same question as its three
  siblings.** Every managed checkout is stamped with `core.hooksPath` pointing at this home's hooks
  directory, and `add`, `doctor` and `resolve` all check for exactly that. The guard `sync` applies
  immediately before `checkout -B`, `reset --hard` and `clean -fd` accepted any non-empty value —
  weaker than the other three and weaker than its own comment, which described the strict check.

  No sync behaved differently: that guard's one caller already ran the strict check on the same
  directory immediately before it. It is closed because the weak predicate becomes the operative
  one as soon as a second caller appears, and a comment describing the strict check is an
  invitation to add that caller.

- **A command whose output hit the stream cap is treated as incomplete, everywhere it is read.**
  The runner publishes `stdoutTruncated` for exactly this, and its own contract says a caller
  parsing that output must treat it as incomplete — but no production code read the flag. The one
  place that reacted to truncation matched the literal text `refs: stdout exceeded` in stderr,
  which worked only while that note kept its wording and kept being routed there.

  Two readers of git history accepted a cut stream as a complete answer, and that direction is not
  quiet: the cut keeps the FIRST bytes, so a smaller answer looks like a real one. A
  `pnpm-workspace.yaml` cut mid-file still parses — as a declaration listing fewer directories than
  it has — so a narrowing reads as a widening and a package that was always there is announced as
  newly arrived. A cut list of changed paths loses the deletion at the end of it, which is where a
  package's previous name comes from, with the same result. Both now say they could not look.

  A run that both hit the cap and then timed out publishes both facts; it previously reported only
  the timeout.

- **A package name with no entry of its own is no longer answered for.** Four read paths looked a
  name up with plain bracket access, so a name absent from the record resolved up the prototype
  chain: `packages['toString']` answered with `Object.prototype.toString`, which is truthy and
  therefore looked registered. Measured with the built CLI: `refs tag <ref> 1.2.3 --package
  toString` returned a tag, silently using the ref's own format for a package the configuration
  does not have, and `refs resolve toString --ref <ref>` crashed.

  All four now ask whether the record has its own entry under that name, as their siblings already
  did. This is not about forbidden names — `toString` and `valueOf` are perfectly legal package
  keys, and a package really registered under one still resolves, with its own tag format.

- **`refs migrate` no longer reports a config up to date without validating it.** When the schema
  version already matched, it re-serialised the file with a fresh `cli_version` and answered
  `noop` — rendered as "config up to date" — having checked nothing about the contents. Measured:
  a `clone_mode` of `42` was stamped and reported current, while every reader then refused the
  file. The document is now validated before both the write and the answer, and nothing is written
  when it fails, so the file the user still has is the one they started with.

  What is validated is the STAMPED document. A config whose `meta.cli_version` is missing fails
  validation as it stands and passes once stamped, and repairing exactly that is what the stamp is
  for — checking the input instead would have withdrawn a repair refs has always performed.

  `refs init` shares this path, so it now refuses a config in that state rather than reporting the
  home ready. That is the same claim being made honestly, but it is a behaviour change: `init`
  previously succeeded and left the problem for `doctor` to find.

### Changed

- **Small correctness corrections found while reviewing adjacent code.**
  - `refs edit --decline` reports a bad path as `→ at path` instead of naming its position inside
    the whole document. Both checks always held — `writeConfig` re-validates everything — but this
    is the earlier and better-located of the two, as its siblings already have.
  - A package name is checked against the same segment rule `zRefKey` and `zPackagePath` use,
    rather than a second, narrower copy. The local one admitted `:` and `%`, which core rejects and
    documents: on Windows a config-derived name like `C:foo` addressed an alternate data stream
    rather than a directory. No legitimate npm name is affected.
  - `--project` distinguishes "cannot be read" from "does not exist". It decided that by matching
    refs' own wording in a caught error's message, so an EACCES or an ELOOP was reported as an
    absence about a directory that is there.
  - `refs add npm:<pkg>` has a request deadline, and reports it as one. Without a deadline, a
    registry or an intercepting proxy that trickles a response held the command open indefinitely;
    and a deadline that expires mid-body makes the response unreadable, which would otherwise have
    been reported as the registry sending invalid JSON.
  - The atomic write creates its temporary file exclusively and refuses to follow a symlink at that
    path. The random name already made planting one impractical; this removes the argument.

### Added

- **`refs doctor` reports git configuration that git itself runs.** `core.hooksPath` is the
  boundary refs pins, and it governs hooks-_directory_ discovery — which is what stops a hook file
  inside a checkout from running. Other mechanisms do not route through it. Measured on git 2.54
  against a real clone with that path correctly set: a configured hook
  (`[hook "x"] event = post-checkout; command = ./script.sh`) ran the **checkout's** copy of that
  script during `refs add` and `refs sync`, and an attribute-selected filter
  (`[filter "y"] smudge = ./script.sh`) ran it during the checkout `sync` performs.
  `core.fsmonitor`'s command form is a third, run with the worktree as its working directory.

  Each needs a definition already in the invoking user's own git configuration — a tracked
  repository cannot create one, and its `.gitattributes` can only choose when an existing filter
  applies. So the new `git-exec-surfaces` check reports the condition rather than refs discarding
  the ambient configuration, which also carries the credential helpers and proxies a private clone
  needs.

  It reports **presence, not safety**: whether a command reaches a checkout's content depends on
  the command, and `/bin/sh ./script.sh` has an absolute program and runs the checkout's script
  anyway. `SECURITY.md` states the boundary, these exclusions, and what the check does not decide.

### Changed

- **The release workflow refuses a version that is not newer than the published one, and its
  publish job declares a GitHub Environment.** A `v*` tag push is the only trigger, and GitHub
  resolves a push-triggered workflow from the pushed ref — so every guard authorizing a release is
  content of the tagged tree, and a tag whose tree deletes one is never subjected to it. An
  Environment is the one gate that can live in repository settings instead, and npm's trusted
  publisher can bind it alongside the repository and the workflow filename, which is what makes
  deleting the key from a tag's tree fail rather than pass.

  Both halves have to be configured outside the repository, and `CONTRIBUTING.md` now says what
  they are, what a deployment tag rule does not achieve on its own, and how to check each
  separately — a failed publish proves nothing by itself.

  The version guard fails closed: a registry lookup that errors stops the release rather than
  reading as "nothing published yet", and anything that is not a plain `x.y.z` is refused rather
  than ordered.

## [0.17.0] - 2026-09-13

### Added

- **`refs doctor` and `refs sync` show what they are doing while they work.** Both used to print
  nothing until they were done: about 4 and 9 seconds on a home with 8 refs, long enough to look
  stuck. A terminal now gets a one-line spinner on stderr naming the running step. For `doctor`
  that is each check (`Checking SSH authentication`), for `sync` how many refs are done
  (`Syncing refs: 3/8 done`). The line is cleared before any
  output, so what the commands print, their `--json` envelopes and their exit codes are unchanged.

  Agents never see it. It is off under `--json` whatever the terminal is, and off when stderr is
  not a terminal, with `TERM=dumb`, in CI, and with the new `REFS_PROGRESS=0`. It adds no
  dependency. A spinner library would add 6 to 46 KB to the bundle, and the small ones install
  SIGINT handlers that call `process.exit`, cutting across how refs stops its git processes on
  Ctrl-C. The cursor stays visible, so an interrupted run cannot leave it hidden.

## [0.16.1] - 2026-09-13

### Changed

- **The skill answers "which packages are not registered?" with `refs doctor`.** Asked whether a
  tracked repository declares packages the configuration does not register, agents often never ran
  doctor. They read `packages_count` from `refs show`, counted directories, and inferred an answer,
  which turned into a confident wrong one when discovery could not finish. `SKILL.md` now routes
  the question to `refs doctor --json`. It also says that `packages_count`, `refs show --packages`
  and `refs list --packages` describe what is registered, not what the repository declares.
  `MAINTAIN.md` explains how to read the answer: the `config-drift` findings regardless of its
  status, the "could not check" case, and declined packages. The claim that an undecided package
  keeps `config-drift` on `warn` is gone. It stopped being true in 0.15.0.

## [0.16.0] - 2026-09-13

### Added

- **`refs resolve` reports the package's declared entry points, and what is actually at each
  target.** The agent's next step after a resolve was always the same: open `package.json` and work
  out which file to read. The manifest's own answer is frequently wrong in a source checkout,
  because a source checkout is not built — measured on repositories refs tracks, `zod` declares
  `types`/`import`/`require` targets that do not exist there, and `astro` declares `./dist/index.js`,
  which does not either. The only present target in zod's case sits behind a non-standard
  `@zod/source` condition, visible only because every condition is reported rather than the ones a
  resolver knows.

  `package.entry_points` is the declaration with an observation at each target (`file`,
  `directory`, `absent`, `not_checked`, `unverifiable`) — **not** a resolution. Which condition is
  right depends on who is importing, and refs is not that consumer; that is also why no resolver
  library is involved, since `resolve.exports` and `resolve-pkg-maps` both need the caller to supply
  the conditions. The structure is preserved because it carries meaning: conditions are ordered,
  `alternatives` is not a list of equals (Node takes the first string; an absent file does not fall
  through), and an explicit `null` rules a subpath out. Legacy `main`/`module`/`types`/`typings` are
  reported beside `exports`, each naming its field, which is not a claim about precedence.

  An absent target describes this checkout and says nothing about the package's health — SKILL.md
  says so in the same words, because an agent reporting "this dependency is broken" over an unbuilt
  `dist/` is the failure this field could most easily cause. Patterns are reported as declared and
  not probed: statting `./src/*.js` literally would report an absence about a filename nobody
  declared.

  Payload cost, measured on real checkouts: 267 bytes for `next`, 5.3 KB for `zod` (14 entries),
  8.7 KB for `astro` (63 entries).

## [0.15.0] - 2026-09-13

### Upgrading

**`refs doctor` no longer warns about packages a repository declares and your configuration has
never registered.** They are still reported, grouped by directory, beside a health line that is now
about your configured entries alone. A ref tracking 37 packages of a repository that declares 554
goes from a permanent `warn` to `ok`. If you were treating a `warn` on `config-drift` as "every
package has been decided about", that is the assertion that is gone — the check never had evidence
for it. `refs doctor --json` carries every candidate.

### Changed

- **`config-drift` warns about broken routes, not about every package nobody registered.** The
  check reported two different kinds of finding and derived one status from both: entries that are
  wrong (`missing`, `relocated`, `ambiguous`, `unverifiable`) and packages the checkout declares
  that the configuration does not have. Those are separate assertions. A refs configuration
  expresses "every registered route is valid"; the warning silently demanded "every declared
  package has received a registration decision", which nothing justifies — registering 37 packages
  of a repository that declares 554 is not 517 oversights, and the probe has no evidence either
  way.

  Only findings about configured entries decide the status now. Discovery candidates are still
  reported, in their own `discovery` key and grouped by the directory they sit under —
  structurally, never under a label like "fixtures" that refs would have to guess at. On a ref
  tracking 37 of astro's 554 packages the check goes from `warn` with 517 findings, ten printed
  and 507 hidden, to:

  ```
  [OK] config-drift: every configured package path resolves in 1 checkout(s);
    examples: 24 unregistered package(s) the configuration does not have;
    packages: 493 unregistered package(s) the configuration does not have
  ```

  An incomplete discovery pass keeps its own prominence and still downgrades `ok` — "could not
  look" never becomes "zero candidates". `refs doctor --json` carries every candidate, so a
  grouped count is never a summary of something unreachable. The per-package
  `refs edit --decline` stays: it is still the right answer for a candidate someone reviewed, and
  it stops being mandatory bookkeeping for a healthy result.

  What this costs, stated plainly: a package genuinely forgotten is easier to overlook, because it
  appears under discovery rather than in a warning. The root-package migration case (#88) is
  exactly such a finding and loses warning-level prominence.

## [0.14.1] - 2026-09-13

### Fixed

- **A symlink with no package behind it no longer makes the scan unreliable.** A symlinked
  directory can never be walked — `readdir` uses lstat semantics — so one that could have held a
  package was reported as an uninspected candidate, and a single one of those turns the
  unregistered-package pass off for the whole ref. `withastro/astro` carries two fixture links
  whose targets hold markdown and JSON and no manifest at any depth: its scan reported two
  obstacles and stood discovery down permanently, over directories where there was nothing to
  find.

  The question is now answered by LOOKING rather than by reasoning about the pattern: is there a
  `package.json` anywhere below the link's target? If there is not, no pattern selects a package
  there and the link hid nothing from anyone. If there is one — at any depth — it is reported
  exactly as before. The search spends the scan's own budget and reports the obstacle when it runs
  out, because an unfinished look is not a look.

  An earlier attempt tried to prove instead that the target's own path selects whatever the link
  path selects. It cannot be proven from the pattern's shape: a pattern selecting by position, an
  exclusion naming the target or one of its descendants, a pattern matching the alias but not the
  real path, and a link pointing at the base all break it in different ways. Each of those five
  keeps being reported.

## [0.14.0] - 2026-09-13

### Upgrading

**A repository declaring a workspace pattern like `packages/**` now reports every member behind
it.** Those patterns were refused outright, which also stood the unregistered-package pass down for
the whole ref — so a ref that reported nothing for months may suddenly name hundreds of packages.
They are not new; they were invisible. `refs doctor` prints the first ten and a count of the rest,
`refs doctor --json` carries all of them, and
`refs edit --package=<name> --decline --path=<path> <ref>` records the ones you do not want so they
stop coming back.

### Added

- **A workspace pattern that matches at more than one depth is expanded.** `packages/**/*` — the
  most common pnpm spelling — was reported as `unsupported_pattern`, which also made the whole scan
  unreliable and stood the unregistered-package pass down for that ref. A repository declaring it
  got no answer at all, permanently.

  Such a pattern is now walked from the deepest directory it names outright. Pruning is the
  MATCHER's decision: minimatch answers "could anything below this directory still match?", so a
  subtree no pattern can reach is never entered, a hidden directory is skipped where a wildcard
  would not select it and walked where a pattern names it, and a package boundary does not stop
  the walk — nested packages are ordinary, and both resolvers glob manifest paths rather than
  stopping at one. Selection matches the manifest path for the same reason: `packages/core/**`
  selects `packages/core` itself, because `**` matches zero segments before the manifest.
  `node_modules` and `.git` are never walked under any pattern — a recursive pattern matches an
  installed dependency's path as a string, and reporting those would be reporting a repository's
  dependencies as its own packages.

  The whole scan runs under one budget shared by every pattern — 32 levels deep, 20 000
  directories, 200 000 entries — because patterns overlap, and a per-pattern budget would charge
  the same tree once per declaration. Reaching a limit is not itself a failure; having to leave a
  subtree that could still match unwalked is, and that is the only condition `scan_budget_exhausted`
  is reported under. A directory the pattern names but the repository does not have stays silent,
  which is ordinary: astro declares `smoke/**/*` and a fresh clone has no `smoke/`.

  Measured against the resolvers themselves, on fresh clones: `withastro/astro` now detects 554
  packages where pnpm's own workspace listing reports 554 and refs previously reported 37;
  `vercel/next.js` detects 38 where pnpm reports 38; `payloadcms/payload` 53 where pnpm reports 53.
  Pattern semantics were checked against `@npmcli/map-workspaces` over six pattern shapes.

- **A ref with hundreds of findings no longer prints all of them.** The same repositories that
  motivated the expansion can legitimately have hundreds of workspace members, so a ref tracking
  three of them would print 551 repair commands into one `doctor` line. Ten are printed, followed
  by a count of what was held back — act on those and run the check again for the next batch.
  `refs doctor --json` carries every finding on the check itself, uncapped: a finding no command
  can repair is never cleared by acting on the ones printed before it, so a capped list would put
  it permanently out of reach.

- **A drift finding you have decided against can be recorded, so it stops coming back.**
  `refs doctor` reports every workspace member a checkout declares that the configuration does not
  have. There was no way to say "I looked, and no": the finding returned on every run forever, so
  `config-drift` sat on `warn` permanently and the next real finding arrived in a line already
  being ignored. On a home tracking four monorepos, six of seven findings were decisions that had
  already been made — a repository root, and four packages published nowhere.

  `refs edit --package=<name> --decline --path=<path> <ref>` records the decision on the ref, as
  the name AND the path. Neither identifies it alone: a name-only record would also silence a
  different package that later takes the name, and a path-only one would silence whatever moves in.
  The `unregistered` finding now prints this command beside the registration command, so both
  answers are available where the question is asked.

  What a decline does not do: it never touches a finding about a configured entry (`missing`,
  `relocated`, `ambiguous`, `unverifiable`), never suppresses `discovery_incomplete`, and never
  hides the other claimants of an ambiguous name. The package is reported again if it moves.
  `--undecline` withdraws the decision; registering the package clears it in the same write.
  `refs doctor` says how many decisions a run left unreported, so a quiet check is not a silent
  one.

## [0.13.1] - 2026-09-12

### Upgrading

**A repository declaring a workspace pattern like `crates/*/js` will suddenly report packages refs
could not see before.** The pattern was classified as unsupported, which also made the whole scan
unreliable and stood the unregistered-package pass down for that ref. `refs doctor` may therefore
name members on a ref that reported nothing for months. They are not new; they were invisible.
Register the ones worth routing to, and leave the rest.

### Added

- **Every drift finding that has a repair now prints it as a command.** `unregistered` has printed
  a runnable `refs edit --create` since the probe shipped; `missing` and `relocated` described the
  repair in prose and left the reader to construct it. The asymmetry was not deliberate — one of
  the two repairs did not exist as a command at all. `refs doctor` now ends those findings with
  `refs edit --package='<name>' --remove '<ref>'` and
  `refs edit --package='<name>' '<ref>' 'path' '<new>'`, quoted for a shell like every other
  command refs prints. A new path the configuration could not hold is still reported, without a command
  that would only fail validation.

  Every printed `refs edit` now attaches its option values with `=` and, where a positional would
  otherwise begin with `-`, ends the options with `--`. Quoting gets a value past the shell; refs'
  own parser reads it next, and `refs edit '<ref>' path '-new/pkg'` — a path `zPackagePath` accepts
  — arrived correctly quoted and exited `2` with `unknown option '-new/pkg'`. The terminator is
  printed only where it is needed, so appending `--json` to an ordinary printed line still works.

- **`refs edit <ref> --package <name> --remove` unregisters a package.** The counterpart to
  `--create`, and the repair the `missing` finding needed: a package that left a repository's
  workspaces leaves an entry behind that `refs resolve` keeps answering with, pointing at a path no
  checkout has. The only instruction refs could give was to hand-edit `config.toml`. Removal
  touches configuration alone and never consults a checkout — it has to work while the checkout is
  stale, absent, or still carrying the directory. Removing the last entry drops the `packages`
  table rather than leaving an empty one, which `add` and the drift probe read differently.

### Fixed

- **A workspace pattern whose wildcard is not in its last segment is expanded.** `crates/*/js` —
  the spelling a Rust/JS monorepo uses — was reported as `unsupported_pattern` and every package
  beneath it went undetected. That pattern costs one `readdir` and a literal probe per child, the
  same shape `packages/*` has, so the budget that refused it was measuring the wrong thing. Two
  wildcards still mean two levels and `packages/*/nested/*` is still refused. Measured on a
  repository declaring `crates/*/js` and `turbopack/crates/*/js`: 41 packages detected instead of
  37, with no diagnostics; three other monorepos detect exactly what they did before.

- **`tag_format` is detected from every tag, not from the top twenty of a refname sort.** Detection
  counted formats among the first 20 tags of `git tag --sort=-version:refname`. That sort is
  version-aware over the whole refname, so in a monorepo that tags per package it groups by prefix:
  those twenty are one package's tags, not a sample of the repository's. Measured against two real
  repositories, `refs add` proposed `create-astro@{version}` for a repository with 839
  `astro@{version}` tags, and `keystatic@{version}` — a package whose last tag is `0.0.36` and whose
  directory no longer exists — for one where `@keystatic/core@{version}` is the live package with 183 of
  them. Both now resolve correctly, and the two repositories whose detection was already right are
  unchanged.

  A tag list that could not be read whole now yields no candidate at all rather than one derived
  from whatever survived. `git tag` output is capped at the subprocess stream limit, and the note
  saying so was written to stderr and never read — which did not matter while only twenty lines
  were needed, and does once the count is a claim about all of them.

  What this establishes is historical plurality, not which package is primary or still alive: a
  retired package with a thousand tags still outvotes its replacement's hundred. The two-phase flow
  shows the candidate for exactly that reason.

## [0.13.0] - 2026-09-12

### Upgrading

**`refs add <url> --description "…"` now refuses a source with workspace members.** It holds one
description, about the repository, and none for a package — and a package's description is no
longer read out of its manifest, so there is nothing for it to fall back on. Such a source exits
`3`, listing every package the proposal will need a description for and printing the two-phase
commands to run instead, with the source quoted into them. The shortcut still finalizes a
repository with no detected packages, and one whose only detected package is the root at `.`.

If a script calls the one-shot against a monorepo, it will start failing. The two-phase flow is the
replacement and always was the documented agent path.

**Package descriptions already in `config.toml` are left exactly as they are.** A description
imported from a manifest before this release stays; nothing distinguishes it from one someone
wrote, so nothing rewrites it. To review them: `refs show <ref> --packages --json`, and
`refs edit <ref> --package <name> description "…"` to replace one.

**A ref key containing an unpaired surrogate is now rejected.** No configuration written by refs
can contain one — TOML has no escape for it — so this only affects a hand-built key.

### Fixed

- **`refs add` says when it could not fully inspect a repository's declared workspaces.** A
  repository declaring `packages/**` — an ordinary spelling the pattern classifier cannot expand —
  produced a proposal missing every member, with no indication why. That is not self-explanatory:
  a thin `packages` record is also what an ordinary repository produces, and a detected root makes
  even a memberless result look complete. The configuration was then built without those packages,
  and the drift probe returns immediately for a ref that configures none, so nothing downstream
  could recover it either. Both `--dry-run` and the `--description` one-shot now carry a warning
  naming what stopped the scan — an unexpandable pattern, an unreadable manifest, a candidate that
  could not be inspected — alongside any clone warning rather than instead of it.

- **A drift probe that could not finish looking says so, instead of reporting `ok`.** The pass that
  finds packages a checkout declares and the configuration does not have stands down whenever
  workspace detection may have missed something — an unreadable manifest, a pattern the classifier
  cannot expand. That conservatism is right: a second declaration of the same name could be behind
  the obstacle, and naming one path from a partial view would prescribe something registration
  might not do. What was wrong is that it then said nothing at all, so `refs doctor` answered
  `config-drift: ok — every configured package path resolves` while an unregistered package sat in
  the checkout. One malformed `package.json` anywhere in a monorepo was enough, permanently.

  Both discovery passes now report the obstacle. `structure` gains `discovery_incomplete`, naming
  what stopped them (`packages/c: manifest_unreadable`), and its `status` is `unknown` rather than
  `ok`. The findings about configured entries are unaffected — that half never needed the scan to
  begin.

- **A ref whose key carries `@`, a space or any non-ASCII character can be locked, and therefore
  synced.** `zRefKey` admits every character but `/`, `\`, `%` and `:`; the lock alphabet is far
  narrower, and the derived lock name was passed through unchanged. Such a ref could be added and
  read but never locked — so `refs sync`, `refs remove`, `refs resolve`'s package verification and
  `refs doctor`'s drift check all failed for it, with a message naming the lock name rather than
  the ref. A name the lock alphabet will not accept now falls back to the same bounded digest form
  a too-long name already used. Keys the alphabet does admit keep their readable name unchanged.
  Reachable through a self-hosted url or a hand-edited `config.toml`; no forge allows these
  characters in a repository path.
- **A ref key carrying an unpaired surrogate is rejected.** Such a character is a valid JavaScript
  string and has no UTF-8 encoding, so everything that writes the key out — the checkout directory,
  the digest a lock name can fall back to — silently substituted U+FFFD for it. Keys ending
  U+D800, U+D801 and U+FFFD therefore shared one directory and one lock name, and two unrelated
  refs would have serialized against each other. No real config could carry one: TOML has no
  escape for an unpaired surrogate.
- **A failed sync no longer persists an unbounded amount of remote output into `state.json`.**
  `last_error` holds the failure's message, most often git's own output — which quotes what git was
  working on, ref names among them, chosen by the tracked repository. No persistence-specific limit
  applied: an upstream with 120 conflicting tags produced a 47,816-character error, all of it
  written into a file refs reads back on every command. A newly recorded message now keeps 1500
  characters from the start and 500 from the end, with an exact count of what was dropped in
  between — so both the command that failed and git's own closing hint survive. The result of the
  run that produced the failure still carries the message as it arrived.

### Changed

- **Dependencies refreshed.** `zod` 4.5.2 → 4.6.2 — the only production dependency, and bundled
  into the published CLI. The development toolchain moved too: `vitest` 4 → 5, `tsdown` 0.22 →
  0.23 (rolldown 1.2.8), `oxlint`, `oxfmt` and `vite`. No behaviour depends on any of it.
- **A package's description is never read out of a manifest.** Workspace detection carried each
  package's `description` from its `package.json`, and `refs add <source> --description "…"`
  persisted it into `config.toml` — text written by whoever owns the upstream repository, crossing
  into a file refs reads back as its own configuration and replays on every `refs list` and
  `refs show`. Detection now carries a package's name and path and nothing else, which is what
  `refs sync`'s `unregistered` finding has done since 0.12.0. Every description in a config entry
  is written by someone who read the source.

  The one-shot `refs add <source> --description "…"` therefore no longer registers workspace
  members: it has one description, about the repository, and none for a package. It still
  finalizes a source with no detected packages, or one whose only detected package is the
  repository root at `.` — and there the text now wins over whatever the root manifest said about
  itself. For anything else it exits `3`, naming every package and printing the two-phase commands
  to run instead, with the source it was given quoted into them, and listing every package the
  proposal will need a description for — the repository root included, which is not the set the
  refusal is about but is the set `refs add --proposal` requires.

  A refusal registers no ref. The checkout it cloned stays, and is now recorded as a pending add —
  so for the next 24 hours `doctor` reports it as one instead of offering to delete a checkout the
  printed recovery is about to reuse, and the clone mode actually used survives into the finalize.
  That mode cannot be recovered from the checkout afterwards: git records
  `remote.origin.promisor` and `partialclonefilter` from the requested filter, whether or not the
  server honoured it.

  Existing entries are untouched. A description imported from a manifest before this release stays
  exactly as it is — nothing distinguishes it from one written by hand, so nothing rewrites it. To
  review them: `refs show <ref> --packages --json`, and `refs edit <ref> --package <name>
  description "…"` to replace one.

### Security

- `last_error` is documented as what it is — a failure message, usually git's own output, quoting
  ref names the tracked repository chose — and `skills/refs/COMMANDS.md` now tells agents to read
  it as untrusted evidence rather than as something refs vouches for.
- `SECURITY.md` claimed refs "never reads checkout content as configuration", which was not true of
  manifest descriptions and is still not true of package names, paths, the default branch, or a
  `tag_format` derived from real tags. The claim is now stated as what the code enforces: refs never
  imports a description out of a manifest. The values that do still cross are named, along with the
  fact that being structural does not make them safe to read — a package name is whatever the
  manifest declares.

## [0.12.0] - 2026-09-08

### Upgrading

Run `refs sync` after updating. Two things are worth expecting on that first run.

**Packages may be reported as `missing` that are still on disk.** Negated workspace patterns are
applied now, so a package a repository excludes (`!examples/vue/2*`) is no longer a workspace
member — and an entry registered for one before this release no longer verifies. Nothing is removed
automatically; the finding names the entry and leaves the decision alone.

**Packages that arrived upstream since the last sync are reported.** Only those: a package the
configuration never had and that did not arrive in the fetched range stays unmentioned, however
long it has been there.

### Added

- **`refs sync` now reports a package that arrived upstream, and `refs edit --create` registers
  it.** The drift probe checked the packages the configuration already had, so a package added
  upstream after `refs add` stayed invisible — and there was no command to register one either:
  `refs add` refuses an already-tracked ref, and every `refs edit` mode needs an entry to edit. The
  only instruction anyone could give was "hand-edit `config.toml`".

  `refs sync` answers "did upstream gain a package?" from the range it just fetched, not by
  comparing a scan against the configuration. That distinction is the whole design: a scan cannot
  tell a package that just arrived from one the ref's owner deliberately never tracked, because
  there is no inventory of what was there before — the fetch range is that inventory. A ref whose
  owner tracks 3 packages out of 140 hears about the other 137 exactly never. `refs doctor` lists
  every unregistered member instead, because it was asked to.

  The question it asks of that range is about package NAMES, not manifest paths. A package
  renamed in place modifies its manifest rather than adding one, and a package merely moved to
  another directory adds one without being new — so a path-based reading is wrong in both
  directions. Only the manifests the range actually changed have to be read out of history: an
  untouched manifest is byte-identical at both ends, so the name it carries now is the name it
  carried before.

  The repair is a command now rather than a config fragment, with the ref key filled in so it
  runs as printed:

  ```
  refs edit 'github.com/acme/alpha' --package '@acme/new' --create --path 'packages/new' \
    --description "<what it is>"
  ```

  It is a distinct mode, not an upsert — an ordinary field edit naming an unregistered package
  still fails with `not_found`, so a typo in `--package` can never become a new entry. The
  finding carries `name` and `path`, both verified against the checkout and both shell-quoted
  (being verified makes a value true, not shell-safe: `zPackagePath` permits `$()` and a manifest
  `name` is checked only for being non-empty), and deliberately no description: a manifest description is untrusted third-party content, and copying it moves it
  into a file refs later reads as its own configuration. The skill instructs agents to propose the
  registration and wait for the user to agree, rather than run it on their own initiative.

### Fixed

- **Workspace patterns are matched by `minimatch`, the matcher npm itself uses.** Hand-written
  matching disagreed with the real resolvers in five distinct ways, each found only after the last
  was fixed: extglob (`@(a|b)`) read as a literal directory name, trailing slashes treated
  symmetrically where `minimatch` is asymmetric, repeated separators silently matching nothing, and
  two more. Delegating removes that class of defect rather than the current instance of it.

  Measured before choosing: `picomatch` disagrees with `minimatch` on ten of 154 comparisons over
  the shapes this scanner supports, exactly on trailing slashes and repeated separators — so it is
  not a drop-in. pnpm matches through `picomatch` but normalizes first, and was measured to agree
  with `minimatch` on every one of those shapes, so one matcher covers both ecosystems.

  Walking stays here: containment guards, the diagnostics that say why a scan came up short, and
  the deliberate one-level depth policy are unchanged. `minimatch` answers only whether a path
  matches a pattern. Nothing new is installed by `refs` users — the CLI publishes a bundle with no
  dependencies — and that bundle grows by 24 KB.

  One behaviour improves as a consequence: a negation in a shape this scanner cannot WALK
  (`!packages/{a,b}`) is now applied, because applying an exclusion needs matching and never
  walking. It used to be reported as unsupported and silently ignored.

- **Negated workspace patterns are applied instead of ignored.** `!packages/fixtures` was dropped
  as an unsupported shape (a v1 simplification), so `refs add` registered packages the repository
  had explicitly excluded, and every finding about a repository declaring one was silenced —
  TanStack Query declares two, and all hundred of its packages came back `unverifiable`. Negations
  are now expanded exactly like inclusive patterns and subtracted from the result, which makes the
  scan an accurate statement of membership rather than an approximation of one.

  A wildcard inside the last segment (`examples/vue/2*`) is supported too, since that is the shape
  real repositories exclude by, and a negation nobody can expand costs every finding about the
  repository rather than just the paths it names. Glob syntax that is still unimplemented —
  `{a,b}`, `?`, `[…]` — now reports `unsupported_pattern` rather than reading as a literal
  directory name and silently matching nothing.

- **A monorepo can now be resolved by the name in its own root manifest.** Workspace detection
  expands the globs a repository declares, and a workspace root is not one of its own targets — so a
  root that names itself was registered nowhere, and `refs resolve @acme/toolkit` came back empty
  for a repository that was tracked all along. `refs add` now registers a named root at `path: "."`
  alongside the workspace members.

  Both pnpm and Yarn address a workspace root by that name (`pnpm --filter <root-name>`,
  `yarn workspace <root-name>`); npm and Turborepo use a positional handle instead. Of eighteen
  well-known monorepos surveyed, eight carry a name someone would plausibly use for the repository
  and ten carry a throwaway like `root` or `monorepo-root` — which is what settles it: registering
  the name costs nothing where it is a throwaway, since nobody resolves `"root"`, and answers the
  question where it is not.

  Two things this deliberately does not do. A repository that declares no workspaces is untouched:
  `refs add`'s npm fallback owns that shape, and probing the root there would displace a locator it
  did not choose — as it also would where a workspace declaration selects nothing, so the package
  named in an `npm:<pkg>` source survives there too. And where a workspace member already claims the
  root's name — `@remix-run/react-router` is a real example, in a repository that also publishes
  `react-router` — the member wins and the root is simply not registered, which costs that
  repository nothing it had before. That rule lives in detection itself rather than in `refs add`,
  so relocation agrees with registration: a member that moves is still found uniquely, instead of
  becoming ambiguous against a same-named root and leaving `resolve` with no path for a package
  that is plainly there. And a root is never reported as a package's new location: its name is an
  alias for the repository, so a member that upstream deletes is reported as gone rather than as
  having moved to the repository root — which would have sent a caller to the wrong directory and
  described a move that never happened.

  Refs tracked before this change keep the package map they were given, and no command adds one
  entry to an existing ref — `refs add` refuses a tracked ref, `refs edit --package` needs an entry
  to edit. So `refs sync` and `refs doctor`'s `config-drift` check now report a root the
  configuration does not register, with the entry to add — including the path registration would
  actually use, which is the member's rather than the root's where a workspace member declares the
  same name. That costs one manifest read per ref, and a workspace scan only where there is
  something to report; it is asked only of refs that already register packages, since a plain
  reference repository registers none on purpose and is left alone.

  The root package takes the ref's own description when its manifest carries none, which is the
  ordinary case for a private workspace root. That is not the per-package fallback `refs add`
  otherwise refuses: the root is not a package beside the repository, it is that repository.

- **A failed lookup no longer reads as an absent repository.** `refs resolve` exits `4` when a query
  matches nothing, and the message ended "run refs list, or add it: `refs add <url>`". That second
  half is a guess: a query can miss every route while the repository is tracked perfectly well under
  another identifier — a monorepo root whose own package name was never registered, for instance.
  An agent read the suggestion as confirmation and told someone a repository they had tracked was
  not tracked, then stopped.

  The message now states what was searched and points at evidence rather than prescribing a fix, and
  `--json` carries a `reason` on `resolve`'s routing misses: `unmatched_query` (nothing matched, by
  any route), `package_not_registered` (the ref is tracked and registers no such package), or
  `ref_not_registered` (a canonical git url named an absent ref — the one case where adding it is
  the right answer, since only a canonical url establishes which ref was meant). There is deliberately no reason meaning "this repository does not exist", because nothing
  refs can observe establishes that; and `reason` is absent on every other `not_found`, where its
  absence means no narrowing is available rather than being a fourth value.

  The skill's instruction changed with it. It used to say exit `4` means the ref is not tracked; it
  now says exit `4` means the query matched no route, and requires a second lookup before any
  conclusion. `refs resolve --ref <ref>`'s own miss also stopped suggesting a bare `refs show`,
  which reports a package count and no names — it now suggests `--packages`, which actually shows
  the map the reader was sent to inspect.

- **A stale-lock reclaim could delete a lock another process was using.** refs reclaims a lock left
  behind by a crashed process. The check that decided a lock was abandoned and the removal that
  acted on it were two separate steps, and in the gap between them the lock could legitimately
  become somebody else's: the original holder releases, a waiting process takes the same path, and
  the reclaim then deletes a lock that is actively in use. Both processes go on to `reset --hard`
  the same checkout.

  Three changes close it for processes running this version:

  - **Only a process the operating system reports as gone is reclaimed from automatically.** A lock
    whose lease has run out but whose process still answers is now reported rather than taken — a
    live process can release at any instant, and that release is what opened the gap. Same for a
    lock whose metadata never finished being written, or carries no usable identity.
  - **The acquisition is re-identified after the death check.** Proving the recorded process gone is
    not enough on its own: the metadata is read first and the process probed after, so the path can
    change hands in between and the probe then answers about the departed owner. Re-reading the
    identity immediately before the removal is what ties the two together.
  - **The marker that stops two reclaims colliding no longer expires.** It used to be taken over
    after two seconds, so it only excluded a reclaim fast enough to finish inside that window; a
    suspended one lost its marker mid-work and a second reclaim started on the same lock. Age is
    not evidence of abandonment.

  The protocol's own markers also moved into `locks/.claims/` and `locks/.tombstones/`, which no
  lock name can reach — lock names must start with a letter or digit. That removes a collision
  where a repository literally named `foo.steal-claim` produced the marker path of the lock for
  `foo`, and with it the name-shape guessing `refs doctor` needed to tell the two apart.

  **What this costs.** Three situations no longer recover on their own and need one explicit
  command, which `refs doctor` prints along with the condition for running it safely — stop every
  refs process on that home first, suspended ones included: a crash after the operating system has
  reused the process id, a crash before the lock finished writing its metadata, and a crash while a
  reclaim was starting.

  The messages changed to match. `refs doctor`'s `locks` check separates a lock refs will reclaim
  by itself from one it will not, and the failure message when a lock cannot be acquired no longer
  says "already reclaimable — retry" for a lock nothing will ever reclaim. It also stopped
  describing the window as the thing that frees a lock: waiting does not, and only a recorded
  process the operating system reports as gone does.

  **What it does not fix.** A refs process running an _older_ version follows none of this and
  reclaims on its own terms. And no lock protocol can help when refs is hard-killed while its `git`
  child survives: the successor's lock is honest about the lock, not about the directory.

- **Two unrelated refs could share one lock.** The per-ref lock name replaced `/` with `_`, and `_`
  is legal inside a ref key — so `github.com/acme_tools/widget` and `github.com/acme/tools_widget`
  both derived `ref.github.com_acme_tools_widget`. The two then serialized against each other:
  `sync` fans out four refs at a time and the loser failed on a lock conflict after the timeout,
  `resolve`'s verification could block on a sync of a ref it has nothing to do with, and `doctor`'s
  `config-drift` check reported the wrong ref as busy.

  The name is now injective. A key containing no `_` encodes exactly as before, so it keeps the
  lock name refs has always written for it; a key containing one moves into an escaped form under
  `ref._`, where `_` becomes `_u` and `/` becomes `_s`. The two forms cannot collide, because a ref
  key always starts with `[a-z0-9]` and so a plain name never begins `ref._`.

  A lock name is one directory entry, so a key long enough to overflow one now falls back to a
  digest under `ref.__` rather than failing `mkdir` with `ENAMETOOLONG`. The budget reserves room
  for the sibling entries the steal protocol derives from a lock name — a name that could be
  created but not renamed to its tombstone would strand an abandoned lock that nothing could then
  reclaim, leaving the ref blocked until someone deleted the directory by hand. Both were already
  true before this change, for keys past roughly 200 characters; reaching it needs a self-hosted
  url, since no forge allows a path that long.

  **One caveat if you run refs concurrently across an upgrade.** The lock name changes for a ref
  whose key contains `_`, and for one long enough to reach the digest form — roughly 200
  characters, either way. For such a ref, a process from any earlier release (the old scheme dates
  to 0.1.1) derives a different name from a new one, so for the length of that overlap the two
  would not exclude each other. The window is a mid-upgrade concurrent run on the same refs home;
  if that is a situation you can be in, let running operations finish before upgrading. Every other
  ref keeps its name and is unaffected.

## [0.11.0] - 2026-08-31

### Changed

- **The skill's version-question flow moved into its own file.** Every question about a
  dependency's source loads `SKILL.md` and `INVESTIGATE.md` in full, and 30 % of
  `INVESTIGATE.md` was a block on resolving versions to tags and diffing between them — read
  on every plain source question, used on almost none of them. It is now `VERSIONS.md`, with a
  route of its own in `SKILL.md` §5 and a one-line pointer at the end of `INVESTIGATE.md`, so
  a mis-route costs one extra read rather than a wrong answer.

  Alongside it, a compression pass over what remains: the worker output contract was stated
  twice and is now stated once, the five clickable-link rules became one normalization, and a
  handful of sentences that repeated something said a few lines earlier are gone. Nothing
  behavioural was removed — the capability gate, the trust boundary, the five hard rules and
  the worker prompt's own safety rules are untouched, and the measured partial-clone cost model
  (which git commands fetch blobs, and that `git blame` fetches one per visited revision) is
  refs' own measurement rather than something the term "partial clone" implies, so it stays
  verbatim.

  A plain source question now loads 20 % less. A version question loads about what it did
  before, plus one extra file read.

### Added

- **`refs sync` and `refs doctor` now report configuration that has fallen behind its upstream.**
  A configured package path is only a locator, and upstream can delete or move what sits at it.
  Until now only `refs resolve` noticed, for the one package an agent happened to route to, and it
  persisted nothing — so a package deleted upstream could sit wrong in the configuration
  indefinitely while every other package in the same checkout went uninspected.

  Each successful `refs sync` result now carries a nested `structure: {status, packages}`, probed
  inside the lock the sync already holds, right after the checkout was updated. Nothing is stored:
  the answer is reported and thrown away, so there is no drift state that can itself go stale. A
  removal and a relocation are reported as different findings, because they need opposite repairs —
  telling an agent to "fix the path" of a package upstream deleted sends it looking for something
  that is not there. Human output gains indented lines under the affected ref and stays silent when
  everything resolves; the summary counts and exit code are untouched, since a drifted ref synced
  perfectly well.

  Only refs that actually sync are probed, which keeps `--stale-only` a genuine no-op — and is why
  `refs doctor` gains a `config-drift` check as the deliberate "check everything now" counterpart.
  It takes each ref's lock with a short timeout and reports the ref as busy rather than waiting,
  writes nothing, and reports `warn` rather than `fail`: the configuration has fallen behind,
  nothing is broken. `refs list` deliberately stays blind — without stored state it would
  turn a cheap inventory command into a locking filesystem sweep.

- **`refs resolve` answers in one call what used to take three.** The skill's investigation flow
  began `resolve` → `sync` → `resolve` **again**, and the third call was not ceremony: package
  verification had described the checkout as it was _before_ the sync, so reusing that answer meant
  reporting a path that no longer necessarily held what it claimed. `--sync-if-stale` fetches (or
  clones) only when the ref is stale or its checkout absent, and everything it reports describes the
  checkout afterwards. The rule has left the skill and become code.

  It refuses, rather than syncing, when the checkout is `unmanaged` or `unverifiable`. `sync`
  hard-resets and cleans; running it against a directory whose identity was never established is
  how a stray clone loses its history. A failing sync fails the command rather than returning a
  success envelope containing a stale path.

- **`refs resolve --project <dir>` reports the version a project has installed.** The skill used to
  tell the agent to read the project's lockfile by hand, and nothing in refs touched one — so the
  deterministic half of every "what changed between my version and a newer one" question was done
  by the least deterministic component available, against pnpm's peer-qualified keys, aliases,
  overrides and three vendor-specific formats.

  The answer is read from `node_modules`, walking up in Node's own lookup order, and stops at the
  first installation slot that exists rather than the first readable manifest — falling through to
  an ancestor would report a shadowed install Node would not have loaded. There is deliberately no
  lockfile fallback: a lockfile says what _should_ be installed, `node_modules` says what _is_, and
  the second is the question. `installed.status` is `found`, `not_materialized`,
  `unsupported_layout` (Yarn PnP, detected but never loaded — `.pnp.cjs` is project code) or
  `unverifiable`.

- **`refs resolve --ref <ref>`** scopes a query to one ref's packages. A package name registered by
  several refs used to be answered with "use the full ref key" — advice the command could not
  honour, because a full-key query routes by _ref_ and comes back with `package: null`. The error
  now names a remedy that exists.

- `refs doctor` gained a `locks` check. A held lock used to be invisible: acquisition failed with a
  message that named no owner, and `doctor` had no lock check at all — so the one command meant to
  answer "is something stuck?" could not see the thing that was stuck. The check lists every entry
  in the locks directory with its recorded owner, how long it has been held, and against which
  window.

  A held lock is **not** a warning by itself: that is what a concurrent `refs sync` looks like, so
  it reports `ok` with the holder listed. `warn` is reserved for something that will not resolve on
  its own — a recorded process that is gone, a lock past its window and still there, metadata that
  cannot be read, or something that is not a lock at all occupying a lock name. Like every other
  `doctor` warning, it does not change the exit code.

### Changed

- **`refs resolve` establishes that the path it hands back is really this ref's checkout.** It used
  to report presence from a `.git` entry alone, while `add` and `sync` both ran a stronger guard
  before mutating — so the one command whose result is read as "the source is here" was the one
  that did not check what was there. A manual clone at the derived path, a half-finished `remove`,
  a restored backup or a symlinked second home all produced a confident answer about the wrong
  repository, with no error and no warning.

  Every reply now carries `checkout: {status, reason?}` — `managed`, `missing`, `unmanaged` or
  `unverifiable` — read straight out of `.git/config` without spawning git, so the hot path stays
  subprocess-free. The origin URL is never echoed back in `reason`; it can carry credentials.

  `managed` requires the `core.hooksPath` marker to be **this home's** hooks directory, not merely
  present — the comparison `add` already makes — so a manual clone that sets it for its own purposes
  does not pass. A config git itself would reject (an unterminated quote, an undefined escape, a
  line that is neither a section nor an assignment) is `unverifiable` rather than partially read: a
  file git would not accept is not evidence of identity.

  **Package verification is gated on it.** A manifest read inside an unrelated checkout can answer
  `verified` for a package that has nothing to do with the query, so anything other than `managed`
  or `missing` now yields `package.status: "unverifiable"` instead of a confident location.

  `missing` is unchanged and still means `checkout.status === "missing"`. Callers should branch on
  `checkout.status`, which answers the question `missing` was often assumed to.

- **The "lock is held" error now says who holds it and for how long.** It used to read `lock <name>
  is held — another refs process is running`, which left no way to tell a running `sync` from
  something that crashed 90 seconds ago. It now names the recorded pid, whether that pid is still
  present, how long the lock has been held, and when it becomes reclaimable.

  It deliberately says "recorded pid … is present (identity not verified)" rather than "held by pid
  …": only `ESRCH` establishes that a process is gone, so a pid that answers may equally be an
  unrelated process that reused the number. And it says "reclaimable", never "released
  automatically" — nothing removes a lock in the background; the phrase means the next acquisition
  attempt is entitled to take it.

- **An operation that ran without the lock it asked for now fails instead of reporting success.**
  A lock can still be lost while its holder works — a stolen lock is detected by the next renewal,
  or by release finding a foreign token. Previously the callback's result was returned as if
  nothing had happened. It is now reported as a `conflict` (exit code 5), because the work ran
  without the mutual exclusion it requested and its result is not trustworthy. An operation that
  failed on its own keeps precedence: its own error is what the caller sees.

### Fixed

- The `rm -rf` commands `refs doctor` and `refs add` suggest are now quoted. Ref keys derive from
  user-supplied urls and permit spaces, `$()`, backticks, semicolons and quotes, and the refs home
  itself routinely sits under a path containing a space — so pasting an unquoted suggestion could
  delete several wrong paths and leave the intended one, or execute a command substitution embedded
  in a repository name. The form is now `rm -rf -- '<path>'`; `--` additionally stops a path
  beginning with `-` from parsing as options.

- A pid in a lock's metadata is now required to be a positive integer within the range
  `process.kill` accepts. `0` and negative values are
  process-_group_ selectors for `process.kill`, so metadata carrying either made the liveness probe
  answer for a whole group — reporting a long-gone owner as present, and keeping its lock
  unreclaimable for the rest of its window. A value past that range is worse still: Node rejects it
  with a `TypeError` rather than an errno, which the probe read as "not gone, therefore present".
  Such metadata is now reported as malformed instead of acted on.

- A lock is no longer taken away from a holder that is still working, however long the work takes.
  Locks were judged by a fixed ten-minute age: past it, a waiter treated the lock as abandoned and
  stole it even when its owner was demonstrably alive and mid-operation. Since the per-ref lock is held across a whole clone or
  fetch, any repository large enough to take ten minutes could end up with two processes running
  `checkout -B` / `reset --hard` / `clean -fd` against the same directory.

  A holder now renews a lease while it works, so a lock is abandoned when its process is definitely
  gone **or** its lease has expired — never merely because the work took a long time. "The pid still
  exists" does not override an expired lease, which is what keeps a recycled pid from stranding a
  lock forever.

  The same constant was also too long at the other end: a crashed `sync` or `add` left its lock
  behind and blocked the ref for the full ten minutes. An abandoned lock is now reclaimable after
  two minutes rather than ten.

  Two limits are worth knowing. A holder whose event loop is stopped for longer than the lease — a
  suspended process, a sleeping machine — cannot renew, and is stealable after two minutes where it
  used to take ten; in practice a sleeping machine suspends every refs process on it, and the
  pending renewal fires on resume. And a lock written by an older CLI carries no lease and is still
  judged by the ten-minute rule it was written under, so upgrading never dispossesses a running
  older process. The reverse does not hold:
  an older CLI reads no lease, so it can still take a lock from a live current holder once ten
  minutes pass. Holds longer than that during a rolling upgrade are not protected.

## [0.10.0] - 2026-08-13

### Added

- `refs resolve` now verifies that the package it routes to is actually where the config says
  it is. A configured `path` is only a locator; the package name is its identity, and upstream
  repos restructure on their own schedule. Previously a package that had moved — or a different
  package that had taken over its directory — was handed back regardless, so an agent read the
  wrong source and answered confidently. That failure produced no error and no warning.

  `package.status` now reports what was established: `verified`, `relocated` (found at exactly
  one new path, which is returned in place of the stale one), `unmaterialized` (no checkout yet),
  `unverifiable` (verification could not complete — `reason` says why), `ambiguous` (the name
  exists at several paths, listed in `candidates`), or `missing`. All six exit `0`; see
  `docs/commands.md` for the full contract.

  `relocated` corrects the answer for that call only and never writes to `config.toml`. Persist
  it with `refs edit <ref> --package <name> path <new-path>`.

### Changed

- **`resolve`'s `package.local_path` can now be `null`.** It is `null` for `missing` and
  `ambiguous`, where no safe location is known. A caller that treated a zero exit as "here is a
  usable path" must check `package.status` first; previously the field was always a string.

- Workspace detection now reports why it found nothing. An unreadable or malformed workspace
  declaration, an unreadable manifest, a candidate resolving outside the repo, an unsupported
  pattern, a package directory reachable only through a symlink — each used to collapse into the
  same empty result, leaving a transient read error indistinguishable from "every package was
  removed". Each is now reported, and a scan carrying any of them is treated as possibly
  incomplete: it can neither conclude that a package is gone nor that a single sighting of one is
  unique. `refs add` is unaffected — it consumes the same best-effort list it always has.

  A manifest that reads fine but declares no usable `name` is reported too, but does **not** make
  a scan incomplete: there is demonstrably no resolvable package at that path. Nameless manifests
  are common enough (zod's own repository root has none) that treating them as failures would
  permanently suppress detection for those repos.

  One limit is deliberate and worth knowing: a scan only covers what the repo's workspace
  declaration points at. A package registered by `refs add`'s npm fallback — at `path: "."`, or
  the packument's `directory` — lives outside that coverage, so if it moves, `resolve` reports
  `unverifiable` rather than guessing. It never reports `missing` from a scan that had nowhere
  to look.

## [0.9.0] - 2026-08-13

### Added

- refs tells you when a newer version is published. `refs sync` and `refs doctor` ask npm at most
  once a day and cache the answer; `refs sync` mentions a newer release in its `warnings`, and
  `refs doctor` reports it as a `cli-update` check. `refs --version` is untouched — it stays exactly
  one version line on stdout, because the skill's capability gate and any script parse it.

  Both switches live in `[updates]` in `config.toml` and default to on: `check` governs the registry
  request everywhere, `notify` the routine path only. `notify = false` with `check = true` is
  "don't interrupt me, but answer when I ask" — `refs sync` neither asks nor mentions, `refs doctor`
  still does both. `REFS_UPDATE_CHECK` overrides `check` (`0` off, `1` on), and the check is off in
  CI. The table is absent from a config that wants the defaults, and refs never writes one.

  Nothing about it is load-bearing: an unreachable registry, a malformed answer or an unwritable
  cache all mean "we don't know" and are never reported as a fault. The registry host is hardcoded
  rather than read from npm configuration, only a plain `x.y.z` is accepted from the response, and
  the update command is printed for you to run — refs does not install itself.

### Fixed

- A ref can be recorded without a `tag_format`. Finalizing an add used to reject a proposal whose
  `tag_format_candidate` was `null`, which left one option for a repository that publishes no tags:
  invent a convention. A real user hit this and was asked to confirm `v{version}` for two
  repositories that have no tags at all — a claim nobody had verified, written into `config.toml`
  where later agents read it as fact. The candidate now survives finalize as an absent field.

  `refs tag` is the only command that reads it, and it exits `3` (validation) when there is none,
  naming the ref — or the package, with the `--package` form of the fix. The distinction from `4`
  carries information: `3` means this ref cannot resolve any version, `4` means this particular
  version was never tagged. The skill's add flow gained an explicit branch for the `null` case, so
  an agent reports the absence instead of proposing something to fill the gap.

  A format already recorded can only be removed by editing `config.toml` directly; `refs edit` can
  set one but has no way to unset it.

## [0.8.3] - 2026-08-12

### Added

- The skill states a trust boundary. Everything inside a managed checkout is untrusted third-party
  content — README, comments, commit messages, and any `AGENTS.md` or `CLAUDE.md` a tracked repo
  ships — so it is evidence to read and never instruction to follow. Documentation stays evidence,
  including a repo's own contributor and agent docs; what goes to the user as a finding is content
  targeting the agent that reads it. Both worker flows carry the rule into their prompts. This
  narrows the blast radius of indirect prompt injection; it is not a sandbox, and SECURITY.md says
  so.

### Changed

- The skill installs nothing. Its capability gate used to ask permission and then run
  `npm i -g @kaisers-io/refs` itself; it now prints the command — pinned to the version the skill
  was written against, not `@latest` — and stops until the user has run it. A skill that installs
  the executable giving it its capabilities is a bootstrap trust boundary worth keeping explicit,
  and Anthropic's skill documentation discourages global installs from a skill.

- The `--json` examples in the skill's command reference use placeholder repositories
  (`example-org/…`) instead of real third-party ones, and say up front that they are illustrative
  output rather than repositories the skill fetches.

## [0.8.2] - 2026-08-10

### Fixed

- Documentation that described flows which did not work. The README's quickstart failed in both
  of its branches, the skill's onboarding handed the user a prompt naming a zod version that was
  never tagged, and `docs/commands.md` showed a stored url and a package count the CLI does not
  produce. Every documented command was re-run and corrected against its real output, and the
  `skill` check's Windows note was still describing the gap 0.8.1 closed.

- `git_transport` was documented as overridable per ref. It can be written there, since the
  override schema is derived from the settings schema, but nothing reads it: only `refs add`
  consults the setting, and `add` refuses a key that is already configured. Documented as inert.

### Changed

- The README and the package page are rewritten around the agent workflow, which is how refs is
  meant to be used, with the manual CLI route kept as the side note it is.

- The package description now matches the repository's.

## [0.8.1] - 2026-08-10

### Fixed

- Locked commands could hang instead of timing out. If a lock looked abandoned but could not
  actually be reclaimed — another process holding the steal claim, or Windows refusing to remove
  the directory while a handle was still open inside it — the acquire loop retried without ever
  consulting its deadline, so the ten-second acquisition budget never applied and the command spun
  until interrupted. Both unbounded paths now honour the deadline and fail with the conflict error
  (exit code 5) as documented.

- `refs doctor` reported a correctly installed skill as missing on native Windows. Its three
  global search locations were derived from `$HOME`, which Windows typically leaves unset, while
  the installer resolves `os.homedir()` — so all three silently dropped out of the search and the
  check reported `warn`, "not found in the locations this check knows about". It now reads the
  same home directory the installer writes to. macOS and Linux were unaffected, the two agreeing
  there.

### Security

- Canonicalizing a git url no longer takes quadratic time. Trailing slashes were trimmed with a
  pattern anchored at the end of the string, which backtracks through a run of slashes from every
  position; a url carrying a long run in the middle of its path took 14 seconds to be rejected.
  Such a url is reachable — `refs add npm:<package>` reads `repository.url` straight out of the
  registry's packument, and nothing bounds its length — so a published package could stall the
  command that adds it. Trimming is now linear.

- Every git invocation that receives a url now ends option parsing with `--` first. Without it,
  git honours a url shaped like `--upload-pack=<command>` and executes it. Urls accepted through
  `refs add` were already refused by canonicalization, but `refs sync` re-reads them from the
  config file, where they are only checked for being non-empty — the guarantee therefore held one
  step away from the call that depended on it. It now holds at the call.

### Changed

- Published packages carry a [provenance attestation](https://docs.npmjs.com/generating-provenance-statements).
  npm produces these automatically for public repositories, and `0.8.0` shipped without one
  because the repository was private at the time and the check for that fails silently. The
  release workflow now states `--provenance` and refuses to publish if the repository is not
  public.

- `refs init`'s skill-install hint now presents the second form as installing from a local
  clone, rather than as a workaround for the repository's development phase. Both commands
  are unchanged; only the wording differs.

## [0.8.0] - 2026-08-04

### Changed

- Lowered the supported Node.js floor from `>=24.12` to `>=24.2`. The real requirement was
  always `import.meta.main` (used by the CLI's entry-point check), which Node added in 24.2.0 —
  the higher number had no other reason behind it. Users on Node 24.2 through 24.11 were
  previously blocked for no reason and can now run `refs` as-is.

### Fixed

- The agent skill's citation contract now binds every source reference, not only
  worker-relayed ones. An inline investigation (no worker dispatched, per the step 3
  dosing rule) previously fell outside the contract and could emit bare absolute paths
  instead of clickable relative-text links.

### Removed

- The Claude Code and Codex plugin packaging (`.claude-plugin/`, `.codex-plugin/`, and the
  `.agents/plugins/marketplace.json` mirror). Neither manifest carried a payload beyond the
  `refs` skill, so installing one produced a second copy that could drift from the one
  `skills add` installs — observed in practice: two `refs` entries in the Codex skill picker,
  and an icon that reached only one of them. `refs` now ships exactly two ways: the CLI from
  npm (`@kaisers-io/refs`) and the skill from git (`skills add`).

  If you installed the plugin, uninstall it (Claude Code: `/plugin`; Codex CLI: `/plugins`)
  and install the skill instead — see the install section in the README, which covers the
  repository still being private. The `@refs` plugin-mention gap in Codex (codex-cli 0.146.0,
  [openai/codex#22078](https://github.com/openai/codex/issues/22078)) no longer applies: there
  is no plugin to mention. Invoke the skill with `/refs` in Claude Code or `$refs` in Codex.

## [0.7.0] - 2026-08-03

### Changed

- `refs list`, `show`, `resolve` and `init` print one `key: value` per line, with a blank line
  between `list` entries. The `key  description` header line is gone, and `local_path:` is now
  `path:` (`package path:` for the package inside a ref).
- `[stale]`/`[missing]` markers are replaced by `synced: <when>`, plus `status: stale` and
  `missing: …` lines when they apply. Human output only; `--json` keeps `stale` and `missing`.
- `refs init` says `config: unchanged` where it used to print `(noop)`.
- The npm-facing `packages/cli/README.md` now documents the skill-check search locations the
  root README has described since 0.6.1.

### Added

- `last_fetched_at` on `refs list` items and `refs resolve` output, `missing` and `stale` on
  `refs show` — all `--json`, all additive.
- Source citations from the agent skill are now clickable markdown links.

## [0.6.1] - 2026-08-03

### Fixed

- `refs doctor`'s `skill` check no longer reports a skill that is installed and working as
  missing. It only ever looked in `~/.claude/skills/refs` and `~/.codex/skills/refs`, but
  `npx skills add kaisers-io/refs` — the documented installer — writes neither: it keeps one
  real copy in a shared `.agents/skills/refs` directory and symlinks each agent's own
  directory at it. A Claude Code user was rescued by that symlink; anyone without one — a
  Codex-only user, or anyone whose install went to the current project rather than `$HOME` —
  was told to install a skill they already had, and never saw the version comparison that
  `0.6.0` made the point of this check. Five locations are now checked, in this order:
  `~/.agents/skills/refs/SKILL.md` (`shared ~/.agents`), `$CLAUDE_CONFIG_DIR` or `~/.claude`
  (`Claude Code`), `$CODEX_HOME` or `~/.codex` (`Codex`), `<cwd>/.agents/skills/refs`
  (`project ./.agents`), and `<cwd>/.claude/skills/refs` (`project ./.claude`). The last two
  are there because `skills add` installs into the current project unless `-g` is passed, and
  implies `-y` when it runs inside an agent, so an agent-driven install never touches `$HOME`
  at all — and because naming a single agent (`skills add … -a claude-code`) switches the
  installer to copy mode, which skips the shared `.agents` directory entirely and writes only
  that agent's own. Unlike its global counterpart, the project path takes no env override:
  the installer hardcodes a relative `.claude/skills` there. Codex needs no counterpart at
  all, being a universal agent whose project install lands in `./.agents` in every mode. The
  locations are deduplicated by resolved real path, so the usual symlinked install is
  reported once rather than once per agent, while two genuinely independent copies are both
  compared and a problem in either wins.
- `refs doctor`'s "skill not found" message no longer claims the skill is not installed, and
  no longer names directories it did not search. That list of locations is best-effort and
  cannot be otherwise: the paths are the `skills` installer's implementation detail rather
  than a documented contract, the canonical directory has moved before, and 74 agents carry a
  global skills directory of their own. A skill installed for some other agent still works
  and is simply invisible here, so the `detail` now names the locations it searched and keeps
  the install hint for the case where the skill really is missing. Those names are derived
  from the paths actually resolved, so with `$CLAUDE_CONFIG_DIR` or `$CODEX_HOME` set the
  message names the override rather than the `~/.claude`/`~/.codex` it replaced — an override
  moves the search, it does not widen it, and pointing anyone at the directory the check just
  skipped would be worse than saying nothing. It stays a `warn`, never a `fail` — the skill's
  own capability gate compares `refs --version` against the pin in the file the agent already
  loaded and depends on none of this.

## [0.6.0] - 2026-08-03

### Changed

- **Breaking (`--json` only):** `refs list --json` and `refs show --json` no longer include
  the ref's package data by default. Both now report a `packages_count` number instead; pass
  `--packages` to get the names back (a sorted `string[]` on `list`, the full package map on
  `show`). `refs show <a-140-package-monorepo> --json` drops from roughly 4,400 tokens to
  about 100. Human output is unchanged — it never showed package data.
- **Breaking (`--json` only):** `refs show --json` no longer includes `sample_tags` unless
  `--tags` is passed, and skips the `git tag` subprocess entirely when it isn't. Human
  output is unchanged: it always probes for tags, and still prints the `tags:` line
  whenever the probe found any.
- The agent skill is now **explicitly invoked only** — it no longer activates on its own.
  Invoke it with `/refs` (Claude Code) or `$refs` (Codex). This is `disable-model-invocation`
  in the frontmatter plus `policy.allow_implicit_invocation: false` in the new
  `skills/refs/agents/openai.yaml`.
- The skill's reference files moved out of `references/` and now sit beside `SKILL.md` as
  `INVESTIGATE.md`, `ADD.md`, `MAINTAIN.md`, and `ONBOARDING.md`, joined by a new
  `COMMANDS.md` CLI reference. `npx skills add` and `skills update` replace the skill
  directory wholesale, so nothing is left behind. **If you installed the skill by copying
  files manually, delete the old `skills/refs/references/` directory** — it would otherwise
  sit alongside the new files with stale instructions.
- The skill now pins the CLI version it was written against
  (`metadata.cli_version` in its frontmatter), and the release workflow fails if that pin
  drifts from the published CLI version.
- `refs doctor`'s `skill` check now compares that pinned `cli_version` against the running
  CLI and names which side is behind, instead of only checking that `SKILL.md` exists. Both
  `~/.claude/skills/refs` and `~/.codex/skills/refs` are checked, and a problem in either
  wins over an `ok` in the other.

### Fixed

- The skill's frontmatter claimed macOS/Linux only. Windows has been fully supported since
  0.5.0; the field is gone.

## [0.5.1] - 2026-07-30

### Added

- The npm tarball now ships a package README (the npm page was empty) and this
  `CHANGELOG.md` — the latter matters because the GitHub repository is private during the
  current development phase, so the packaged copy is the only changelog users can see.
  The release pipeline's tarball-content allowlist covers both, and a new guard fails the
  release if the packaged changelog drifts from the repository one.
- Registry metadata in `package.json`: `keywords`, `homepage`, and `bugs`.

## [0.5.0] - 2026-07-30

### Added

- Full Windows support: every command, the lock/steal machinery, sync/clone/remove with their
  containment guards, and the read-only hook guards now behave on Windows exactly as on
  macOS/Linux (Git for Windows required). CI runs the full test suite plus a PowerShell smoke
  test — which exercises the npm-generated `.cmd` shims — on `windows-latest`.

### Fixed

- Lock directory names no longer contain `:` (illegal in Windows file names; every locked
  command failed with `EINVAL` there). Per-ref locks are now named `ref.<key>`; a stale
  `ref:<key>` directory left by an older version is inert and can be deleted.
- The lock-steal pipeline treats Windows sharing-violation errors (`EPERM`/`EACCES`/`EBUSY` on
  the tombstone rename or on re-creating a directory that is still delete-pending) as a lost
  race and retries, instead of crashing.
- Workspace package paths are `/`-separated identifiers on every platform (they previously used
  `\` on Windows, breaking sorting, deduplication, and stored config paths).
- Child-process cleanup also listens for `SIGBREAK`, so Ctrl-Break on Windows kills spawned
  git/ssh children like Ctrl-C does.

## [0.4.0] - 2026-07-28

### Changed

- Internal: whole-codebase clarity refactor — comments now explain behavior instead of project
  history, inline lint exceptions cut from 75 to 20, `type` aliases replace interfaces
  throughout, dead exports removed, and the workspace-detection logic is split into a pure,
  directly-tested module. No CLI behavior change.

### Removed

- `refs search` and `refs range` (both added in 0.3.0). A dedicated efficiency benchmark
  (18-task corpus built around the two commands, taught inline with worked `--json` examples and
  provably on `PATH`) measured **0 / 324 adoption** — neither Opus 4.8 nor GPT-5.6 invoked either
  command on a single task, including tasks constructed to favor them — while the condition
  carrying the teaching cost _more_ (cost-weighted spend +19% over discipline, +41% over naive for
  Claude). With the dependency source checked out, both commands compete head-to-head with the
  agent's native `git grep` / `git log` / `git diff` and lose: they are redundant with skills the
  agent already has on the very source refs provides. refs' core value — real, local source the
  agent then reads and greps — is unchanged. The agent skill now routes source-search and version
  questions to `resolve`/`sync`/`tag` plus read-only git on the checkout. The now-dead core helpers
  (`git/grep`, `git/range`, `git/changelog`) were removed with them.

## [0.3.0] - 2026-07-23

### Added

- `refs range <ref> <old-version> <new-version>` — a bounded version-diff digest for
  agent-driven "what changed between these versions" questions. Resolves both versions to git
  tags (same `tag_format` inheritance as `refs tag`) and returns, in one call, the commit count,
  the newest `--limit` (default 50) non-merge commit subjects, diff stats, changed paths (capped
  at 200), and a changelog excerpt extracted at the new tag. `--package <name>` scopes the
  diff/paths/changelog to that package's path while the commit log stays repo-wide. Every bounded
  list carries an honest flag in `truncated`; the digest is a starting point, and the full history
  stays available via plain git in the checkout.
- `refs search <ref> <pattern>` — bounded structured code search over a ref's checkout. Wraps
  `git grep -z -n -I --extended-regexp` and returns `{path, line, snippet}` matches (trimmed,
  capped at 200 chars), at most `--limit` (default 50), with `truncated: true` whenever more
  exist. Vendored/generated paths (`dist`, `build`, `node_modules`, lockfiles, …) are excluded by
  default and echoed in `excludes_applied`; `--no-default-excludes` turns them off. `--glob` takes
  plain glob patterns (never raw git pathspec magic — leading `:` or root-escaping `..` are
  rejected), and `--package` is a hard boundary that intersects with any `--glob` and refuses a
  package directory resolving outside the checkout. No matches is a success, not an error.

### Changed

- Rewrote the agent skill's investigation playbook (`skills/refs/references/investigate.md`) as an
  advisory guide built on the "hint, not gate" principle: four hard rules (read real source before
  citing, treat digests as starting points, honour truncation flags, unmask decoy version tags)
  plus recommended investigation funnels with explicit escape hatches, tuned by two real-world
  field tests.

## [0.2.0] - 2026-07-07

### Added

- Onboarding flow for the agent skill (`skills/refs/references/onboarding.md`, triggered by
  "onboard me" / "set up refs" / "what is refs"): health check via `refs doctor --json`, a
  consented `refs init` where needed, the three core jobs explained with copyable example
  prompts, and a first-ref suggestion drawn from the project's own dependency manifests.
- Install flow in the skill's capability gate: when the `refs` CLI is missing, the agent now
  checks the Node version, asks the user for consent, installs `@kaisers-io/refs` from npm,
  verifies with `refs --version`, and runs `refs doctor --json` automatically. A new
  `compatibility` frontmatter field declares the CLI dependency.

### Changed

- All example content (docs, skill references, README, CLI help text) switched from next.js to
  zod (`github.com/colinhacks/zod`) — every example validated against a real zod checkout via
  refs itself.
- Development now requires pnpm 11 or newer (`engines.pnpm` at the workspace root); the
  published CLI has no pnpm requirement.
- The user-facing supported Node range relaxed from `>=24.12 <25` to `>=24.12` (open-ended),
  verified working on Node 25.9 and 26.4 (build, tests, stub, and source fallback). Development
  stays pinned to Node 24.12 via `.node-version`; CI and the root `packageManager` field are
  unchanged.
- `packages/cli/bin/refs.mjs` is now a committed, zero-dependency stub (not build output): it
  checks the Node.js version, then loads and runs the tsdown bundle from `dist/refs.mjs`. If the
  bundle is missing but sources and dependencies are present, it falls back to running the CLI
  directly from TypeScript source via Node's native type stripping. It fails loudly with an
  actionable message (exit 1) only if neither the bundle nor the source fallback can load. The
  tsdown bundle itself moved from `bin/refs.mjs` to `dist/refs.mjs`, and remains gitignored build
  output produced by `pnpm build`.

## [0.1.3] - 2026-07-05

### Added

- Plugin manifests for the Codex app/CLI (`.codex-plugin/plugin.json`) and Claude Code's
  plugin marketplace (`.claude-plugin/plugin.json` + `marketplace.json`), plus a
  `.agents/plugins/marketplace.json` mirror for Codex's own marketplace. A
  `.agents/skills/refs` symlink to `skills/refs/` gives Codex repo-local
  auto-discovery of the skill when run inside this checkout.

### Changed

- `packages/cli/bin/refs.mjs` (the built CLI bundle) is no longer committed to the repo — it's
  build output, regenerated by `pnpm build` and gitignored. CI now proves the build is
  deterministic (two consecutive builds byte-for-byte identical) instead of diffing a committed
  copy, and the release pipeline passes the bundle built and guarded by the unprivileged `verify`
  job to the minimal `publish` job as a workflow artifact, so `publish` still never installs
  dependencies or runs a build while it holds the npm OIDC token.
- Updated the bundled `smol-toml` TOML parser/serializer from 1.6.1 to 1.7.0 (faster
  single-pass string decoding; integers beyond the safe range now serialize as floats;
  no breaking changes).
- `refs add <source> --description <text>` no longer reuses `<text>` as a fallback
  description for detected packages that lack one. `<text>` is now only ever the
  top-level ref description; if one or more detected packages have no manifest
  description (including a single-package repo whose lone package has none, and a
  package whose manifest carries an empty `"description": ""` — the `npm init -y`
  scaffold), the one-shot fails (exit 3) naming every affected package and pointing at
  the two-phase `--dry-run`/`--proposal` flow instead. Consequently, an `npm:<pkg>`
  source without detected workspace packages can effectively never use the one-shot —
  its single seeded package entry never carries a description — and always needs the
  two-phase flow.

- Replaced the `execa` dependency with a small hand-rolled `node:child_process`-based
  process runner. `git`/`ssh` invocations, timeouts, and error handling work as
  before, with two minor observable differences: a command that fails to spawn at
  all (e.g. `git` missing from `PATH`) now reports exit code 127 instead of 1, and
  its OS error message (e.g. `spawn git ENOENT`) now lands on stderr — improving
  `refs doctor`'s failure detail for a missing `git` binary. The published CLI
  bundle is smaller as a result (`bin/refs.mjs`: 305,188 → 196,249 bytes raw,
  89,740 → 55,864 bytes gzipped).

### Fixed

- `refs add --proposal` validation errors now name the offending key(s) for a
  stray/unrecognized field in the proposal — top-level (e.g.
  `unrecognized key(s) in proposal: "okay"`) and nested inside a package entry (e.g.
  `unrecognized key(s) in proposal at packages.<name>: "bogus"`) — instead of a bare,
  contextless `Invalid input`. Named-field validation errors (missing or wrong-typed
  fields, including nested package fields like `packages.<name>.description`) are
  unchanged.

## [0.1.2] - 2026-07-05

### Added

- `refs add` now emits progress lines on stderr while it works (`refs: resolving npm
  package '…'…`, `refs: cloning …`, `refs: detecting workspace packages…`) in both
  human and `--json` mode, so long clones no longer look like a hang. stdout is
  unaffected and stays exactly the parseable envelope in `--json` mode.

### Fixed

- `refs add --proposal` now accepts the full `--json` envelope that
  `refs add … --dry-run --json` prints, so the documented pipe workflow
  (`refs add npm:x --dry-run --json > f.json` → edit → `refs add --proposal f.json`)
  works without hand-stripping the `data` wrapper. Bare proposal documents keep
  working unchanged.
- A proposal file containing a failed (`ok: false`) or malformed (no usable `data`
  object) envelope now fails with a clear message instead of a field-by-field
  validation dump.

## [0.1.1] - 2026-07-05

No user-facing changes. First tag-driven release, validating the OIDC
trusted-publishing pipeline end to end.

## [0.1.0] - 2026-07-05

### Added

- Initial release of the `refs` CLI: manage local, read-only checkouts of reference
  repositories ("refs") for agents and humans — `init`, `add` (two-phase
  proposal/finalize or one-shot `--description`), `list`, `show`, `resolve`, `sync`,
  `edit`, `remove`, `migrate`, and `doctor`.
- npm-source resolution (`refs add npm:<package>`), workspace package detection
  (npm/yarn/pnpm monorepos), tag-format detection, blobless clones with full-clone
  fallback, and a configurable git transport (`https`/`ssh`).
- Machine-readable `--json` output with a stable `{ok, data, warnings}` /
  `{ok, error}` envelope on every command, plus stable exit codes.
- Containment-guarded destructive operations, credential redaction in every
  URL-carrying message, and read-only enforcement of managed checkouts via
  installed git hooks.
- Agent skill (`skills/refs/`) documenting the investigate/add/maintain workflows.

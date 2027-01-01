# Agent development workflow

Common startup rules live in [AGENTS.md](../../AGENTS.md). This document holds
procedures and conventions to read when they apply, not extra startup imports.

## Maintaining canonical knowledge

After meaningful changes, assess documentation before declaring completion.
Meaningful changes include user-visible behavior, architecture/data flow,
maintenance/setup/debugging workflows, and subsystem contracts. Formatting,
behavior-preserving refactors and isolated test changes need no doc update.
Prefer the existing authoritative architecture doc or nearest module README;
README.md owns top-level user/developer entry points. Update stale routes,
paths, commands and contracts you encounter, or explicitly flag unresolved
claims in the final summary. Repo docs remain canonical regardless of authorship.

Keep AGENTS.md limited to repository-wide constraints and task routing. Do not
add feature histories, method lists, schema inventories or troubleshooting
procedures to it, and do not create a second copy of the common instructions.
Use [the context map](../maintenance/agent-context-map.md) for the owning document
and relevant skill. Read multiple contracts for cross-domain work. Add a new
canonical document only when no existing owner fits; link it from the map.

When relocating knowledge, compare both sources and the destination, retain
unique exceptions and rationale, and record corrections with code evidence.
The [2026-09 migration ledger](../maintenance/agent-guidance-migration.md) records
the initial move; it is an audit artifact, not required reading for feature work.
Later normal edits maintain the canonical docs, not duplicate historical prose.

## Claude Code

Rules live in AGENTS.md. The `CLAUDE.md` files at the root, in `apps/tv` and in
`tv-shell` contain one line, an import of the AGENTS.md next to them. They exist
because Claude Code reads AGENTS.md directly only from its working directory.
Cloud project threads start one level above the checkout and add the repository
as an additional directory, and from there
[only CLAUDE.md loads](https://code.claude.com/docs/en/memory#where-agents-md-differs-from-claude-md).
Without the import those sessions run with no repository rules.

A CLAUDE.md in the working directory also turns off direct AGENTS.md loading,
including nested files, so a new nested AGENTS.md needs its own one-line
CLAUDE.md. To check a session, run `/context all` and look for AGENTS.md under
**Memory files**. Keep personal instructions in an uncommitted CLAUDE.local.md.

`.claude/settings.json` denies pushing all tags at once, because a pushed release
tag starts publishing. Cloud project threads do not load settings from an
additional directory, so the rule also stays in the release-cut skill. Add a deny
rule only when a mistake cannot be undone; prefer a CI check for everything a
check can catch.

Repository skills are shared with Codex from `.agents/skills/`. Each skill has
a relative directory symlink in `.claude/skills/`, so both agents load the same
source. See [Repository skills](#repository-skills) for maintenance and checkout setup.

When moving to a new model, run `/doctor prompt-audit`. Write rules as plain
sentences with their reason, without capitals for emphasis, and leave out what
the code already shows.

## Guidance validation

Run `pnpm run agents:validate` after guidance changes. It checks line/byte budgets,
root imports and local navigation links/anchors, including migration destinations.
The root CLAUDE.md is required, has a 30-line / 2 KiB budget and must contain
exactly one standalone AGENTS.md import.
It cannot prove semantic equivalence; review changed contracts as well.

How the validator parses Markdown (which strings count as paths, imports,
anchors or package mentions) is reference material for changing the validator
or decoding one of its errors, not for ordinary guidance edits: see the
[validator parsing rules](../../tools/skills/README.md#parsing-rules).

## Protected Markdown edits

`.prettierignore` excludes AGENTS.md and `docs/`, because a whole-file format
can corrupt nested list indentation or turn a continuation line into a bullet.
Do not bypass it with `--ignore-path`; format only the lines you add.

## Plans and completion reports

Save only finalized plans in `.plans/YYYY-MM-DD-short-topic.md`; use numeric
suffixes for collisions. Do not save drafts or questions there. If an active
mode forbids writes, save the approved plan on entering execution.
Completion reports list changed docs, tests added/updated, commands and results,
skipped validation with reasons, and release-note status. A docs-only task needs
Markdown/link validation, not app unit/E2E tests. Tooling changes need their own tests.

## Local review before a pull request

A push to a pull-request branch can restart the CI matrix, and runs from
several open pull requests can queue behind one another. Fix rounds happen
locally: push only after checks pass and review findings are resolved under
the scope rules below.

Greptile reviews committed work only. Commit first, then fetch the destination
branch and resolve it to a commit SHA. For a PR into `master` on `origin`:

```sh
review_base=$(
    git fetch --quiet --no-tags origin \
        +refs/heads/master:refs/remotes/origin/master &&
    git rev-parse --verify 'refs/remotes/origin/master^{commit}'
)
```

For a fork, use the remote for the repository receiving the PR in both lines
inside the assignment. If the fetch and resolution succeed, pass the SHA to
both reviewers so they use the same commit even if they select different Git
remotes. Run them from the branch's worktree and keep their output outside it.

### Review scope

These rules apply to reviewers and to agents fixing their findings. A request to
review, fix findings or make a PR ready to merge is bounded by the requested
behavior. It does not authorize a general subsystem audit or redesign.

Judge each finding on its evidence, not on who reported it or its severity
label. It needs a concrete trigger, user impact and a causal link to the diff.
Inspect callers and unchanged code to prove that link; a regression can appear
outside changed lines.

- **Introduced regression or unmet acceptance check:** fix within the requested
  behavior, with focused regression coverage. Include regressions introduced by
  your own fixes.
- **Pre-existing, unrelated defect or optional improvement:** list it as a
  follow-up; do not fix it. A bug included in the user's task stays in scope.
  Report serious risks promptly.
- **Unsupported finding or nit:** decline with a short reason, or say what you
  could not verify. Do not build speculative machinery to satisfy a reviewer.

Prefer the smallest complete fix. New queues, state machines, migrations or
shared abstractions need a direct necessity for the original request. When a fix
creates another class of failures, simplify or revert it before adding more. If
fixes more than double the production diff or exceed what the user asked for,
present the minimal repair and the separate follow-up for a decision.

Two repair rounds is the limit for one task, local and GitHub reviews together.
A new chat turn, a base update or "continue" does not reset the count. After the
second round, report what remains and propose the next step.

Review is complete when no confirmed defect of this change is open and every
other finding has an answer. Required CI stays intact; an unrelated failing gate
is resolved through the normal process, not bypassed.

### Checks during repairs and before publication

During implementation and review repairs, run the smallest relevant unit,
regression, lint/type and E2E checks from the validation map. Do not repeat a
passing check when nothing it covers has changed.

Run the full gate once the scoped review findings are resolved, from a clean
worktree on the final candidate using the fetched destination SHA from above.
A full gate is also appropriate earlier when needed to investigate a specific
build, coverage or bundle failure; it is not mandatory before every review.

```sh
pnpm run pr:check "$review_base"
```

The command first compares the worktree's installed lockfile with
`pnpm-lock.yaml` and reports the frozen install command when dependencies
are missing or stale. It then checks the baseline direction from the merge
base, type-checks the Jest spec programs (`pnpm run typecheck:spec`, the CI
step that Jest itself cannot replace because it strips types), builds the
production web app without the Nx cache, and runs the
[initial bytes ratchet](../architecture/performance-journeys.md#rendererinitialbytes).
For a maintainer-approved baseline increase, append `--allow-increase` to log
the changed limits and continue locally. CI requires the
`perf-baseline-increase` label for the exception.

If the target has advanced since branching, the command prints the target,
merge base and tested head. Build and coverage results describe the checked-out
head. Apply the combined-tree guidance below when the destination changes
overlap the PR.

It applies the CI Tier A scope filter to the PR diff from the merge base. When
coverage is in scope, it generates the same report as `coverage:ci` and shows
changed lines with missing line or branch coverage before enforcing the coverage
ratchets. Use those findings to cover changed behavior before publication; coverage
gaps in unchanged behavior do not expand the task into a subsystem test campaign.
The
[coverage contract](../architecture/validation-map.md#coverage-tiers) describes
the coverage checks and the Codecov statuses calculated after upload in CI.
If Playwright's Chromium is missing, run `pnpm exec playwright install chromium`
and rerun the command.

### Review and push

- Codex: `codex review --base "$review_base" -c model_reasoning_effort=high`.
  The verdict is the final message on stdout; stderr carries the session log.
  The flag pins the review effort whatever the caller's default is. Codex
  otherwise runs with the caller's own configuration and may install
  dependencies or run tests in the worktree, so do not start other installs or
  builds there while it reviews.
- Greptile: `greptile review -b "$review_base" --json`. An automatically clean
  result has `confidence` 5 and no comments. Otherwise apply the scope and evidence
  rules above to every finding; do not chase a score by adding unrelated changes.
  A non-zero exit means the review did not run, not that it found problems.

In the second round review only the repair: record the last reviewed head as
`repair_base` and pass it to both reviewers instead of the destination SHA. The
final full gate still uses the fetched PR destination SHA.

1. Finish the change and its targeted checks, then commit.
2. Run the available reviewers and classify every finding using
   [review scope](#review-scope). Fix confirmed defects and run their targeted
   checks. Never weaken a test to clear a finding.
3. Run `pnpm run pr:check "$review_base"` on the clean final candidate. If it
   fails, repair the failure with targeted checks, then run the gate again.
   A passing gate needs no further review.
4. Push and open the pull request. Name declined findings with their reasons.

Check which commit each GitHub bot reviewed. If a bot still reports an older
head after a push, comment `@codex review` for Codex or `@greptileai` for
Greptile. Collect a whole round of bot findings and CI failures, fix them
locally, then push once.

When reporting whether a PR is ready, distinguish the reviewed head from the
base actually tested by CI. Query the live destination branch in the receiving
repository with `gh api repos/OWNER/REPO/git/ref/heads/BRANCH --jq .object.sha`.
The PR's stored base SHA can lag the branch. For a check that used
[GitHub's PR merge checkout](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#how-the-merge-branch-affects-your-workflow),
the checkout log's commit identifies the tested merge. Compare its first
parent with the intended base and its second parent with the reviewed head.
For a head-only checkout, compare the checkout SHA with the reviewed head.
If newer base changes overlap the PR, verify the affected behavior in the
combined tree before relying on the earlier CI results.

A reviewer whose CLI is missing, signed out, outside a Greptile organization or
left without reviewable files (Greptile ignores Markdown-only changes) does not
block the other one. Say which reviewer did not run; do not install a CLI, sign
in or onboard an account on the maintainer's behalf.

## Screenshots in pull requests

A pull request that changes anything visible (layout, styling, copy, icons,
dialogs, states) includes at least one screenshot of the changed screen. Show
the before and after state when that makes the change easier to judge.

- Set the app language to English (**Settings > Language**) before capturing.
- Capture only synthetic data from the local mock servers. Never capture a real
  provider, playlist, account, source name, channel or title, even if it is
  your own. Check every visible field, list row, URL and toast before
  attaching.
- Xtream: start the [Xtream mock](../../apps/xtream-mock-server/README.md#quick-start)
  (`pnpm run serve:marketing-demo` or `pnpm run serve:marketing-demo:web`) and
  add host `http://localhost:3211` with the `marketing` / `marketing`
  credentials. Other fixture accounts are listed under
  [mock scenarios](../architecture/xtream-mock-server.md#scenarios).
- Stalker: start the [Stalker mock](../../apps/stalker-mock-server/README.md#quick-start)
  and add `http://localhost:3210/portal.php` with one of its scenario MACs.
- M3U: import `http://localhost:3211/playlist.m3u` from the
  [M3U fixture endpoint](../architecture/xtream-mock-server.md#m3u-fixture-endpoint).
- Seeded dashboards and artwork: the [cinematic demo](cinematic-demo.md).
  TV app screens: [synthetic TV screenshots](tv-development.md#synthetic-screenshots).
- Attach images to the PR description; do not commit them to the repository.
  Upload them with GitHub CLI: reference the local file in the body
  (`![Storage section](shots/storage.png)`) and pass the same path with
  `--attach` to `gh pr create` or `gh pr edit --body-file`; the CLI uploads
  the file and rewrites the reference. `gh pr comment --attach` works too. See
  [attaching files with GitHub CLI](https://docs.github.com/en/github-cli/github-cli/attaching-files-with-github-cli).
- `--attach` needs a recent GitHub CLI (check `gh pr edit --help`). If yours
  lacks it and you cannot update, or uploads are blocked where you run, say so
  in the PR and hand the files to the maintainer instead of skipping the
  screenshot.

## CI failure triage and cancellation

Read the failed job's final diagnostics first. Cancel obsolete runs only after
confirming that the failure needs a new commit; a flake, download error, runner
cancellation or unrelated baseline failure is not that. Keep jobs running when
their results help the investigation, and save the links and artifacts you need,
because a cancelled run may not finish its uploads.

Cancel only this task's own validation run. Immediately before, re-read the live
PR head and match the run's PR, head SHA and attempt; a branch name alone is not
enough, and a mismatch means the run may belong to a newer repair or another task.

Use the available GitHub connector, or inspect with `gh api` / `gh run view` and
cancel the verified run with:

```sh
gh run cancel "$run_id" --repo "$repository"
```

This cancels a whole workflow run, not an individual step. Allow only the CI
validation workflow (`ci.yml`, including its reusable E2E jobs)
under this procedure. Never cancel master/push, tag,
release, deployment, package/image/APK publication, manual runs, or another PR.
In particular, `build-and-make.yaml` publishes rolling drafts even on PRs and
is outside this rule. Do not use `--force` or cancel every run on a branch.
Check the cancellation result; it is not immediate proof of a free runner slot.

A cancelled candidate is not green and cannot be merged. For infrastructure
failures on an unchanged SHA, retry only the failed or cancelled jobs.

## Local resource budget

Use one heavy local job per OS user across IPTVnator worktrees and clones.
`pnpm run pr:check "$review_base"` acquires the slot automatically. For other
builds, coverage, broad unit/lint runs, Playwright/Electron E2E, APK/emulator
checks and local reviewers that may launch tests, use:

```sh
pnpm run check:local -- pnpm nx run electron-backend-e2e:e2e -- --grep 'example scenario'
pnpm run check:local -- codex review --base "$review_base" -c model_reasoning_effort=high
```

Choose real target/filter names from discovery; the example filter is synthetic.
Do not wrap `pr:check` in `check:local` again: nested acquisition is refused.
On Windows invoke package-manager shims through `cmd.exe /c pnpm ...` inside
`check:local`. Plain executables, including Node, are passed without a shell.
The wrapper defaults local coverage to one project and two Jest workers and
turns off the Nx daemon. Explicit pool overrides are preserved; raising them
is a deliberate throughput/noise choice, not a way to run competing jobs.
GitHub Actions bypasses the host slot and preserves its existing worker budget.

The atomic lock lives in an `iptvnator-checks-<user-hash>` directory under the
OS temporary directory, outside Git and writable by standard agent sandboxes.
The hash of the home path separates users without writing to their home; keep
the same OS temporary-directory setting across normal worktrees. On Unix the
state directory must be owned by the current user, private (no group/other
permissions) and a real directory; unsafe pre-existing paths are rejected
without running the command. The owner record is created exclusively.
A busy invocation exits 75 without starting the command and identifies the
owner PID, worktree and start time. Continue read-only work or wait for that
owner, then retry; do not spin, bypass the wrapper or terminate another chat.
Commands already running outside the wrapper are not captured: before the first
heavy run in a session, inspect existing build/test processes and wait if needed.
Keep local servers scoped to the check and clean them up when it finishes.
The wrapper forwards interruption and stops its own Unix process group; never
use it for a server intended to survive the command. A forced wrapper kill can
leave a lock: inspect the recorded owner and descendants before removing it
manually. Never infer staleness only from age or steal an unreadable lock.
`IPTVNATOR_LOCAL_CHECK_STATE_DIR` is for isolated wrapper tests; do not override
it in normal work, since different directories would split the shared budget.

This is cooperative admission control, not an OS CPU limit: direct commands,
older worktrees without this script and unrelated applications remain outside
it. Read-only inspection and remote CI polling can continue concurrently.
Log check duration separately from review, repair, CI queue and CI execution
time; a chat's elapsed time is not its CPU time.

## Task status and handoff

When work passes to another chat or person, leave a short handoff: the outcome
asked for, branch and head SHA, checks with the SHA they ran on, open findings,
blocking dependency, and the next action. Link evidence instead of copying logs.
A green result belongs to its tested SHA, not to the branch name.

When related tasks need combined validation, one chat owns the integration
branch, normally the one delivering that PR. The others supply their changes and
do not merge, rebase or repair it.

## Integration checkpoints

Before the final full gate and before merge, check whether other open work
touches the same files, contract or migration, using changed paths and PR diffs.
File overlap is a signal to inspect, not proof of conflict; a shared contract
can create a dependency without file overlap. Confirm another chat's report
against code or CI before relying on it.

When a prerequisite must land first, do independent work meanwhile and do not
start a full gate on a tree you know is obsolete. After it lands, integrate the
base, reinstall dependencies and validate the affected combined behavior. Base
advances that do not overlap do not invalidate finished checks. Do not edit,
rebase or stop another chat's worktree without authorization.

## Repository skills

Repository skills live under `.agents/skills/`. Descriptions are trigger-only,
begin with `Use when`, and each skill is at most 500 words. Frontmatter owns
trigger descriptions; avoid copying them into navigation prose. Skills provide
workflow and links to authoritative contracts, not a second contract copy.
When a personal protocol skill overlaps a repository skill, follow the
repository's provider contracts for IPTVnator. For example, a generic Stalker
example may assume every portal requires login and every stream needs a link.
Check [portal mode](../architecture/stalker-portal.md#portal-mode-and-endpoint-discovery)
and [link resolution](../architecture/stalker-portal.md#playback-link-resolution)
before applying those assumptions.
Codex discovers this directory directly. Claude Code discovers the relative
symlinks in `.claude/skills/`; do not keep separate skill copies or restore the
old Codex skills directory. Edit only the canonical sources. When adding a skill,
add its directory symlink and opt that link into `.gitignore` alongside the
existing shared skills. Personal Claude skills remain ignored.

For example, from the repository root:

```bash
ln -s ../../.agents/skills/my-skill .claude/skills/my-skill
```

Git must check out directory symlinks as symlinks. On Windows, enable Developer
Mode or run with symlink privileges and clone with `git -c core.symlinks=true clone`;
for an existing checkout, enable `core.symlinks` and re-check out the tracked links
after preserving local changes. Plain text link placeholders do not load as skills.
The validator checks every shared skill's relative Claude link and retains the
required release skills. Historical plans and migration ledgers keep their original
paths as an audit record; use the context map for current locations.

Run `pnpm run skills:validate` after changing a committed skill or a literal
path it documents. New guidance tooling belongs to the existing
`repository-skills` Nx project; no new project is needed for another validator.

## Issue triage

Use the [issue-triage skill](../../.agents/skills/issue-triage/SKILL.md) for a
manual backlog review or a recurring check. A short invocation is
`Use $issue-triage to review the open issues and show changed recommendations`.
Scheduled checks use the same procedure and report in their configured chat.
Issue closures, labels and public replies require authorization for that batch;
a weekly review does not inherit approval from an earlier cleanup.

Store local review history beneath the Codex home directory in
`issue-triage/<owner>-<repository>/`, outside the tracked checkout. Resolve Codex
home from CODEX_HOME, falling back to the user's home plus `.codex`. Claude cloud
project threads use an `issue-triage/` folder in the shared project files
instead, because their container is temporary. Keep dated
JSON snapshots and reports, and replace `latest.json` only after a complete run.
If access or pagination fails, retain the previous complete snapshot and mark
the new report incomplete. A first run establishes the baseline.

Snapshots contain a schema version, repository, review timestamp, stable tag,
fetched default-branch SHA and an issue array. Each issue records its number,
GitHub state, update time, classification, next action, sanitized rationale,
evidence URLs and uncertainty. Record authorized mutations with their verified
state and comment URLs. Keep only summary facts: do not copy source names,
provider endpoints, account identifiers, credentials, payloads or screenshots.

Compare decisions and supporting evidence between runs. Release publication or
a merged PR can change an issue's status without changing its GitHub timestamp.
Routine output should emphasize meaningful changes and required decisions;
retain the full inventory in the report. If dependencies or tools are unavailable,
describe the missing coverage instead of presenting a partial scan as complete.

## Angular conventions

Use signal-based queries (`viewChild`, `viewChildren`, `contentChild`,
`contentChildren`) and inputs/outputs (`input`, `output`). For required queries,
use `viewChild.required`. Unwrap signals when passing values in templates:

```typescript
readonly menu = viewChild.required<MatMenu>('menuRef');
readonly title = input.required<string>();
readonly size = input<number>(10);
readonly clicked = output<void>();
readonly count = signal(0);
readonly doubled = computed(() => this.count() * 2);
```

```html
<button [matMenuTriggerFor]="menu()">Open Menu</button>
```

Use `signal`, `computed`, `effect` and `linkedSignal` for reactive state. Existing
host bindings/listeners use `@HostBinding` and `@HostListener`; this relocation
does not change that convention. Prefer `@if`, `@for` (with a stable `track`),
and `@switch` over the legacy structural directives. A signal is a function;
passing `menu` instead of `menu()` to Material supplies the wrong value.

## Adding behavior across layers

For IPC, define the handler in the appropriate Electron events module,
register it in the event bootstrap, expose a typed preload method, and consume
it through the renderer service. Keep channel contracts typed in
`ElectronBridgeApi`; use the database worker contract for heavy database work.
See [Electron security](../architecture/electron-security.md) and
[DB worker ownership](../architecture/sqlite-db-worker.md).

For a playlist source, extend the shared playlist type, add the backend event
handler, add the import UI under `libs/playlist/import/feature`, and update
state actions/effects. Preserve runtime capabilities and migration behavior.
NgRx owns M3U global state; portal/feature state uses composed NgRx Signal Store;
component-local state uses Angular signals. Avoid expanding large classes:
extract components/services or `with*` store features before exceeding limits;
shared types belong in their own contract modules. The hard production limit
is 400 (not a variable 350–400); target under 300. See
[Nx file-size policy](../architecture/nx-workspace-boundaries.md#typescript-file-size).

## General Guidelines for working with Nx

- For workspace exploration, use the `nx-workspace` skill when available;
  otherwise inspect project-local project.json files, `pnpm nx show projects` and `pnpm nx graph`.
- Run project tasks through local `pnpm nx`, not a global Nx installation.
- Use the Nx MCP server when available; otherwise use CLI discovery.
- Check `node_modules/@nx/<plugin>/PLUGIN.md` for plugin guidance when present.
- Never guess unfamiliar flags: consult `--help` or available `nx_docs`.

## Scaffolding and generators

- Use the `nx-generate` skill first when available. Otherwise discover the
  generator with local Nx help and follow repository boundary rules.

## When to use nx_docs

- Use available `nx_docs` for migrations, unfamiliar configuration and flags.
- Basic task syntax does not require a docs lookup; generator discovery belongs
  to the generator skill or local CLI help.

## Build and serve commands

Use local `pnpm nx` for underlying project targets. Package scripts are the
supported entry points for composed tasks:

| Task | Command |
| --- | --- |
| Web development | `pnpm run serve:frontend` |
| PWA development | `pnpm nx serve web --configuration=pwa` |
| Electron development | `pnpm run serve:backend` |
| Electron frontend | `pnpm run build:frontend` |
| PWA frontend | `pnpm run build:frontend:pwa` |
| Electron backend | `pnpm run build:backend` |
| Package without installers | `pnpm run package:app` |
| Create installers | `pnpm run make:app` |

Electron backend build depends on the web build; outputs live under
`dist/apps/electron-backend` and `dist/apps/web` and packaging combines them.
Use [the validation map](../architecture/validation-map.md) for test/lint tasks
and [the release pipeline](../architecture/release-pipeline.md) for packaging.

## Shared search text folding

Use `foldSearchText` from `libs/shared/interfaces/src/lib/search-text-fold.util.ts`
on both sides of every in-memory search comparison. Channel lists, catalog and
category filters, command palette, sources and downloads must share this fold;
row filtering and count/queue sources must not diverge. Lowercase without a
locale, decompose to NFD, remove marks in U+0300–U+036F, then recompose to NFC
so substring matching respects composed syllables. This matches `é` with `e`
and Turkish `İ` with `i` while keeping dotless `ı` distinct. Preserve punctuation
and spacing. Keep saved channel visibility patterns on `foldChannelRuleText`
so existing rules retain their accent-sensitive semantics. Electron content
search also needs explicit Turkish İ variants in LIKE/GLOB queries because
SQLite LIKE folds only ASCII.

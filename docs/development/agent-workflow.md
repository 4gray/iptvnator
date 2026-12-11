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
procedures to it. All coding agents, including Claude Code, read AGENTS.md;
do not create a second copy of the common instructions.
Use [the context map](../maintenance/agent-context-map.md) for the owning document
and relevant skill. Read multiple contracts for cross-domain work. Add a new
canonical document only when no existing owner fits; link it from the map.

When relocating knowledge, compare both sources and the destination, retain
unique exceptions and rationale, and record corrections with code evidence.
The [2026-09 migration ledger](../maintenance/agent-guidance-migration.md) records
the initial move; it is an audit artifact, not required reading for feature work.
Later normal edits maintain the canonical docs, not duplicate historical prose.

## Claude Code

Use Claude Code **2.1.281 or newer** with its built-in AGENTS.md plugin enabled.
Native support arrived in 2.1.277; 2.1.281 fixed availability for sessions with
telemetry disabled and some cloud providers. See the
[official instruction-loading documentation](https://code.claude.com/docs/en/memory#agentsmd).

The repository uses AGENTS.md directly and does not need a CLAUDE.md wrapper.
By default, CLAUDE.md, .claude/CLAUDE.md or CLAUDE.local.md in the working
directory or an ancestor prevents AGENTS.md loading. If you keep one locally,
set **Project instructions** to **claude-md-and-agents-md** in `/config`.
Personal ~/.claude/CLAUDE.md and .claude/rules/ can remain alongside AGENTS.md.
Start a new session after upgrading and check the AGENTS.md loading notice.

Repository skills are shared with Codex from `.agents/skills/`. Each skill has
a relative directory symlink in `.claude/skills/`, so both agents load the same
source. See [Repository skills](#repository-skills) for maintenance and checkout setup.

## Guidance validation

Run `pnpm run agents:validate` after guidance changes. It checks line/byte budgets,
root imports and local navigation links/anchors, including migration destinations.
CLAUDE.md is optional; if present, it still has a 30-line / 2 KiB budget and
must contain exactly one standalone AGENTS.md import.
It cannot prove semantic equivalence; review changed contracts as well.

How the validator parses Markdown (which strings count as paths, imports,
anchors or package mentions) is reference material for changing the validator
or decoding one of its errors, not for ordinary guidance edits: see the
[validator parsing rules](../../tools/skills/README.md#parsing-rules).

## Protected Markdown edits

Never run whole-file `prettier --write` on AGENTS.md or docs/**.
Upstream formatting is not uniformly Prettier-clean: whole-file writes can
corrupt nested list indentation or change a literal continuation into a bullet.
Format only intended new lines. If accidental formatting occurred, reconstruct
from the pre-edit version and reapply only intended changes; preserve unrelated
user edits. Use the merge-base version only if it actually represents that
pre-edit state. Review the diff rather than blindly restoring an older branch.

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
locally: push only after checks pass and both reviews have been resolved under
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

Before repairs, record the intended behavior, original PR head and comparison
base, original diff size, and acceptance checks. Keep this brief in the working
summary, along with cumulative review rounds and finding dispositions. Preserve
it across chat continuations and compaction. Track the author's patch separately
from agent follow-up changes; compare against the appropriate base so upstream
merges are not counted as new feature work.

For each finding, establish a concrete trigger, user impact and causal link to
the reviewed diff. Inspect callers and unchanged code when needed to prove that
link; a regression can appear outside changed lines. Compare with the baseline
using a focused reproduction where feasible, otherwise give precise code-path
evidence. A severity label or plausible edge case alone is not evidence.

- **Introduced regression or unmet acceptance check:** fix within the requested
  behavior, with focused regression coverage. Include regressions introduced by
  the agent's own fixes.
- **Pre-existing, unrelated defect or optional improvement:** record separately
  as a follow-up; do not fix it or count it as a defect introduced by this PR.
  An existing bug explicitly included in the user's task remains in scope.
  Report serious risks promptly without silently expanding the implementation.
- **Unsupported finding:** investigate only enough to establish the connection;
  decline with evidence if it is false, or report uncertainty if unverified.
  Do not implement speculative machinery to satisfy the reviewer.

Prefer the smallest complete fix. New queues, state machines, migrations or
shared abstractions need a direct necessity for the original acceptance checks.
When a follow-up fix creates another class of failures, first consider simplifying
or reverting that agent-added expansion rather than layering more mechanisms.
Preserve unrelated work and keep discarded experiments recoverable.

After the second repair round with new confirmed defects, reassess the solution
before patching again: simplify or revert agent-added machinery when feasible.
Record why any retained expansion is necessary for the acceptance checks.
After each repair round, compare the cumulative diff with the original scope.
Report production, tests and docs separately; many test lines do not justify
unrelated production changes. Treat a new subsystem or more than doubling the
production diff as a scope checkpoint, not an automatic rejection or a line-count
target. Explain the necessity and reduce unnecessary changes before proceeding.
If the proposed behavior exceeds the user's existing authorization, present the
minimal repair and the separate follow-up for a decision before implementing it.
Ordinary in-scope fixes need no new approval.

Review completion means no unresolved, confirmed defects attributable to the
change or unmet acceptance checks, with every other finding explicitly disposed
of. It does not mean repairing every problem discovered nearby. Keep required CI
and repository checks intact; an unrelated failing gate still needs resolution
through the repository's normal process, not a bypass.

### Checks during repairs and before publication

During implementation and review repairs, run the smallest relevant unit,
regression, lint/type and E2E checks from the validation map. Record the tested
commit (or dirty diff), command, result and elapsed time. Do not repeat an
unchanged check without a new failure, changed input or unresolved concern.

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

For the first review use the fetched destination SHA above. For repair-only
rounds, record the last reviewed head as `repair_base` and pass that SHA to
`codex review --base "$repair_base"` and `greptile review -b "$repair_base"`.
Keep the original scope, outstanding findings and acceptance checks available;
a clean repair diff alone does not close an outstanding original finding.
Inspect the cumulative PR diff against the original base after every round.
If the base was integrated or the scope intentionally changed, identify the
additional affected behavior explicitly rather than treating all upstream
commits as author changes. The final full gate still uses the fetched PR
destination SHA, never the repair-only comparison base.

1. Finish the change and its targeted checks, then commit. Record the comparison
   base, original scope and acceptance checks before the first full diff review.
2. Run both reviewers. Pass the scope and previous finding dispositions where
   supported. Follow-up review checks the repair diff, its callers and affected
   acceptance checks; it does not restart a general subsystem audit. If a CLI
   can only review the entire PR, apply the same scope filter to its findings.
3. Classify every finding using [review scope](#review-scope). Fix confirmed
   in-scope defects, run their targeted checks and record evidence for declined
   or separate follow-up items. Never weaken a test to clear a finding.
4. Commit fixes and repeat scoped verification. Stop when both reviews on the
   same commit have no unresolved in-scope findings. Also stop
   after five cumulative rounds for the same task, or when a round repeats the
   previous findings, and report what remains instead of pushing. A new turn,
   compaction, automatic continuation, base update or generic "continue" does
   not reset the count or expand scope. Beyond the limit, present the remaining
   defects, diff growth and a bounded next step; resume further repair rounds
   only when the user explicitly authorizes that proposal.
5. Run `pnpm run pr:check "$review_base"` on that clean candidate before pushing.
   If it fails, classify the failure and repair it with targeted checks and
   review of the changed code, then repeat the full gate on the new candidate.
   A passing gate without code changes does not require another broad review.
6. Push, open the pull request, and name the reviewed commit, full-gate base/head
   and any declined findings in the completion report. Required CI stays intact.

Check which commit each GitHub bot reviewed. After a push, request a fresh
review if a bot still reports an older head. Comment `@codex review` for Codex
or `@greptileai` for Greptile. Collect the whole round of bot findings and CI
failures, apply the same scope classification, fix attributable defects locally,
run targeted checks and resolve both reviews, then pass the final full gate
and push once. Do not
restart a broad audit merely because the reviewer ran on GitHub.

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

When monitoring an authorized PR task, stop obsolete validation work only after
confirming a failure requires a new candidate commit. A red badge, retryable
flake, download error, runner-capacity cancellation or unrelated baseline failure
alone is not that confirmation. Read the failed job's final diagnostics first;
keep independent jobs running when their results are needed to investigate.

Before cancelling, save the failure/run/job links, relevant sanitized diagnostics,
and any available artifacts needed for the repair in the task card. Record the
reason a new commit is required and which remaining results are unnecessary.
Wait for useful reports/artifacts before cancellation; a cancelled run may not
finish its teardown, uploads or summary. Do not copy real provider data into notes.

Cancel only explicitly identified validation-only runs for this task's open PR
and current candidate. Immediately before each cancellation, re-read the live PR
head and the run's repository, event, PR association, head SHA, run attempt and
status. Match the exact PR, SHA and attempt inspected above; stop and reassess
if anything changed or ownership is uncertain. This prevents cancelling a newer
repair or another task. A branch name alone is insufficient evidence.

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

A cancelled candidate is not green and cannot be merged. After the repair,
complete scoped local verification/review and the final pre-push gate, then
require all applicable checks and reviews on the new candidate. For retryable
infrastructure failures on an unchanged SHA, retry only failed/cancelled jobs
and their dependants using the repository's normal process. Cancellation is a
case-by-case agent action, not an automatic response to the first failed shard.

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

Keep one compact task card in the chat's working summary, alongside the scope
and review-round record above. Update it when the phase, dependency, tested SHA
or next action changes; preserve it across continuations and compaction. These
are workflow phases, not app status flags. Do not create a second tracked task
registry or a permanent coordinator just to maintain them.

| Phase | Meaning |
| --- | --- |
| Implementing | Editing or investigating the agreed behavior. |
| Validating | Running named local checks; record their tested head or dirty diff. |
| Reviewing | Reviewing the candidate or a repair diff; retain cumulative rounds. |
| Waiting for local slot | A heavy command has not started; identify the slot owner. |
| Waiting for CI | Identify the run and head; distinguish queued from running. |
| Blocked by dependency | Name the prerequisite, owner, evidence and unblock condition. |
| Ready to merge | Required checks and scoped review are resolved for the intended head/base. |
| Done | The requested deliverable is complete; state whether it is local, published or merged. |

Use a short handoff with these fields; link existing evidence instead of copying
logs or another chat's history:

```text
Task / owner: <bounded outcome>; <responsible chat or person>
State / next: <phase>; <next concrete action>
Candidate: <worktree and branch>; head <SHA>; destination <branch and SHA>
Dependency: none | <PR/branch + head>; <shared behavior>; <owner>; <unblock condition>
Evidence: <checks and review results + tested head/base>; <log or CI links>
Remaining: <open findings and cumulative rounds>; <follow-ups outside scope>
```

Keep the original scope/base and diff-growth record when the candidate changes.
A green result belongs to its tested SHA, not to the branch name. A local commit
is not a published PR; an agent finishing its turn is not proof of merge readiness.
For docs-only or analysis tasks, omit irrelevant Git/CI fields and finish at the
requested deliverable rather than manufacturing a merge workflow.

When related tasks need combined validation, designate one integration owner
in the card (normally the chat delivering that PR). Other tasks supply their
bounded changes and evidence; they do not independently merge, rebase or repair
the shared integration branch. Ownership does not grant extra authority or
require creating another agent. Follow the dependency checks below.

Prefer an available completion notification or wait tool for a known CI run or
prerequisite. If unavailable, check that specific source at a bounded interval
with backoff; do not repeatedly list or read every chat. On completion, failure,
a changed dependency or required user action, update the card and choose the
next step. Report meaningful transitions, not unchanged polling results. This
does not create a standing monitor or authorize messages to other people.

## Integration checkpoints

Check dependencies at task start, before the final full gate/push, and before
merge or when new evidence shows an overlap. First inspect worktree/branch
summaries and changed paths against the destination; use available chat titles
and short status summaries only to identify relevant work. Read another chat's
recent messages only when a shared file, contract, migration, dependency or
reported failure is relevant. Do not continually reread all chat histories.
If chat tools are unavailable, Git worktrees, PR diffs and CI provide the fallback.

Keep dependencies in the [task card](#task-status-and-handoff): PR/branch and
head, overlapping behavior, owner and required order/unblock condition. Record
the base/head actually tested with the evidence. A neighboring chat's report
is a lead, not proof: confirm the SHA and failure against code or CI. Existing
failures on the base belong to the normal follow-up process; do not silently
fold their repair into the current PR. A red unrelated CI job does not justify
rebasing or blocking this task. File overlap is a signal to inspect, not proof
of conflict; shared contracts can also create dependencies without file overlap.

When a prerequisite must land first, prepare independent work while waiting;
do not start a full gate on a knowingly obsolete combined tree. After it lands,
fetch and integrate the intended base, reinstall per the bootstrap contract,
and validate the affected combined behavior. Follow the merge-tree check above
before merge. Non-overlapping base advances do not automatically invalidate all
checks or authorize new review rounds. Do not edit, rebase or stop a neighboring
worktree without authorization. Summarize a dependency only when it changes the
next action; avoid routine cross-chat polling and duplicated status reports.

## Repository skills

Repository skills live under `.agents/skills/`. Descriptions are trigger-only,
begin with `Use when`, and each skill is at most 500 words. Frontmatter owns
trigger descriptions; avoid copying them into navigation prose. Skills provide
workflow and links to authoritative contracts, not a second contract copy.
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
home from CODEX_HOME, falling back to the user's home plus `.codex`. Keep dated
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
row filtering and count/queue sources must not diverge. It lowercases without a
locale, normalizes to NFC, then strips remaining combining marks. Composing first
keeps canonical spellings equivalent while preserving accents; the leftover dot
in Turkish dotted İ is stripped so it matches plain i. Do not substitute
`toLocaleLowerCase`. Electron content search uses the same fold and adds explicit
Turkish-locale İ variants to LIKE/GLOB queries because SQLite LIKE folds only ASCII.

---
name: issue-triage
description: "Use when reviewing IPTVnator GitHub issues against comments, code, pull requests and releases, identifying closure candidates or waiting feedback, or running recurring issue triage."
---

# Issue triage

Read the [workflow and snapshot contract](../../../docs/development/agent-workflow.md#issue-triage).
Review the repository selected by the user; otherwise resolve it from the Git remote.

## Gather current evidence

- Prefer the connected GitHub tools. Use authenticated `gh` when a required
  operation is unavailable. Paginate every collection; separate issues from PRs.
- Read all open issue bodies and comments, the latest published stable release,
  relevant prereleases, and linked PRs. Record the fetched default-branch SHA.
  Fetch it without checking out, pulling, rebasing or changing the user's files.
- Use `tools/release/release-index.json` to find per-version files, then search
  their entries (or `pnpm --silent run release:index:export` for all versions).
  Indexed versions can be unreleased; verify delivery and coverage independently.
- Inspect relevant committed code and subsystem contracts. Local uncommitted
  changes are not delivered fixes. Installing dependencies is unnecessary for
  read-only triage; follow repository setup rules if runtime tests are needed.

## Decide per issue

- Compare each requested behavior with evidence. Distinguish proposed PR,
  merged code, feature hidden by a flag, test/nightly build and published stable.
  Verify release inclusion using tag ancestry when claiming a fix shipped.
- Partial coverage retains the missing acceptance criteria. A related PR or
  changelog keyword alone does not establish completion. Provider EPG and XMLTV,
  desktop and TV, Node and Android backends require separate coverage.
- State whose turn it is: reporter, maintainer decision, implementation or retest.
  A reporter's reply ends the previous waiting-for-feedback state even if the
  GitHub label is stale. Age alone is not evidence that a bug is fixed.
- Classify as closure candidate, fixed but unreleased, waiting for reporter,
  maintainer response needed, implementation/PR, partial, active bug,
  verification needed or backlog. Give the next action, supporting links,
  delivered version when known, and uncertainty. Distinguish participant
  confirmation from confirmation by the original reporter.

## Deliver and repeat

Save a sanitized JSON snapshot and a linked report outside the tracked checkout.
Reconcile previously open issues that disappeared with their current GitHub state.
On repeat runs, highlight changed recommendations, new reporter replies, release
coverage and newly actionable items. Revisit unchanged issues when related code,
PRs or releases changed; do not rely only on issue update timestamps.
Show complete inventory counts and disclose incomplete access or runtime checks.

Recommend changes by default. Apply only the issues and actions the user has
authorized; a past batch approval is not standing approval. Before a mutation,
refresh state/comments and check for an existing matching reply. Stop on changed
evidence or a failed mutation; verify the result before updating the snapshot.
Write public replies in the discussion's language, briefly explaining the
resolution and remaining scope, using only synthetic examples.

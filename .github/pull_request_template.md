<!--
Thanks for contributing to IPTVnator!
Keep the description short — what changed and why is enough.
-->

## What changed

## Why

## Release note

Changes a user could notice need one file in `.changes/` describing the change
in plain language — see
[`.changes/README.md`](https://github.com/4gray/iptvnator/blob/master/.changes/README.md).
It becomes the release notes and the website post, so it is worth a minute.

- [ ] Added a note under `.changes/`
- [ ] Not needed (test-only, docs, CI, or a refactor with no behavior change)

## Screenshots

Visible UI changes need at least one screenshot: English UI, synthetic data
from the local mock servers only, never real playlists or providers. See
[screenshots in pull requests](https://github.com/4gray/iptvnator/blob/master/docs/development/agent-workflow.md#screenshots-in-pull-requests).

- [ ] Screenshot attached
- [ ] No visible UI change

## Checks

- [ ] Tests added or updated for the changed behavior
- [ ] `pnpm run lint` and the affected `pnpm nx test <project>` pass

# Release Pipeline

How a release is assembled, from the note an author writes during an ordinary
PR to the draft GitHub release a human publishes.

The agent-facing entry points are the `release-notes` skill (writing notes) and
the `release-cut` skill (running a release). This document is the contract they
reference: the asset set, the ordering constraints, and the reasons behind
them. The skills stay short on purpose; the detail lives here.

## Two phases

**During ordinary PRs** every user-visible change adds one
`.changes/<area>-<slug>.md` note, written while the context is fresh. CI's
"Release note gate" enforces it. Format and field table: `.changes/README.md`.
The gate evaluates changes between the tested PR merge and its first parent.
It reads the `no-release-note` label live so it can be applied before a rerun.

**At release time** `tools/release/build-release-notes.mjs` fans those notes
out into every surface, then deletes them. Nothing derives the version — it is
chosen deliberately by bumping `package.json`.

## Surfaces built from one set of notes

| Surface | Command | Writes |
| --- | --- | --- |
| `CHANGELOG.md` section | `release:notes:changelog` | the file |
| Release index | `release:notes:changelog` (or `release:notes:index`) | `tools/release/release-index.json` |
| Website blog scaffold | `release:notes:blog` | `apps/website/src/content/blog/<vX-Y>-release-notes.mdx` |
| GitHub release body | (tag build) | via `extract-changelog-section.mjs --public` |
| Telegram announcement | `release:notes:telegram` | stdout |
| Reddit announcement | `release:notes:reddit` | stdout |
| Highlight cards | `release:cards:generate` | `dist/release-highlight-cards/v<version>/` |
| Screenshots | `release:screenshots` | `apps/website/public/blog/<vX-Y>/screenshots/` |

Run the two stdout commands as `pnpm --silent run …` whenever the output is
redirected to a file or a clipboard. Without it pnpm prints its lifecycle
banner (`> iptvnator@0.23.0 release:notes:telegram …`) to the same stdout, and
the saved post starts with two lines of build noise.

### The ordering constraint that matters

`build-release-notes.mjs --consume` is the destructive boundary: it deletes the
note files only after verifying that the current version's index holds matching
notes and the matching changelog section. Index-only previews cannot authorize
consumption. The changelog keeps the text and the index keeps structured metadata,
including `highlight:` and `screenshot:`. If deletion is interrupted, rerun
`--consume`: it verifies the complete archived batch against the tag-build
section and removes only remaining files whose metadata still matches.
Regeneration refuses a locally incomplete archived batch; restore all original
files before changing that batch. Announcements and cards still read
the note files, so they must run before `--consume`. The cards additionally need
`release:screenshots` to have already published its frames, since they composite them.

## Release index

`tools/release/release-index.json` is a compact manifest (schema version 2).
Full records live in `tools/release/releases/<version>.json`, one per release,
with document schema version 1. Both belong to `release-tools`. Changelog
preparation updates the release file and manifest; stage both before tagging.
Canonical generation refuses tagged versions and historical records. An
untagged changelog import created during interrupted preparation can be promoted
back to original notes only when its complete entries match the current notes.
The same full-batch check protects a surviving section when its archive write
was interrupted, including when the old record is absent or only a preview.
A section newer than a prepared archive also requires the complete current batch.
Generation saves a hidden `release-notes-digest` fingerprint of the original note
batch in the changelog. Recovery requires that proof before allowing automatically
resolved commit/PR links to change after committing or rebasing the notes. Authored
type, area, prose, issues, filenames, highlights and screenshots must still match.
Legacy sections without that proof retain strict reference comparison. Public
extraction omits the fingerprint. Backfill retains that proof as `source.noteDigest`
on a lossy changelog import; canonical checks and export remain incomplete until
regeneration restores the original note-backed archive. Index-only
previews of existing versions require a separate output directory. Unchanged
release files are not rewritten. Generation and checks stay offline.

The manifest lists `version`, `date`, `tag`, `file` (relative to the manifest),
`entryCount`, `sourceKind` and the file's `sha256`, plus the repository and
history limitations. Paths must be exactly `releases/<version>.json` and
versions must be unique. Git attributes pin the manifest and release documents
to LF, preserving byte hashes on Windows autocrlf checkouts. Consumers can fetch only the version they need.
`pnpm --silent run release:index:export` produces aggregate schema-version-1 JSON
on stdout when a search or external consumer needs the complete history. Canonical
exports validate against the current changelog before writing stdout, including
interrupted preparation and previews that now overlap a changelog section.
A missing manifest is an error for consumers; only creation explicitly allows an
empty starting index. Isolated previews export their own validated archive, and
valid legacy aggregates can export without a forced migration.

Each release document has `schemaVersion`, `repository`, `version`, `date`,
`tag`, `source` and `entries`. Records from announcements also have
`publishedAt` and `limitations`. Each entry has an ID, `type`, `area`, Markdown
`body`, `issues`, `pullRequests`, `commits`, `highlight`, `screenshot` and
`unavailableFields`. Empty references mean none were recovered, not that none
exist. Missing note metadata remains null/unavailable; it is not guessed.

- `source.kind: notes` retains `notePath`; links use the same note-addition
  commit and optional PR resolution as the changelog generator. That commit is
  not necessarily the feature's first implementation. Uncommitted notes can
  have no Git links. The source digest fingerprints normalized note metadata.
  New records also store `source.changelogPrepared`: false for index-only
  previews, true after changelog generation. Previews can change their pending
  batch before the first changelog write; prepared batches require all archived
  files for regeneration. Legacy records without this field are treated as prepared.
- `source.kind: changelog` retains the source path and `sectionLine` relative
  to the version heading (line 1); the digest fingerprints that section.
  Legacy patch headings, internal details, reverts and the storage migration
  paragraph are retained. Historical `type` can be `revert` or null.
  Contributor handles are omitted from copied attribution text; original
  credits remain in the changelog and linked PRs.
- `source.kind: external` holds curated summaries from published GitHub
  Releases and website posts. `source.sources` records source IDs, kinds, URLs
  and retrieval dates; website sources additionally record a repository path,
  revision and content digest. Each entry's `evidence` points to source IDs and
  section names. The source digest fingerprints citation metadata, not a raw
  page snapshot. `tagged-file` citations with repository paths, revisions and
  content digests correct known announcement ambiguities against released code.
  Publication dates come from GitHub; blog posts can contain
  later clarifications. Social links, contributor details, donation identifiers,
  screenshots and provider payloads are not copied into the records.

The recovered announcement history covers the twelve stable tags from
0.13.0 through 0.22.0, including 0.15.1 and 0.17.1. Posts exist for 0.18–0.22.
Related descriptions from both sources are combined into one entry; summaries
are not duplicated as separate features. Coverage is the documented changes,
not an exhaustive reconstruction of every commit. Announcements sometimes repeat
an existing capability, so an entry is not automatically a first-introduced
version. Platform, opt-in and experimental limits are retained in the prose.
The unrelated missing 0.3.0 changelog section remains outside this recovery.

`pnpm run release:index:backfill` imports available changelog sections and
rebuilds the manifest from valid per-version files, preserving note-backed and
externally curated versions. Edit a curated release file, then run backfill to
refresh its manifest hash. Invalid records and missing previously indexed files
fail instead of silently removing history. Note-backed records must be nonempty
and their authored-metadata digest must match their entries before any strict
read, rebuild or write; rebuilding a manifest cannot bless deleted metadata.
Changelog-backed records whose
source section disappeared also fail; neither check nor backfill retains them
as falsely verified history. The old monolithic schema-version-1
index is accepted and migrated to per-version files on the next write. During
interrupted migration recovery, backfill merges additional valid split records
with the legacy aggregate. Conflicting records for the same version stop the
operation before either copy is overwritten. Strict reads reject additional or
conflicting split records until recovery is complete.

`pnpm run release:index:check` validates the structure, exact relative paths,
file hashes, counts, unindexed files and historical reproducibility without
writing. Prepared note-backed releases, including legacy records without the
preparation flag, must still have every archived entry in the detailed changelog
section after source notes are consumed, with a heading date matching the archive.
Verification derives expected entries directly from structured notes so Markdown
cannot hide the same note from both sides of the comparison. The public tag-build
extractor must also accept the section before checks or consumption can pass.
Internal classification requires the same private details block that public
extraction removes; an orphaned summary cannot prove privacy. Changelog generation
checks the proposed text against its proposed note archive before writing either.
Public notes inside a private block fail verification as well.
When a GitHub summary marker is present, note-batch matching uses the detailed
entries below it; categorized editorial summary bullets do not count as notes
or historical backfill entries. Backfill retains their original section-relative
line numbers. A following H1 or legacy H2 version heading ends the current release;
ordinary H2 subsections stay inside it. Extraction, replacement and backfill share
that boundary, including non-version H1 appendices and headings indented up to
three spaces. Category lookup trims visible titles and optional closing hashes.
The insertion anchor must be
one standalone root marker before the releases; inline mentions are preserved
and never used as insertion points. Fenced and indented examples are ignored when scanning
headings, insertion markers, summary boundaries and note fingerprints, including
fences opened on list-item lines. List continuation fences use their container
indentation, and nested protocol comments cannot become root markers. Empty list
items also establish a container for following fences. Literal example text
remains in public notes, while example bullets are not backfilled.
Quoted examples also stay outside structural scanning. Top-level bullets may
have up to three spaces of indentation; nested lists do not add release entries.
Code spans may wrap within a paragraph, and thematic breaks do not open lists.
Surrounding blank lines are removed without changing content indentation. HTML
comments cannot supply visible notes or headings; standalone protocol comments
are recognized only outside code and other comments.
Consumption also requires matching dates. While original notes remain, regenerate
with `--date YYYY-MM-DD` to synchronize a corrected release date. Index-only
previews are exempt from this changelog check. Release-tools tests also check these invariants and citation coverage.
Consumers and `--consume` hash and parse the same bytes on strict reads; modified or missing release files
stop consumption before any note is deleted. A missing manifest alongside
surviving release documents refuses normal generation; use backfill to rebuild
the manifest while retaining those documents. Writes validate the whole batch.
Raw bytes are hashed before decoding, invalid UTF-8 is rejected, and unchanged
file detection compares bytes rather than decoded text.
The changelog and JSON files are each replaced atomically; the manifest is
published last. Unlisted JSON files also fail strict reads. An interrupted
multi-file write is detected by the next strict read; rerun backfill to reconcile
valid documents before continuing. If only the changelog was written, regenerate
it from the complete original notes after backfill to restore note metadata.
This is not a multi-file filesystem transaction.

`--index <path>` on the note generator and `--changelog <path> --output <path>`
on the backfill CLI allow isolated previews; the `releases` directory is a sibling
of the chosen manifest. Custom `--index` paths require `--format index` and cannot
rewrite the tracked changelog or authorize consumption. A custom backfill
changelog also requires a separate `--output` archive for writes. Custom previews
must use a separate directory, including
when the parent is reached through a symlink or a case alias on macOS. Tests use synthetic data in temporary directories.

Space or a future Site can consume this data to present history. A generated
note-backed record can name an intended release before publication; verify the
actual tag and published release when deciding what users received. Current
platform support and feature flags still come from code and subsystem contracts.
Issue references never prove that every requirement of an issue was completed.

## `highlight:` — what leads a release

An optional note field naming one of the release's two or three headline
changes. It is rejected on `type: internal`, and capped at **60 characters** to
keep it headline-sized — roughly what the hero card fits on one line.

The cap is an authoring guideline, not a rendering guarantee: character count
is not width. Card text wraps by *estimated rendered width*
(`estimateTextWidth`), because 34 `W` at font-size 52 measures ~1948px where
1072px are available — a character-capped line still ran off the canvas.

The SVG names `DM Sans`, but nothing guarantees it is installed: every host
resolves the fallback chain differently, and the same line measures 0.389 em
per `r` here against about 0.49 em elsewhere. No estimate can be both tight
and correct across environments, so the factors sit well above the widest
observation — locally the model over-estimates every sample by at least 1.25×.

That estimate is deliberately **inverted**: narrow characters are enumerated
and everything else is assumed wide. Enumerating the wide ones instead cannot
converge — successive review passes each found another under-estimated glyph
(`W`, then CJK and emoji, then the `ae` ligature) — and a glyph the list misses
crops the card while every unit test still passes. With the wide default the
estimate can only run high, and running high costs an early line break nobody
sees. `tools/release/highlight-cards.test.mjs` renders each sample through sharp and asserts
the estimate never falls below the measured ink width, which is the guard
against that whole class of bug.

Text that cannot fit even after wrapping is ellipsized, and each emitted line
carries an SVG `textLength` clamp when the estimate still says it would
overflow.

Highlights drive three behaviors:

- **Telegram** leads with them and folds everything else into a "…plus N more"
  counter. A `type: breaking` note is never folded, highlighted or not:
  announcing a breaking change as "fixes and improvements" is worse than a
  longer post. If the breaking changes alone cannot fit the 4096-character
  limit, the render fails with an actionable error rather than dropping one.
- **Reddit** gives each one an `## Highlights` subsection, with the remaining
  changes grouped below. Its suggested title names as many highlights as
  Reddit's separate 300-character title cap allows and counts the rest — five
  highlights at the validated 60-character maximum already overshoot it while
  the body stays nowhere near its own limit. The body is bounded the same way
  at Reddit's 40,000-character post limit — this repository's accumulated notes already render ~37,000 —
  dropping from the tail of the grouped list, which is ordered breaking →
  feature → fix → perf so the least consequential go first. A breaking change
  is never dropped there either.
- **The blog scaffold** gives each highlight a row in the opening "What
  changed" table and its own `##` section ahead of everything else, instead of
  emitting `TODO headline (<area>)`. Shape below.

Prose fields keep `#`. `parseFrontmatterLine` strips trailing `# comment` text
only from closed-vocabulary fields (`type`, `area`, `issues`, `screenshot`),
whose values can never contain one — `highlight: Sources #N chip` is a headline.

### Internal-only releases

A release whose notes are all `type: internal` is a legal shape: the authored
GitHub body is empty and GitHub's generated commit list carries the detail.
Both announcement formats then print an explanation on stderr, leave stdout
empty, and exit 0 — the same shape `extract-changelog-section.mjs --public`
already uses for its empty public body.

## Blog scaffold shape

`renderBlogScaffold` (`tools/release/release-notes-blog.mjs`) emits the shape
the published posts end up in, so the editor starts from the form rather than
from the inventory — the v0.23 post shipped as the raw type-grouped list with
area prefixes and had to be restructured after publication. In order:
narrative intro (TODO) → `ReleaseMeta` → `## What changed` (a `ChangeTable`
with one row per highlight; the theme is the default area label, the impact a
TODO) → the "About the screenshots" alert when any note names a screenshot →
one `##` section per highlight or screenshot note, with a `StatusPill`
matching the note type → `## Breaking changes` → the remaining features folded
into themed `##` sections → `## Performance` → `## Everything else`, holding
every remaining fix under a `Spoiler` grouped by theme → the before-updating
alert → `## Thanks` → `## Download` link cards (release tag, full notes, the
compare link when a previous version is known, all releases).

Themes come from `BLOG_THEMES`: a conventional-commit `area` says nothing to a
reader ("matching", "window-controls", "electron-backend"), so notes fold into
reader-facing headings ("Stalker portals", "Live TV, EPG and M3U"). An unmapped
area lands in "Other changes" rather than failing; add it to the map when it
recurs. Two defaults are deliberately dumb: every non-highlighted fix goes into
the spoiler, and every bullet keeps its full note body. Promoting the fixes
users will notice, compressing bullets to one line and writing the bold
lead-ins is the editorial pass, and the scaffold marks where with `TODO`. Only
the components the post actually uses are imported, so an MDX build never
fails on an unused import.

## Highlight cards

For an imagegen announcement cover, use the reusable
[release cover artwork recipe](../development/release-cover-artwork.md).
It preserves the selected visual direction and exact 0.24 prompt; the
deterministic cards and screenshot requirements below still apply.

`tools/release/highlight-cards.mjs` plans and lays out;
`tools/release/generate-highlight-cards.mjs` renders through sharp. Output is 1200×630 (Open Graph), matching the website
palette in `apps/website/tailwind.config.mjs`.

- One card per highlight, plus a release hero card written as both `hero.png`
  and the `hero.jpg` the blog scaffold's frontmatter references.
- A highlight naming a `screenshot:` gets a framed screenshot strip along the
  bottom; one without gets a typographic layout instead. The frame is opaque
  and painted after the text, so the body's line budget is **derived from the
  space left above it**, never assumed — a fixed count sliced the last line in
  half whenever the headline wrapped to two lines.
- Card filenames come from the note filename, never the screenshot slug: two
  highlights may legitimately share one manifest shot, and naming cards after
  it made the second overwrite the first.

Screenshots come only from the capture script running against the mock servers.
Never publish one taken from a real playlist or account — streams, logos and
metadata are copyrighted, and credentials must never reach a published image.
For the desktop-hosting shot, also build `web-backend:build` and
`web:build-hosted` so Electron can show the server controls. The shot leaves
the server stopped and shows no access code. The parental-lock shot leaves
both PIN fields empty.

For the dashboard and detail showcase, run
`pnpm release:screenshots --cinematic --release v0-25` after the standard
capture. This overlays five screenshot pairs using local original artwork
and a synthetic offline metadata cache. These include a discovery view with
recent additions, recommendations and weekly trends. The default capture keeps enrichment
disabled; the explicit preset accepts only its invalid fixture key and retains
the external-request and personal-database guards. Saved prompts, the interactive
`pnpm demo:cinematic` / `pnpm demo:cinematic:live` launchers and validation commands are in the
[cinematic demo guide](../development/cinematic-demo.md).

`pnpm release:preview:themes` additionally composes the saved dark/light
dashboard captures into a diagonal theme comparison for README or release
previews. It writes lossless PNG/WebP files and source hashes to the release's
`previews/` directory, preserving the captured screenshots and README. This is
a local image-composition command; it starts no app, remote image API or CI job.

The same script also produces the evergreen screenshots of the website guides.
Manifest shots that carry `"group": "guides"` are skipped by a release run and
captured only with `pnpm release:screenshots --group guides`, which publishes
into `apps/website/public/blog/guides/screenshots/` instead of a release folder
(`outputDirectoryFor` in `screenshot-guards.mjs`). Guide shots go through every
guard a release shot does; the add-playlist dialog shots fill the form with the
mock's fictional `marketing` credentials and use a labeled hand-out for the
paste field rather than a `get.php?username=…` link, because G4 rejects
any URL carrying query credentials. The Xtream shot clicks **Test HTTPS and
HTTP** against the plain-`http://` mock, so no HTTPS probe is made, and fails
the run unless the status line reports an active portal; the mock does not
check passwords, so that verdict proves the scenario answered, not that the
password is right. Shots that walk into a Stalker portal
(`open-stalker-live`) make the run start the stalker-mock-server on port 3210
and seed its `marketing-demo` portal as a third source, which is why they are
never part of a release run. That scenario's MAC, `00:1A:79:00:00:07`, is the
one MAC-shaped string G4 accepts (`FICTIONAL_STALKER_MAC`); every other MAC
still fails the frame. The scenario's live channels and logos come from
`@iptvnator/shared/marketing-fixtures`, served by the mock itself, so no
third-party image is ever requested.

Output lands in `dist/release-highlight-cards/v<version>/`, outside version
control — keyed by the exact version, because 0.24.0 and 0.24.1 share a blog
post but not a card set. A run first removes the cards a previous run left in
that directory (only files matching what this tool writes), so a renamed or
dropped highlight cannot leave a stale image waiting to be published. Copying a
card into the website tree is a deliberate manual act.

A release with no `highlight:` notes is not an error: the hero card is still
rendered and the run exits 0. An internal-only release has nothing public to
put on a card and exits 0, first clearing any cards an earlier run of the same
version left behind. An **empty** `.changes/` directory is a different thing
and does fail: it almost always means this step ran after `--consume`, and
reporting that as "internal-only" would hide the one ordering mistake the
pipeline is built to prevent.

## What's new cards

After an update to a new stable minor release the app shows a small card in
the bottom-right corner with up to three novelties, one at a time. Settings >
About keeps the same cards under "What's new". Nothing is downloaded: texts
and pictures ship with the app.

**Writing them.** Notes with a `highlight:` are the candidates. Add one entry
per minor release to `WHATS_NEW_RELEASES`
(`libs/workspace/whats-new/ui/src/lib/whats-new.content.ts`)
and its texts to every locale file under `WHATS_NEW.V<major>_<minor>`. This
can be done as soon as a feature lands: the entry stays hidden until the app's
version reaches it.

- Up to five cards in order of interest. `for` limits a card to
  `app: 'desktop' | 'web'` or to people with an Xtream source; each person
  sees the first three that suit them. The rest are named under "Also in this
  version", together with `alsoKeys`.
- Title up to 45 characters, text up to 120 in English, in plain words: what
  the person can do now, without player or library names.
- `art` names a picture in `whats-new-art.component.html`, built from small
  copies of the app's controls in theme tokens. Use invented source names.
- The maintainer approves the texts before the release.

`whats-new.content.spec.ts` checks the limits and fails on the version bump
when the new minor has no entry. A release with nothing to show gets an entry
with empty lists. Patch releases share the minor's entry.

**When the card shows.** `WhatsNewPanelComponent` (`apps/web/src/app/whats-new`)
loads with the app and only compares the version with
`localStorage.whatsNewSeenVersion`; the rest is a lazy chunk.

- Never in a nightly build, which also leaves the stored version alone.
- Not on a first start. An app without sources counts as one, and the version
  is stored as seen.
- Only on the dashboard and the source list. It steps aside for the mini
  player, an external player, a kids profile and update notices, and returns
  at the same novelty.
- Closing it at any step, "Done" and "All changes" store the version as seen.
  An unclosed card comes back on the next start.

To look at the cards before the release, set `package.json.version` to the
new version locally and remove `whatsNewSeenVersion` from local storage.

## Draft verification

For a large release, add a compact GitHub summary with a link to the full
changelog at the top of the generated version section, followed by a blank
line, `<!-- end-github-summary -->`, and another blank line. Public extraction
uses that summary, leaving room for GitHub's generated PR and contributor
list. If the summary is empty or contains only comments, public extraction falls back to the detailed public
notes and still excludes internal changes. The complete authored notes stay in the committed changelog. Without
the marker, the tag build uses the full public section as usual.

The `v*` tag build creates a **draft** GitHub release.
`pnpm run release:verify:draft` (`tools/release/verify-draft-release.mjs`) is
the gate that runs before a human publishes it. It is strictly read-only: it
never publishes, edits or deletes.

1. **Find the run.** `gh run list` reports what is indexed *right now* — its
   `--limit` caps how many runs come back, it does not wait for one to appear,
   and a tag pushed seconds ago routinely is not indexed yet. The verifier
   polls (10 attempts, 6 s apart) before concluding the tag was never pushed.
2. **Wait for it.** An in-progress run is streamed through
   `gh run watch --exit-status`. A completed run with a non-success conclusion
   fails immediately. A missing `gh` binary and an interrupted watch are
   reported as themselves, not as a build failure — `spawnSync` surfaces both
   as `status: null`.
3. **Check the release.** Draft status, the authored body, and the complete
   asset set below.

The authored-body check compares the release body against the **local
`CHANGELOG.md` section**, not against emptiness. The tag workflow appends
GitHub's generated notes to the authored text (`FULL_BODY` in
`.github/workflows/build-and-make.yaml`), so the body is never empty and an emptiness test could
never fail. An internal-only release, whose public section is legitimately
empty, is reported as such rather than warned about.

An already-published release still gets its asset report — auditing one after
the fact is useful — but **never a success exit**. Reporting a pass for a
pre-publication gate after publication would claim a boundary already crossed.

### Required asset set

The stable release requires 31 assets. When the build matrix
in `.github/workflows/build-and-make.yaml` gains or loses a target, update
`requiredAssetRules()` in the same PR.

| Platform | Assets |
| --- | --- |
| macOS | `-mac-{x64,arm64}.{dmg,zip}` + a `.blockmap` for each (8) |
| Windows | `-windows-x64-setup.exe` + `.blockmap` (2) |
| DEB | `-linux-{amd64,arm64,armv7l}.deb` (3) |
| AppImage | `-linux-{x86_64,arm64,armv7l}.AppImage` and a matching `.AppImage.zsync` for each (6) |
| Snap | `-linux-{amd64,armhf}.snap` (2) |
| RPM | `-linux-x86_64.rpm` (1) |
| Flatpak | `-linux-x86_64.flatpak` (1) |
| Pacman | `-linux-x64.pacman` **or** `-linux-x86_64.pkg.tar.*` (1) |
| Updater metadata | `latest.yml`, `latest-mac.yml`, `latest-linux.yml`, `latest-linux-arm.yml`, `latest-linux-arm64.yml` (5) |
| Source compliance | `linux-frame-copy-runtime-sources.tar.xz` (1) |
| LG webOS TV | `iptvnator-tv-webos-<version>.ipk` (1) |

The webOS IPK comes from the `build-tv-webos` job (`pnpm nx run tv:package`),
unsigned, for Developer Mode or Homebrew Channel installs. The Stable webOS app
and service take their version from the root `package.json`. Master pushes use
the [separate Nightly package](#nightly-homebrew-channel-repository).
Samsung Tizen WGTs require a certificate for the viewer's TV and are built
locally.

Electron Builder has shipped both pacman artifact shapes, so either satisfies
that rule. Rules compare plain strings rather than a regex built from the
version — `requiredAssetRules()` is exported, and escaping an interpolated
value correctly would be a standing trap.

An asset no rule claims is reported as a `NOTE:` and does **not** fail the run:
a new build target should surface for a human to notice, not block a release
until the rules catch up.

## macOS signature and ticket validation

Before signing, `afterPack` replaces the `LC_UUID` of the main executable and
of every `Helper` app, including the network service helper, so macOS can
distinguish IPTVnator from other Electron apps for local network access
([TN3179](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy)).
Each thin arm64 or x64 build uses Electron's original UUID as the UUIDv5
namespace and the bundle ID and CPU type as the name. Packaging fails on an
unsupported or malformed launcher. Compare `dwarfdump --uuid` on the packaged
launcher and helpers with stock Electron for the same architecture. Their UUIDs
must differ.

Nightly and tag builds require strict code-signature verification, Gatekeeper
assessment and a valid stapled ticket. If `stapler validate` reports
`NSURLErrorDomain Code=-1005`, the build retries ticket validation once after
five seconds. A failed retry or any other validation error blocks packaging.

## Linux CI package installation

The Linux packaging dependency step replaces the runner's Ubuntu `mirror+file`
source with the official HTTPS archive, preserving suites, components and signing
keys. This avoids returning to a stalled Azure mirror during index downloads.
APT requests use a 30-second timeout and one retry. The update must succeed for
every source (`--error-on=any`) before installation starts; update and install
have independent five- and ten-minute process limits with a ten-second kill
grace period. Packaging and test gates remain unchanged.

Electron Builder uses the GitHub release asset API for its upstream packaging
tool downloads in CI and keeps its normal archive checksums and cache. The
public download is a fallback when the API is unavailable.
The matrix fetches official Electron distributions through the asset
API and verifies them using the checksums bundled with the installed Electron
package. Electron Builder uses the same checksums when it reads the cache.

## AppImage external-manager metadata

All Linux targets inherit `linux.category` from `electron-builder.json`.
The desktop entry pairs `Video` with its required `AudioVideo` category.

`electron-builder.json` scopes `X-AppImage-Name`, `X-AppImage-Homepage` and
`X-AppImage-UpdateURL` to `appImage.desktop.entry`. The source URL is the
canonical GitHub repository. AppManager 3.8.0 reads these URL fields and can
discover GitHub releases and download complete AppImages. Its architecture
selection recognizes the existing `x86_64`, `arm64` and `armv7l` asset names.
Other Linux package formats do not inherit these AppImage-specific fields.
`extraMetadata.desktopName=iptvnator` preserves the existing window class and
desktop filename. Do not reintroduce a shared `linux.desktop.entry` object:
electron-builder 26.15.7's target merge mutates nested defaults, which would
leak the AppImage URL fields into Snap in the same portable packaging pass.

Electron Builder generates `X-AppImage-Version` from `appInfo.buildVersion`;
do not hardcode it in the desktop entry. `X-AppImage-Arch` is intentionally
omitted: a single runner-wide value would mislabel this multi-architecture
target. Version, preserved desktop defaults and format isolation are checked
through the installed builder in `electron-package-identity.test.mjs`.

All AppImages use Electron Builder's static AppImage toolset `1.0.3`
(`toolsets.appimage` in `electron-builder.json`). The launcher no longer loads
`libfuse.so.2` from the host. Normal mounting still requires access to FUSE.
The toolset places `mksquashfs` at its root and the launchers under `runtimes/`.
Its `runtime-arm32` produces the `armv7l` release asset.

Stable AppImages also support [AppImageUpdate](https://github.com/AppImageCommunity/AppImageUpdate#update-information-overview).
The portable Linux job on official release tags stages a private copy of
the same verified toolset under `RUNNER_TEMP`. Before packaging,
`tools/packaging/appimage-updates.mjs` fills each runtime's empty ELF
`.upd_info` section with
`gh-releases-zsync|4gray|iptvnator|latest|iptvnator-*-linux-<arch>.AppImage.zsync`.
The architecture matches the release filename. `APPIMAGE_TOOLS_PATH` selects
the copy so Electron Builder computes its embedded blockmap and
`latest-linux*.yml` hashes over the correct bytes. Keep the cached runtimes
and finished AppImages unchanged.

The same portable pass builds core22 Snaps. Set `MKSQUASHFS_PATH` to
`/usr/bin/mksquashfs` from the runner's `squashfs-tools` package when staging
AppImage tools. Otherwise Electron Builder's Snap target tries to resolve
its legacy FUSE2 tools under `APPIMAGE_TOOLS_PATH`.

After packaging, the job verifies each embedded source with `readelf` and
uses `zsyncmake` from Ubuntu's `zsync` package to create the three control
files. Each references the adjacent versioned AppImage by filename. Nightly
and test builds omit this stable release source and the control files.
Older AppImages need one manual or built-in update to acquire the source.
Use one updater at a time for a manager-owned installation. Download savings
depend on the blocks shared between releases and the client's range support.

References: [AppImage desktop keys](https://docs.appimage.org/reference/desktop-integration.html),
[AppManager desktop parser](https://github.com/kem-a/AppManager/blob/v3.8.0/src/core/desktop_entry.vala),
[AppManager updater](https://github.com/kem-a/AppManager/blob/v3.8.0/src/core/updater.vala).

## Rolling test drafts

On PRs, `tools/packaging/pr-build-scope.mjs` compares the checked-out merge
with its first parent, including both sides of renames. A PR is packaged only
when it carries the `package-build` label (read live, so adding it and
re-running the scope job is enough). For Electron main/preload/native code,
Electron/native library paths, SQLite, packaging/runtime/release tooling,
dependency manifests, project and TypeScript configuration, and unknown paths
the scope job prints a notice recommending the label; ordinary renderer,
shared-library source, browser-backend and non-desktop app changes do not.
Known local preflight/resource-wrapper changes are exempt, including narrowly
validated local-command and validation-target JSON edits; the shared
[local-tooling scope policy](validation-map.md#fast-validation-before-expensive-pr-checks) describes the
allowed fields and conservative fallback.
An unavailable comparison also recommends it. The scope decision
is summarized in the workflow. Website changes, including mixed PRs, retain
the standalone AppStream check whenever packaging is skipped.

Labeled PRs lint affected projects and typecheck web/Electron entry points in
the scope job before allocating packaging runners. Packaging stays independent
of CI's workflow-level cancellation so a new push cannot interrupt a rolling
draft update. Its existing build-job cancellation and release serialization
remain in place. This duplicates the short preflight only for packaging PRs.

Nightly pushes and release tags retain their existing triggers and full matrix.
To request all packages for any branch, run
`gh workflow run build-and-make.yaml --ref <branch>`; the manual run packages
the selected branch and uses its existing `test-<branch>` draft, not the PR
merge tree or `test-pr-<n>` draft. It does not require a packaging-related diff.

The standalone website check builds the site with offline release data and checks the
four nonempty PNG files at their published paths. Every Linux packaging
profile performs the same screenshot check and validates the AppStream XML
and packaged metadata. The builder metadata target writes the Flatpak AppStream
file to `dist/packaging`. Its first release uses the package version and the
date from the release index or nightly version. For other development builds,
the date of the latest indexed release supplies a reproducible base date.
Linux CI validates that generated file after packaging.

Every non-fork PR build publishes its artifacts to a rolling **draft** release
tagged `test-pr-<n>`; a non-PR, non-tag build (a dispatch on a branch) uses
`test-<branch>`, the shape master pushes used before the nightly channel took
over. The tag is stable per PR, so the draft is updated in place and a PR has
at most one. If the label is removed, already running packages
can finish. The release job checks that the PR is open at the built head
before pruning or uploading, so an older draft can remain until the PR
closes. Its title and body identify the packaged commit.

`cleanup-pr-draft.yml` deletes a PR's draft when the PR closes. That event is
the fast path, not a guarantee: GitHub does not run a `pull_request: closed`
workflow when the head ref is already gone at event time, which is what
Dependabot does when it supersedes one of its own PRs — 15 drafts were
orphaned that way before this was noticed. A daily scheduled sweep in the same
workflow (also runnable with `gh workflow run cleanup-pr-draft.yml`) therefore
lists every `test-pr-<n>` draft, asks GitHub for that PR's live state, and
deletes the draft only when the PR is closed; anything else — an open PR, a
lookup failure, a `test-<branch>` draft — is left alone.

## Nightly channel

Pushes to `master` of `4gray/iptvnator` that pass the workflow's path filters
start a nightly run. The workflow `build-and-make.yaml` builds the matrix and
publishes its artifacts as a **prerelease of `4gray/iptvnator-nightly`** instead
of the rolling `test-master` draft: a draft is invisible to anyone without write access and
to electron-updater, while a published prerelease is what the desktop app's
**Nightly** update channel installs. PR builds keep their `test-pr-<n>`
drafts; tag builds are unaffected.

Nightly runs share one workflow concurrency group without cancellation. A
nightly in progress always finishes and publishes; while it runs GitHub keeps
only the newest pending master push, so a burst of merges produces one build of
the latest commit instead of one per merge. The release notes still list every
master commit since the previous nightly.

**Version.** Each build job rewrites the `package.json` version before the
frontend and backend builds and before electron-builder reads it
(`tools/release/nightly-version.mjs --apply`):

```
0.23.0  →  0.23.1-nightly.20260915.1234
           └ next patch ┘ └ commit date ┘ └ run number ┘
```

- Greater than the released `0.23.0`, so a stable user who switches channels
  is offered it; smaller than `0.23.1` and `0.24.0`, so the next stable
  release is offered to nightly users on either channel.
- The run number only grows, so nightlies order correctly within a day.
- The same `--apply` sets `publish[0].channel: nightly` in
  `electron-builder.json`, which names the updater metadata
  `nightly-mac.yml`, `nightly.yml`, `nightly-linux.yml`. electron-builder does
  not derive that name from the prerelease tag for the GitHub provider (the
  first nightly run produced `latest-*.yml` and the publish step refused
  it). The artifact upload globs and the macOS metadata merge accept both
  names.
- The root `package.json` is an Nx `sharedGlobals` input, so the rewritten
  version reaches the `web` and `electron-backend` bundles (which embed it)
  instead of a cache hit built from the released version.
- The base is the version in `package.json`. The patch is bumped only when
  `v<base>` already exists on origin. A release cut commits the bump before
  (or together with) its tag, and while that tag is missing the base is the
  UPCOMING release, so the nightly keeps its patch
  (`0.23.1` untagged → `0.23.1-nightly.<date>.<run>`): still above every
  earlier nightly, still below the imminent `0.23.1`, so nightly users are
  offered that release instead of skipping it.
- The version is computed once, in the leading `nightly-version` job, and
  handed to every build job as `--version` — a tag pushed while the matrix
  runs cannot give one run two different versions. The release job reads
  the same output to name the tag `v<version>`.

**Publication** (steps at the end of the `create-release` job):

1. `NIGHTLY_RELEASE_TOKEN` — a fine-grained PAT with *Contents: read/write*
   on `4gray/iptvnator-nightly` — is required. Without it the run only warns;
   `GITHUB_TOKEN` cannot write to another repository. The nightly repository
   needs one commit on its default branch, because `gh release create`
   creates the release tag there.
2. The notes list the master commits since the previous nightly. That
   nightly's source commit is read back from the `<!-- iptvnator-commit: … -->`
   marker its own notes carry, then `compare` on the main repository (with
   `GITHUB_TOKEN`) lists the range. A missing marker or a rewritten history
   only drops the list.
3. The release is created as a draft, assets are uploaded, then it is
   published in one edit, so electron-updater never sees a release whose
   channel file is still missing. Missing `nightly-mac.yml`,
   `nightly.yml` or `nightly-linux.yml` fails the step instead. A published
   release is never deleted by a re-run: re-running after a successful
   publish is a no-op, and only a draft left behind by a failed run is
   replaced.
4. Build and release job concurrency groups are shared across pushes to the
   same ref.
   [GitHub can replace a pending job](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency#example-using-concurrency-and-the-default-behavior)
   when another job enters the same group, even with
   `cancel-in-progress: false`. A superseded run can miss publication. The
   next successfully published descendant includes its changes.
   The release job is serialized per ref, but two master runs can finish out
   of order. The publish step drops a nightly older than the newest feed entry.
5. Only the newest `NIGHTLY_KEEP_RELEASES` (20) nightlies are kept; older
   ones are deleted together with their tags.

**In the app.** `Settings.updateChannel` (`stable` / `nightly`, default
`stable`) is a normal renderer setting mirrored into the main-process config
by `SETTINGS_UPDATE` (`APP_UPDATE_CHANNEL`), because the startup check runs
before the renderer exists. `AppUpdateService` creates and configures the
updater with its first check, download or install, so electron-updater is not
evaluated while the window loads
([startup work](performance-journeys.md#startup-work-before-the-first-card)).
It re-points electron-updater on every check (`app-update-feed.ts`): the GitHub feed URL of the channel's
repository, `allowPrerelease` only for nightly, the channel name (`nightly`,
or the explicit `latest` for stable — the setter refuses `null` once set),
and `allowDowngrade = false` reset afterwards, since assigning a channel
silently enables downgrades and the constructor enables prereleases for any
prerelease build. Release notes and the manual-install fallback (Linux
without AppImage) read the channel's release list; notes for a nightly
version always come from the nightly repository, so a nightly build on the
stable channel still shows its own notes. `AppUpdateReleaseCatalogs`
(`app-update-release-notes.ts`) owns one catalog per channel and both reads
the updater performs on them (release notes with paging, newest release for
the manual-install fallback); the service only delegates. Each catalog is a
snapshot of the GitHub release list kept for the whole process, so `findIndex` reloads it
once when a version is missing from a fully paged list — the updater had
offered a nightly published after the catalog was first read, and "What's
new" answered "not found" for it — and `handleUpdateAvailable` drops every
catalog, since a newly found release proves the snapshots stale. Readers
of one catalog are serialized through `runExclusive` (both
`getReleaseNotes` and the manual-update check): a read dereferences an
index into `releases` after awaiting further pages, and that reload
rebuilds the array, so two overlapping readers must never interleave. The
not-found rejection carries the shared
`APP_UPDATE_RELEASE_NOTES_NOT_FOUND_MARKER` text: `ipcRenderer.invoke`
strips custom properties off rejections, so the dialog recognises the case
by that text, shows localized copy with the version, and links to the
channel's release list (`appUpdateReleasesListUrl`) instead of printing the
IPC wrapper; every other failure keeps its underlying reason under a
localized headline.

The About section keeps the select honest about that Save boundary. The
status block carries a badge naming the channel the verdict describes
(`status.verdictChannel`, see below), and while the select shows a channel
other than the saved one (`status.channel`) the
verdict is dimmed, a hint names both channels, and the plain "Check again"
button is replaced by a primary "Save and check for <channel> updates"
button that submits the settings form
(`SettingsAboutSectionComponent.saveAndCheckForAppUpdate` →
`SettingsComponent.onSubmit()`). No renderer-side check follows: the saved
channel reaches `persistAppUpdateChannel`, whose change listener calls
`AppUpdateService.setChannel`, which checks the saved channel. If a check is
already running, it finishes before the service checks the latest saved
channel. The service skips superseded availability results. The main process
also accepts one install request at a time and releases that guard on failure. A
download in flight or finished belongs to the previous channel and is kept
by `setChannel`, so in those states the plain check stays and only the hint
is shown. Because that kept download outlives the channel it was found on,
every check stamps `status.verdictChannel` with the channel it ran on and
`setChannel` leaves it alone: the badge names `verdictChannel`, not
`channel`, and while the two differ a hint says the shown update came from
the other channel and the saved one has not been checked yet. Checking the unsaved channel without saving was rejected on
purpose: the updater would then offer a download for a channel that is not
persisted.

Switching is forward-only on purpose: a nightly build stays installed until
a newer stable release exists, because a downgrade could land on a release
that does not understand the database schema a nightly migration already
applied. Nightly users therefore accept that everything merged into master
is de facto shipped — a migration on master can only be followed by another
migration, never reworked.

## After verification

Publishing the GitHub release is manual. That publication automatically
verifies its Snap assets and uploads them to `edge`; installed-Snap smoke and
candidate/stable promotion remain manual (see
`tools/packaging/validate-snap-release-boundary.mjs`). Keep the blog post a
draft during artifact verification. After the release is public and its assets
are verified, publish the blog and advance
`apps/website/released-version.json` to that published version in the same
follow-up commit. Run `WEBSITE_SKIP_RELEASE_FETCH=1 pnpm nx test website --skip-nx-cache`,
compare the generated download links with the public release assets, and
verify the website deployment. The fallback pin must never follow the
development/nightly version in the root `package.json`.

If a Store upload fails after publication, run `publish-snap.yaml` from
`master` with its `tag` input set to the existing public stable tag, for example
`gh workflow run publish-snap.yaml --ref master -f tag=v0.24.0`. The workflow
resolves the public release through the API, rejects drafts/prereleases and
invalid tags, and repeats the full released-tooling, asset and source-archive
verification before uploading to `edge`. Do not move the release tag, rebuild
its assets or republish the GitHub release to retry a Store upload.

Snapcraft extracts metadata into a temporary sibling of the input `.snap`.
The publisher therefore gives it root-owned read-only hard links in a separate
root-owned sticky directory. Temporary siblings are writable, while the sticky
bit prevents the unprivileged uploader from replacing the root-owned inputs.
The original verified snapshot stays sealed; upload filenames are enumerated
only from that snapshot, never from the writable scratch directory.

### Nightly Homebrew Channel repository

On master pushes the TV job receives `TV_NIGHTLY_VERSION` from the same
`nightly-version` job as desktop. It builds `IPTVnator TV Nightly` with ID
`com.iptvnator.tv.nightly` and the matching `.service`. The numeric webOS
version uses the major, minor and workflow run number. For example,
`0.26.1-nightly.20261201.1234` produces `com.iptvnator.tv.nightly_0.26.1234_all.ipk`.
Settings > About also shows the full nightly version and Git revision.

The TV job also builds **IPTVnator TV Nightly Server Client** with the same
numeric version, `TV_NIGHTLY_SERVER_CLIENT=1`, app ID
`com.iptvnator.tv.nightly.serverclient`, a matching private service and the
`database.operation` permission. Nightly publication requires exactly these
two version-matched IPKs. Stable packaging is unchanged. After publication
`refresh-nightly-pages` dispatches `deploy-website.yml` on `master`, even if
cleanup of old releases subsequently fails.
Every Pages deploy regenerates [Nightly](https://4gray.github.io/iptvnator/webos/nightly/repo.json)
and Stable together. After the first Nightly Server Client release, it also
generates the [Nightly Server Client feed](https://4gray.github.io/iptvnator/webos/nightly-serverclient/repo.json).
If the newest nightly lacks a previously published variant, generation fails
instead of offering an older package. The generator selects the highest numeric published
nightly tag in `4gray/iptvnator-nightly` and checks the IPK digest, ID and
version. Before the first separate package is published, older nightlies
using the Stable ID are excluded. Nightly asset links expire when their
release is pruned. Refresh Homebrew Channel to load a current link.

### Stable Homebrew Channel repository

When a stable release is published, `refresh-stable-pages.yml` dispatches
`deploy-website.yml` on `master`, the branch allowed by the Pages environment.
Every site deployment regenerates [the catalog](https://4gray.github.io/iptvnator/webos/repo.json)
after the cached website build. It follows GitHub's latest published stable
release so re-running an older workflow cannot select an old tag.

`tools/release/webos-repository.mjs` checks the release asset's SHA-256 and
reads the icon and app metadata from the IPK. The versioned GitHub Releases
link keeps cached catalogs usable after a site deployment. The catalog advertises the
installed version (0.1.25 for the historical v0.26.0 IPK, the release version
thereafter). Missing or mismatched assets stop deployment before upload and
leave the live site intact. Check the Pages run after publication. To retry,
run `gh workflow run deploy-website.yml --ref master` and verify the catalog,
icon and package URLs once deployment completes.

## Validation

```bash
pnpm run release:notes:validate   # every note parses and satisfies the schema
pnpm nx run release-tools:test    # the tooling's own unit tests
pnpm nx run release-tools:lint
```

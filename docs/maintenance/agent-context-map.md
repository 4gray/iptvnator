# Agent context map

Read the row for your task before editing. For a cross-domain change, read each
affected contract. This is navigation, not a request to load every linked file.
Common constraints remain in [AGENTS.md](../../AGENTS.md); Claude imports it.
Repository skill frontmatter defines triggers. If your client does not discover
a listed skill automatically, read its SKILL.md directly. Optional global tools
are not prerequisites for reading repository contracts.

## Development and maintenance

| Area / code ownership | Canonical documents | Repository skill |
| --- | --- | --- |
| Bootstrap, project placement, dependencies, aliases and lint configuration; root Nx config and project-local project.json files | [Nx boundaries](../architecture/nx-workspace-boundaries.md), [security overrides](../architecture/dependency-security-overrides.md) | [Nx architecture](../../.agents/skills/iptvnator-nx-architecture/SKILL.md) |
| Angular conventions; docs and skills maintenance; local review before a pull request | [Agent workflow](../development/agent-workflow.md) | Use the area's skill below |
| GitHub backlog review, release coverage and recurring issue triage | [Issue triage](../development/agent-workflow.md#issue-triage) | [Issue triage](../../.agents/skills/issue-triage/SKILL.md) |
| Unit, E2E, lint and coverage; `tools/coverage`, `tools/typecheck` | [Validation map](../architecture/validation-map.md) | Use the area's validation section |
| Performance journeys, counters, benchmark probes and the CI ratchet; `apps/electron-backend-e2e/src/journeys`, `apps/electron-backend-e2e/src/performance`, `tools/performance` | [Performance journeys](../architecture/performance-journeys.md) | Read the contract directly |
| Zoneless change detection, `ChangeDetectionStrategy.Eager` components, `NgZone` usage | [Zoneless migration](../architecture/zoneless-migration.md) | Read the checklist directly |
| Electron entry/events/preload and CDP; `apps/electron-backend` | [Debugging and trace flags](../development/electron-debugging.md), [Electron security](../architecture/electron-security.md) | Use the available global electron skill for automation |
| Releases, notes, screenshots, native assets, Linux manager metadata; `tools/release` | [Release pipeline](../architecture/release-pipeline.md), [note format](../../.changes/README.md) | [Release notes](../../.agents/skills/release-notes/SKILL.md), [release cut](../../.agents/skills/release-cut/SKILL.md) |

## Data, sources and networking

| Area / code ownership | Required contracts | Repository skill |
| --- | --- | --- |
| SQLite schema/startup; `libs/shared/database`; Electron DB events/workers/operations | [DB worker](../architecture/sqlite-db-worker.md), [migration ownership and tests](../../libs/shared/database/README.md) | [SQLite worker](../../.agents/skills/iptvnator-sqlite-db-worker/SKILL.md) |
| M3U import/state/player, XMLTV, source lifecycle, startup readiness and OS file opening; `libs/m3u-state`, `libs/playlist`, `libs/epg` | [M3U module](../architecture/m3u-playlist-module.md), [adding sources across layers](../development/agent-workflow.md#adding-behavior-across-layers) | Read both contracts when adding a source |
| Xtream API/store/data sources and routed views; `libs/portal/xtream` | [Xtream compatibility](../architecture/xtream-portal-compatibility.md), [category management](../architecture/category-management.md), [detail navigation](../architecture/portal-detail-navigation.md) | [Xtream](../../.agents/skills/xtream-electron/SKILL.md) |
| Hiding single live channels, channel editor; `libs/portal/channel-editor`, `libs/shared/interfaces/src/lib/channel-visibility` | [Channel visibility](../architecture/channel-visibility.md) | Read the provider contract for source-specific identity |
| Stalker/Ministra protocol, identity, sessions and routed views; `libs/portal/stalker` | [Stalker portal](../architecture/stalker-portal.md), [Stalker EPG](../architecture/stalker-epg.md) for EPG work, [store API baseline](../architecture/stalker-store-api-baseline.md) for store API changes | [Stalker](../../.agents/skills/stalker-portal/SKILL.md) |
| Browser runtime, HTTP proxies, redirects and backend networking; `apps/web-backend`, `libs/shared/host-health` | [PWA/self-hosting](../architecture/pwa-self-hosted.md), [connectivity guard](../architecture/host-connectivity-guard.md), [Electron security](../architecture/electron-security.md) for desktop boundary changes | Read the affected runtime contract |
| Desktop proxy setting; `apps/electron-backend/src/app/services/proxy-config.ts`, `apps/electron-backend/src/app/util/validated-proxy.ts` | [Desktop proxy](../architecture/desktop-proxy.md), [Electron security](../architecture/electron-security.md) | Pass new Node request sites through the validated request layer |
| Fire TV / Android TV shell: loopback server with the Java port of the web backend, remote-control layer `tv-shell/android/app/src/main/assets/tvshell/tv.js`, APK workflow; `tv-shell`, `.github/workflows/build-tv-shell-apk.yml` | [TV shell README](../../tv-shell/README.md) | Read the [local agent instructions](../../tv-shell/AGENTS.md) for startup and validation |
| Source health and selective cleanup; portal shared data access | [Desktop source health](../architecture/m3u-playlist-module.md#desktop-source-health), [subscription expiry](../architecture/workspace-dashboard.md#source-subscription-expiry) | Read the affected provider skill |
| Backup and restore; playlist persistence | [Backup/restore](../architecture/playlist-backup-restore.md), [database migrations](../../libs/shared/database/README.md) | Read the affected persistence skill |

## Playback, navigation and UI

| Area / code ownership | Required contracts | Repository skill |
| --- | --- | --- |
| Product audience, priority and interaction context | [Primary Electron/PWA player](../../apps/web/PRODUCT.md), [secondary experimental TV client](../../apps/tv/PRODUCT.md), [secondary desktop web remote](../../apps/remote-control-web/PRODUCT.md); detailed behavior remains in the subsystem contracts below | Use Impeccable when available for product/design context work |
| Web engines, controls, tracks, PiP, radio and display sleep; `libs/ui/playback` | [Player controls](../architecture/player-controls-contract.md), [inline playback/diagnostics/recovery](../architecture/embedded-inline-playback.md) | Read the contract directly |
| Embedded MPV, platform engines, addon, pinned runtime and packaging; Electron native services, `tools/embedded-mpv` | [Native MPV](../architecture/embedded-mpv-native.md), [runtime build and licensing](../../tools/embedded-mpv/README.md) | Read the contract directly |
| Live panels, keyboard focus, grid/layout conventions; shared UI and portal views | [Design system summary](../../apps/web/DESIGN.md), [UI guidelines](../architecture/iptvnator-ui-guidelines.md), [detail navigation](../architecture/portal-detail-navigation.md) | [UI design](../../.agents/skills/iptvnator-ui-design/SKILL.md), [theme/style](../../.agents/skills/iptvnator-theme-style/SKILL.md) |
| Rendering cost of UI: `backdrop-filter`, `filter`, `will-change`, `isolation`, transform/opacity animations, rounded or path-clipped scrollers; tile memory | [Compositing budget](../architecture/performance-journeys.md#compositing-budget), [workspace shell](../architecture/workspace-shell.md#content-surface-corner) | [Theme/style](../../.agents/skills/iptvnator-theme-style/SKILL.md) |
| Workspace routes, title bar, switcher, collections and dashboard; `libs/workspace` | [Workspace shell](../architecture/workspace-shell.md), [dashboard](../architecture/workspace-dashboard.md), [collection/detail navigation](../architecture/portal-detail-navigation.md) | UI/theme skills for visible changes |
| Desktop couch mode (remote-control navigation), `apps/web/src/app/couch-mode`, desktop layout of the TV shell's remote layer | [Couch mode](../architecture/couch-mode.md) | UI skill for visible changes |
| Remote control, playback queue, channel return and shortcuts; `libs/ui/remote-control`, `apps/remote-control-web` | [Remote control](../architecture/remote-control.md) | Provider skill when queue ownership changes |
| Parental lock: PIN, per-category locks, worker-side filtering; `libs/services/src/lib/parental-lock`, category/group dialogs, `apps/electron-backend/src/app/database/parental-lock-state.ts` | [Parental lock](../architecture/parental-lock.md), affected provider contract | Read the affected provider skill |
| Downloads, offline details, catch-up and file availability; `libs/portal/downloads` | [Download manager](../architecture/download-manager.md), provider contract for URL resolution; visible changes also follow the [UI guidelines' Downloads section](../architecture/iptvnator-ui-guidelines.md#downloads) | Affected provider skill; [UI design](../../.agents/skills/iptvnator-ui-design/SKILL.md) for visible changes |
| VOD source discovery, factual metadata and failover; `libs/portal/shared/data-access` | [VOD multi-source](../architecture/vod-multi-source.md) | [Xtream](../../.agents/skills/xtream-electron/SKILL.md) |
| Settings → Labs registry, lab requirements and the Explore lab; `libs/shared/interfaces/src/lib/labs-settings.ts`, `libs/shared/tmdb-runtime/src/lib/explore`, `libs/ui/shared-portals/src/lib/explore-view` | [Labs and Explore](../architecture/labs.md), [TMDB contracts](../architecture/tmdb-metadata-enrichment.md) | UI skill for rendering changes |
| Live subtitles with translation (lab): Media Source tap, audio pipeline, engine protocol, live hold, the engine itself; `libs/playback/util/src/lib/live-subtitles`, `libs/ui/playback/src/lib/live-subtitles`, `tools/live-subtitles-engine` | [Live subtitles](../architecture/live-subtitles.md), [Labs](../architecture/labs.md), [controls contract](../architecture/player-controls-contract.md) | UI skill for visible changes |
| TMDB enrichment, artwork, actors and recommendations; `libs/shared/tmdb`, `libs/shared/tmdb-runtime/src/lib` | [TMDB contracts](../architecture/tmdb-metadata-enrichment.md), [dashboard](../architecture/workspace-dashboard.md) | UI skill for rendering changes |
| Timezones, catch-up formatting and EPG display offsets | [Date handling](../architecture/date-handling.md), [Xtream compatibility](../architecture/xtream-portal-compatibility.md), [M3U EPG](../architecture/m3u-playlist-module.md) | Affected provider skill |
| TV app, live channel drawer/expanded and multi-channel guides, sorted/windowed catalogs, typed favorites, resume artwork, phone settings, provider clients and gateways (home server, webOS service, direct), native video, IndexedDB and stored catalogs, list sync status, Diagnostics log, webOS IPK and Samsung Tizen WGT; `apps/tv`, `apps/tv-setup`, `apps/tv-webos-service`, `libs/tv`, `apps/tv-e2e`, `apps/web-backend/src/app/tv-setup` | [TV architecture](../architecture/tv-application.md), [TV development](../development/tv-development.md), [Tizen device acceptance](../development/tv-tizen-validation.md) | Nx architecture and affected provider skills |
| Website, blog and download pages; `apps/website` | [Website README](../../apps/website/README.md) | Use an available website skill |
| Product README, screenshots, installation and user reference | [Root README](../../README.md), [gallery](../screenshots.md), [features](../features.md), [installation](../installation.md), [troubleshooting](../troubleshooting.md), [shortcuts](../keyboard-shortcuts.md) | Keep the README as a short entry point |
| Local development setup and diagnostic commands | [Build and develop](../development/README.md), [Electron debugging](../development/electron-debugging.md) | Retain platform limits when moving guidance |
| Mock servers and fictional release fixtures; `apps/stalker-mock-server`, `apps/xtream-mock-server` | [Stalker mock](../architecture/stalker-mock-server.md), [Xtream mock](../architecture/xtream-mock-server.md), [release screenshot contract](../architecture/release-pipeline.md) | Release-cut for release captures |

## Maintenance rules

Keep unique behavior contracts in the authoritative document, procedures in a
skill or development guide, and universal constraints in AGENTS.md. Update this
map when ownership or a canonical destination changes. Preserve release skill
mirrors; do not create extra copies of other contracts for individual agents.
Use normal Markdown links for document destinations so `pnpm run agents:validate`
can check them. Do not add root imports for the linked documents.

The [migration ledger](agent-guidance-migration.md) explains how the original
root instructions were accounted for. It is historical audit evidence, not
another source of current runtime policy or required task context.

# workspace-settings-feature

The Settings screen (all sections, facades and the settings search registry). The app loads it lazily from the `workspace/settings/:section` route; nothing in apps/web imports it statically. Build-only values (commit, service worker) arrive through `APP_BUILD_INFO` from `@iptvnator/workspace/runtime/data-access`.

# workspace-settings-feature

The Settings screen (all sections, facades and the settings search registry). The app loads it lazily from the `workspace/settings/:section` route; nothing in apps/web imports it statically. Build-only values (commit, service worker) arrive through `APP_BUILD_INFO` from `@iptvnator/workspace/runtime/data-access`.

## Latest version check

`SettingsAppVersionService` asks GitHub for `/releases/latest` (one release, not the whole list) and shows its `name`, or `tag_name` when the name is empty. A release whose name marks it as a pre-release gives no version. The root service keeps a successful answer for 10 minutes, so opening Settings again does not send another request; failures are never kept. Temporary kill switch: `localStorage['app-version:latest-release'] = 'off'` reads the full list on every check again (remove by 0.29.0).

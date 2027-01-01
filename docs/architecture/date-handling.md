# Date Handling

## Rules

- Use native `Date`, ISO strings, and epoch timestamps as the stored/runtime values.
- Use `date-fns` for parsing, arithmetic, and normalization logic.
- Use Angular `DatePipe` in templates when the value is already a `Date`, ISO string, or epoch timestamp.
- Use cached `Intl.DateTimeFormat` helpers in TypeScript-only formatting paths where Angular pipes are not available.
- Do not add new `moment` usage. The app no longer depends on it.

## Locale Strategy

- Date display should follow the user-selected app language from `TranslateService`.
- The startup hint in `localStorage` is a mirror of saved settings, not their source of truth. `AppDateLocaleService.use()` updates it synchronously when requested, before awaiting locale data, including immediately after a settings save. An older overlapping request cannot overwrite the latest language or its hint. Storage failures do not prevent switching language.
- When a template renders localized month or weekday names, pass the normalized app locale explicitly to `DatePipe`.
- Angular locale data is loaded lazily per language by `registerAppDateLocale()` in [libs/workspace/runtime/data-access/src/lib/app-date-locales.ts](/libs/workspace/runtime/data-access/src/lib/app-date-locales.ts): `main.ts` awaits the initial language's data before bootstrapping, and every `TranslateService.use()` call site registers the data first (through `AppDateLocaleService`), because the switch re-renders dates with the new locale and a locale without data throws. Angular already supplies English data. The loader table is also lazy and is fetched only for a non-English locale. `AppDateLocaleService.use()` applies only the language requested last when switches overlap, and a locale whose chunk fails to load falls back to English formatting under that locale id until a later call loads it.
- App language aliases are normalized in [libs/ui/pipes/src/lib/date-format.util.ts](/libs/ui/pipes/src/lib/date-format.util.ts):
    - `ary` -> `ar-MA`
    - `by` -> `be`
    - `zhtw` -> `zh-Hant`
    - legacy `pt` -> `pt-BR`
    - `pt-PT` and `pt-BR` retain their regional data (Angular `pt-PT` and `pt` respectively).

## Parsing Boundaries

- Normalize provider-specific or legacy date strings to ISO as early as possible.
- Keep optional epoch fields such as `startTimestamp` and `stopTimestamp` when the provider already supplies them.
- Avoid new non-standard `Date.parse(...)` usage for provider formats; prefer explicit `date-fns` parsing when the input is not ISO.
- Xtream `added` / `last_modified` values are provider-supplied epoch fields.
  Normalize them through `toXtreamRecentlyAddedTimestamp()` /
  `toXtreamRecentlyAddedEpochSeconds()` from `@iptvnator/shared/interfaces`
  before ranking or storing recently-added content. Values more than 24 hours
  in the future are treated as invalid so provider placeholders such as
  `2030-01-01` cannot permanently pin the top of recently-added rails.
  Recently-added ranking uses `added` before `last_modified` for live/VOD
  content and `last_modified` before `added` for series. The VOD/live fallback
  is intentional for providers that omit `added` but still expose a valid
  `last_modified` epoch. Legacy cached millisecond epochs in `content.added`
  are migrated to epoch seconds during database startup so indexed dashboard
  queries can continue to compare and sort text timestamps directly.

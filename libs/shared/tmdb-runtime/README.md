# shared-tmdb-runtime

Angular TMDB services for the renderer: API access, the metadata cache,
enrichment, manual and automatic matching, discover, person and trending
lookups, and the pure merge helpers behind `@iptvnator/shared/tmdb-runtime/merge`.

The framework-free TMDB core lives in `@iptvnator/shared/tmdb`. This library
reads the opt-in, API key and language from `SettingsStore` in
`@iptvnator/services`; `services` must not import from here.

Run its tests with `pnpm nx test shared-tmdb-runtime`.

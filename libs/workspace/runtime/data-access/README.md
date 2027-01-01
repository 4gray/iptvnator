# workspace-runtime-data-access

App-wide runtime services of the web shell: profiles runtime, favorites,
history and activity sync runtimes with their adapters, settings storage,
and the PWA/app update services.

They used to live in `apps/web/src/app/services`. Keeping them in a library
lets feature libraries such as Settings import them without reaching into the
app.

`@iptvnator/workspace/runtime/data-access/testing` exports the synthetic
profile fixtures shared by app and library specs.

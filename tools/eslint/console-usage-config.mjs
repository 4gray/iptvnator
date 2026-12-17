/**
 * Single source of truth for where raw `console.*` is allowed.
 *
 * Both eslint.config.mjs (which enforces `no-console`) and
 * check-console-usage.mjs (which ratchets the files that predate the rule)
 * import from here, so the editor, CI lint and the ratchet agree on scope.
 *
 * Production code logs through `createLogger(scope)` from
 * `@iptvnator/shared/logging`, which redacts credentials, tokens and portal
 * identifiers before anything reaches the console (see
 * docs/architecture/electron-security.md).
 */

/** Production TypeScript under these roots is held to the rule. */
export const CONSOLE_SCAN_ROOTS = ['apps', 'libs'];

/**
 * Files that may call `console.*` directly:
 * - the logger implementations themselves, which are the one place allowed to
 *   write to the console after redaction;
 * - the opt-in Electron trace sink (debug-trace.ts), which redacts its own
 *   payloads and whose `[IPTVnator Trace]` lines E2E and CDP tooling parse;
 * - dev and test tooling that is never shipped to users (mock servers, the
 *   marketing website build, test-only database helpers, shared test utils,
 *   spec harnesses).
 * Specs and E2E files are excluded separately through TEST_FILE_GLOBS.
 */
export const CONSOLE_ALLOWED_GLOBS = [
    'libs/shared/logging/src/lib/logger.ts',
    'libs/portal/shared/util/src/lib/logger.ts',
    'apps/electron-backend/src/app/util/epg-logger.ts',
    'apps/electron-backend/src/app/services/debug-trace.ts',
    'libs/shared/interfaces/src/lib/dev-logger.util.ts',
    'apps/*-mock-server/**',
    'apps/electron-backend/src/app/database/operations/testing/**',
    'libs/shared/testing/**',
    'libs/shared/database/src/lib/testing/**',
    '**/*.harness.ts',
    'apps/website/**',
];

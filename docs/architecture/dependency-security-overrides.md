# Dependency Security Overrides

Transitive security fixes belong in `pnpm.overrides` when a parent still resolves
an affected version. Prefer upgrading a direct parent when it already ships the
fix. An override uses a pinned-source selector so it stops applying visibly when
the parent moves to a different resolution:

```json
"fast-uri@3.1.0": "3.1.9"
```

## Compatibility contract

**New overrides must stay inside the range their parent declares.** pnpm does
not enforce that range after applying an override. Inspect the published parent
manifest before changing a target:

```bash
npm view <parent>@<version> dependencies optionalDependencies --json
```

Keep the existing major-version exceptions visible: `serialize-javascript`
6.0.2 is already overridden to 7.x, and `uuid` 8.3.2 to 11.1.1. Security
maintenance raises the former from the previously installed 7.1.0 to 7.1.3;
it does not introduce another major transition. Preserve webpack/package
validation when changing these exceptions.

Do not move `@xmldom/xmldom` to 0.9.x, `fast-uri` to 4.x, or `js-yaml` to
5.x while their parents require 0.8.x, 3.x and 4.x respectively.
The previous `smol-toml` exception for Nx's exact 1.6.1 pin is retired: Nx
23.3.1 itself pins 1.9.0, and the remaining Astro helpers accept `^1.6.0`.

## January 2027 maintenance

The workspace `node-gyp` 13.2.0 accepts `tar ^8.0.2` for native build
headers. Its lockfile resolution moves from 8.2.3 to
[8.2.5](https://github.com/isaacs/node-tar/releases/tag/v8.2.5) for stricter
archive parsing and directory tracking. No override is needed.

On January 2 all 38 open Dependabot alerts were development dependencies.
The [three archive consumers](#archive-tooling-reviewed-on-2026-12-30)
account for 29 alerts on the same tar 7.5.24 copy, including 17 high severity.
The workspace update does not close those alerts. The packaging test
checks the lockfile for additional tar 7 consumers, including optional tools,
and still resolves tar from each installed tool. Remove a consumer from the
allowlist as soon as its dependency moves to the fixed branch.

Check two behaviors before migrating those consumers to
[tar 8](https://github.com/isaacs/node-tar#migration-from-version-7).
Node-gyp 12 pipes headers into a writable extractor. Version 13 passes
the stream as `input` and drains it for checksum verification. The webOS
CLI changes file permissions in a creation filter. On Windows tar 8 gives
that filter a copy of the metadata. Verify the modes in the resulting IPK.

The other nine alerts are in the following build and test paths.

- Five affect `glob` and `minimatch`. Electron Builder reads repository
  patterns, the ASAR verifier reads archive entries and webOS uses rimraf
  on temporary directories without globbing. Jest and test-exclude also
  keep older versions in the graph.
- Four affect `domutils` and `css-what`. The TV build leaves the Preact
  prerender plugin disabled. The website does not enable Astro's experimental
  SVG optimizer. Recheck both before enabling either feature.

The optional desktop Cloudflare setup CLI has a separate npm lockfile under
`tools/packaging/cloudflare-cli`. Its one approved exception to the parent
range rule replaces Miniflare 5.20261217.1's exact `ws` 8.23.1 pin with
[`ws` 8.23.4](https://github.com/advisories/GHSA-8862-65x6-997w). Both
versions in the override selector are exact. Remove the exception and its
pin check when Miniflare declares a fixed version. Verify the restored
package from Miniflare's directory after bundling with `npm ci`.

The desktop updater reads release metadata with `js-yaml`. Its
[`4.3.3` security update](https://github.com/advisories/GHSA-2xrw-5p2q-h55j)
fits all seven 4.x consumers, including `electron-updater` (`^4.1.0`) and
`@eslint/eslintrc` (`^4.3.2`). One selector for the previous 4.3.2 resolution
replaces the two older selectors. The packaging test resolves the parser
from the updater itself. Retire the selector when the lockfile resolves a
fixed version for all seven consumers without it.

## December 2026 maintenance

- Angular 22.3.4 uses `@angular/build` 22.3.2, which still resolves Vite 8.3.8.
  The bounded asset/worker URL prefilter patch and its regression checks apply
  to that copy. The workspace root resolves Vite 8.4.6 separately.
- The existing overrides now select minimatch 11.0.31
  ([advisory](https://github.com/advisories/GHSA-p9q2-3w37-w9wr)) and
  postcss-selector-parser 6.1.6
  ([advisory](https://github.com/advisories/GHSA-67xj-gfww-g738)).
  Recheck the existing exact-pin exceptions when Nx moves past 11.0.8
  and `@tailwindcss/typography` moves past 6.0.10. Remove each selector
  once its consumers resolve a fixed version without it.
- Astro's HTML pipeline now uses hast-util-from-html 2.1.0 and hast-util-raw
  9.2.2, both resolving parse5 8.1.1. The jsdom 26 test stack still uses 7.x.

### Archive tooling reviewed on 2026-12-30

The December lockfile update moved the webOS CLI from tar 7.5.22 to 7.5.24
([7.x fix](https://github.com/advisories/GHSA-ph3c-p786-j4rp)) and the
workspace node-gyp from 8.1.7 to 8.2.3
([8.x fix](https://github.com/advisories/GHSA-q375-c72j-q2hj)).
The 7.x update left 33 tar advisories in the pnpm audit, including 21 high severity.
These paths handle build inputs. The player does not use them to read sources.

| Consumer | Archive input | Declared tar range | Resolution |
| --- | --- | --- | --- |
| `@webos-tools/cli` 3.2.6 | Local webOS package contents and IPK archives passed to the analysis command | `^7.5.22` | 7.5.24 |
| electron-builder 26.15.7 via app-builder-lib 26.15.7 | Downloaded tool bundles and release archives | `^7.5.7` | 7.5.24 |
| `@electron/rebuild` 4.2.0 via node-gyp 12.4.0 | Native module build headers | `^7.5.4` | 7.5.24 |
| Workspace node-gyp 13.2.0 | Native module build headers | `^8.0.2` | 8.2.5 |

Use locally built IPKs and verified upstream tool and header archives.
Review the 7.x paths at the next parent update or before the next release,
whichever comes first. At this review, app-builder-lib 26.18.0 still needs
tar 7.x and `@electron/rebuild` 4.2.1 still requires node-gyp 12.x.
Move each parent when it accepts the fixed branch, retire its 7.x allowance
in `tools/packaging/runtime-security.test.mjs` and rerun the packaging suite.
Revalidate the local app-builder-lib patch when updating electron-builder.

## November 2026 maintenance

- Angular CLI/devkit/schematics 22.2.5 supply fixed Zod 4.6.6 without overriding
  the CLI's exact pin. `@angular/build` 22.2.5 supplies Piscina 5.3.2 and Vite
  8.3.5. The root Vite uses the same version. The bounded asset/worker URL prefilter patch is
  rebased onto 8.3.5; its regression checks remain required. See
  [the Vite contract](nx-workspace-boundaries.md#vite-dev-server-patch).
- Astro 7.3.3 fixes its JSX/MDX and View Transition advisories. Its compatible
  devalue and smol-toml resolutions are raised to 5.9.3 and 1.9.0.
- `express-rate-limit` 8.7.3 accepts `ip-address ^10.2.0`, allowing 10.7.6
  without the old override of the parent's exact 10.1.0 pin. The backend's
  pairing/setup limiter tests exercise the actual API.
- Other compatible fixes cover fast-uri 3.1.9, follow-redirects 1.16.2,
  qs 6.17.1, brace-expansion 1.1.21, source-map-js 1.2.2,
  postcss-selector-parser 6.1.5, diff 4.0.4 and Zod 4.6.6.
- Node-gyp's undici 6.x moves to 6.29.1. A parent-scoped override updates
  `@electron/get` to undici 7.30.1 inside its `^7.24.4` range.
- Nx and every official plugin move together to 24.0.4. Nx itself supplies
  undici 7.30.1, retiring the vulnerable exact 7.29.0 pin without a global
  override. The migration converts removed Jest/ESLint executors to inferred
  tasks, preserves Angular ESM test commands and revalidates the existing
  nx-electron compatibility patch and scoped peer allowances.

## Remaining upstream constraints

Do not suppress these alerts or force a new major merely to clear the count:

| Package | Remaining resolution | Constraint |
| --- | --- | --- |
| tar | 7.5.24 | See the consumer ranges and release checkpoint above. |
| minimatch | 9.0.9 and 10.2.6 | The affected glob and test tooling paths require older majors. Both remaining advisories need 11.x. |
| glob | 10.5.0, 13.0.7 and 14.0.9 | Check Jest, test-exclude, rimraf and @electron/asar before switching majors. The [latest advisory](https://github.com/advisories/GHSA-w4g8-mp59-hhc3) also affects 14.x and requires at least 15.0.14. |
| parse5 | 7.3.0 | jsdom 26 and @types/jsdom 21 still require 7.x. Recheck when updating Jest. |
| css-what and domutils | 6.2.2 / 7.0.0 and 3.2.2 respectively | SVGO and the Preact prerender plugin use older selector stacks. Recheck when they adopt css-select 7 and compatible css-what 8.x. |

Undici's npm package here is build tooling, not the implementation of the
application's native `fetch`. The apparent runtime path comes from
`electron-conf`'s Electron peer, then `electron → @electron/get`; that package
installs the Electron binary. Other paths are Nx and Node-gyp. Updating the
npm package does not update Node/Electron's built-in HTTP client. Verify the
actual runtime versions separately with the packaging security suite.

## Verification

An old version in the lockfile's `overrides:` section is only a selector, not
proof that the package remains installed. Inspect `packages:` and `snapshots:`,
then resolve the package from its actual consumer. Multiple copies matter: a
fixed root Vite does not fix a different version used by Angular's builder.

```bash
pnpm install --frozen-lockfile
pnpm run deps:vite:test
pnpm run deps:nx:validate
pnpm nx test packaging
pnpm audit --prod --json
pnpm audit --json
(cd tools/packaging/cloudflare-cli && npm audit --omit=dev --json)
```

The packaging security tests reproduce inherited Piscina worker options,
malformed URI hosts through electron-conf/Ajv, and cross-family subnet checks
through the rate limiter. Keep the compressed-request and actual Node/Electron
runtime checks too. Compare audits against the same advisory snapshot: npm and
GitHub may report different counts, and an upstream-pinned vulnerable copy
keeps an alert open even after another path is fixed.

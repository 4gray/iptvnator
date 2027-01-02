import { readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import nx from '@nx/eslint-plugin';
import { maxLinesBaseline } from './tools/eslint/max-lines-baseline.mjs';
import {
    CONSOLE_ALLOWED_GLOBS,
    CONSOLE_SCAN_ROOTS,
} from './tools/eslint/console-usage-config.mjs';
import {
    MAX_LINES_OPTIONS,
    MAX_LINES_PROD,
    MAX_LINES_TEST,
    TEST_FILE_GLOBS,
} from './tools/eslint/max-lines-config.mjs';

const consoleUsageBaseline = JSON.parse(
    readFileSync(
        new URL('./tools/eslint/console-usage-baseline.json', import.meta.url),
        'utf8'
    )
);

// esquery requires escaped slashes in selector regular expressions.
// Both renderer rule sets below need this check: flat config replaces rule arrays.
const epgStorePath = String.raw`/^@iptvnator\u002Fshared\u002Fepg-store(\u002F|$)/`;
const dynamicEpgStoreImport = {
    selector: [
        ":matches(ImportExpression, CallExpression[callee.name='require']) >",
        `:matches(Literal[value=${epgStorePath}],`,
        `TemplateLiteral[expressions.length=0][quasis.0.value.cooked=${epgStorePath}])`,
    ].join(' '),
    message: 'Keep XMLTV storage in a Node backend or worker.',
};

const legacyBareAliases = [
    'components',
    'm3u-state',
    'm3u-utils',
    'services',
    'shared-interfaces',
    'shared-portals',
    'remote-control',
    'database',
    'database-schema',
    'database-path-utils',
    'workspace-dashboard-feature',
    'workspace-dashboard-data-access',
];

// Keep root-relative rules stable when project-local configs import this array.
export default [
    ...nx.configs['flat/base'],
    ...nx.configs['flat/typescript'],
    ...nx.configs['flat/javascript'],
    {
        ignores: ['**/dist', '**/.astro'],
    },
    {
        files: ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.jsx'],
        rules: {
            '@nx/enforce-module-boundaries': [
                'error',
                {
                    enforceBuildableLibDependency: true,
                    allow: ['^.*/eslint(\\.base)?\\.config\\.[cm]?[jt]s$'],
                    depConstraints: [
                        {
                            sourceTag: 'domain:tmdb',
                            onlyDependOnLibsWithTags: [
                                'domain:tmdb',
                                'domain:shared-contracts',
                            ],
                        },
                        {
                            sourceTag: 'domain:tv',
                            onlyDependOnLibsWithTags: [
                                'domain:tv',
                                'domain:tmdb',
                                'domain:xtream',
                                'domain:stalker',
                                'domain:m3u',
                                'domain:shared-contracts',
                                'domain:shared-sync',
                            ],
                        },
                        {
                            sourceTag: 'type:app',
                            onlyDependOnLibsWithTags: [
                                'type:feature',
                                'type:ui',
                                'type:data-access',
                                'type:util',
                            ],
                        },
                        {
                            sourceTag: 'type:e2e',
                            onlyDependOnLibsWithTags: [
                                'type:feature',
                                'type:ui',
                                'type:data-access',
                                'type:util',
                            ],
                        },
                        {
                            sourceTag: 'type:dev-app',
                            onlyDependOnLibsWithTags: [
                                'type:feature',
                                'type:ui',
                                'type:data-access',
                                'type:util',
                            ],
                        },
                        {
                            sourceTag: 'type:website',
                            onlyDependOnLibsWithTags: ['type:ui', 'type:util'],
                        },
                        {
                            sourceTag: 'type:feature',
                            onlyDependOnLibsWithTags: [
                                'type:feature',
                                'type:ui',
                                'type:data-access',
                                'type:util',
                            ],
                        },
                        {
                            sourceTag: 'type:ui',
                            onlyDependOnLibsWithTags: [
                                'type:ui',
                                'type:data-access',
                                'type:util',
                            ],
                        },
                        {
                            sourceTag: 'type:data-access',
                            onlyDependOnLibsWithTags: [
                                'type:data-access',
                                'type:util',
                            ],
                        },
                        {
                            sourceTag: 'type:util',
                            onlyDependOnLibsWithTags: ['type:util'],
                        },
                        {
                            sourceTag: 'domain:portal-shared',
                            onlyDependOnLibsWithTags: [
                                'domain:portal-shared',
                                'domain:m3u',
                                'domain:playback',
                                'domain:shared-contracts',
                                'domain:shared-runtime',
                                'domain:shared-ui',
                                'scope:shared',
                                'scope:portal',
                            ],
                        },
                        {
                            sourceTag: 'domain:m3u',
                            onlyDependOnLibsWithTags: [
                                'domain:m3u',
                                'domain:playback',
                                'domain:portal-shared',
                                'domain:shared-contracts',
                                'domain:shared-runtime',
                                'domain:shared-ui',
                                'scope:shared',
                            ],
                        },
                        {
                            sourceTag: 'domain:playlist-import',
                            onlyDependOnLibsWithTags: [
                                'domain:m3u',
                                'domain:playlist-import',
                                'domain:playback',
                                'domain:shared-contracts',
                                'domain:shared-runtime',
                                'domain:shared-ui',
                                'domain:stalker',
                                'scope:shared',
                            ],
                        },
                        {
                            sourceTag: 'domain:playback',
                            onlyDependOnLibsWithTags: [
                                'domain:m3u',
                                'domain:playback',
                                'domain:portal-shared',
                                'domain:shared-contracts',
                                'domain:shared-runtime',
                                'domain:shared-ui',
                                'scope:shared',
                            ],
                        },
                        {
                            sourceTag: 'domain:shared-contracts',
                            onlyDependOnLibsWithTags: [
                                'domain:shared-contracts',
                                'scope:shared',
                            ],
                        },
                        {
                            sourceTag: 'domain:shared-runtime',
                            onlyDependOnLibsWithTags: [
                                'domain:m3u',
                                'domain:shared-contracts',
                                'domain:shared-runtime',
                                'scope:shared',
                            ],
                        },
                        {
                            sourceTag: 'domain:shared-ui',
                            onlyDependOnLibsWithTags: [
                                'domain:m3u',
                                'domain:playback',
                                'domain:portal-shared',
                                'domain:shared-contracts',
                                'domain:shared-runtime',
                                'domain:shared-ui',
                                'scope:shared',
                            ],
                        },
                        {
                            sourceTag: 'domain:xtream',
                            onlyDependOnLibsWithTags: [
                                'domain:xtream',
                                'domain:portal-shared',
                                'domain:m3u',
                                'domain:playback',
                                'domain:shared-contracts',
                                'domain:shared-runtime',
                                'domain:shared-ui',
                                'scope:shared',
                            ],
                        },
                        {
                            sourceTag: 'domain:stalker',
                            onlyDependOnLibsWithTags: [
                                'domain:stalker',
                                'domain:portal-shared',
                                'domain:m3u',
                                'domain:playback',
                                'domain:shared-contracts',
                                'domain:shared-runtime',
                                'domain:shared-ui',
                                'scope:shared',
                            ],
                        },
                        {
                            sourceTag: 'domain:workspace',
                            onlyDependOnLibsWithTags: [
                                'domain:workspace',
                                'domain:portal-shared',
                                'domain:xtream',
                                'domain:stalker',
                                'domain:m3u',
                                'domain:playback',
                                'domain:shared-contracts',
                                'domain:shared-runtime',
                                'domain:shared-ui',
                                'scope:shared',
                            ],
                        },
                    ],
                },
            ],
            'no-restricted-imports': [
                'error',
                {
                    paths: legacyBareAliases.map((name) => ({
                        name,
                        message:
                            'Use the scoped @iptvnator/* path alias instead of the legacy bare alias.',
                    })),
                    patterns: legacyBareAliases.map((name) => ({
                        group: [`${name}/*`],
                        message:
                            'Use the scoped @iptvnator/* path alias instead of the legacy bare alias.',
                    })),
                },
            ],
        },
    },
    {
        files: [
            '**/*.ts',
            '**/*.tsx',
            '**/*.cts',
            '**/*.mts',
            '**/*.js',
            '**/*.jsx',
            '**/*.cjs',
            '**/*.mjs',
        ],
        // Override or add rules here
        rules: {
            '@angular-eslint/template/click-events-have-key-events': 'off',
            '@angular-eslint/template/interactive-supports-focus': 'off',
        },
    },
    {
        // Renderer services and database share the same Nx tags. Keep Node
        // imports out of the web and TV bundles, including workspace overrides.
        files: [
            'apps/{web,tv,remote-control-web,website}/src/**/*.{ts,tsx}',
            'libs/**/*.{ts,tsx}',
        ],
        ignores: ['libs/shared/epg-store/**'],
        rules: {
            'no-restricted-syntax': ['error', dynamicEpgStoreImport],
            '@typescript-eslint/no-restricted-imports': [
                'error',
                {
                    patterns: [
                        {
                            group: [
                                '@iptvnator/shared/epg-store',
                                '@iptvnator/shared/epg-store/*',
                            ],
                            message: dynamicEpgStoreImport.message,
                        },
                    ],
                },
            ],
        },
    },
    {
        // The lazy /workspace route is entered at every start. Keep its imports
        // limited to the playback and portal entry points it uses directly.
        files: ['libs/workspace/shell/feature/src/**/*.ts'],
        ignores: ['**/*.spec.ts'],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    paths: [
                        ...legacyBareAliases.map((name) => ({
                            name,
                            message:
                                'Use the scoped @iptvnator/* path alias instead of the legacy bare alias.',
                        })),
                        {
                            name: '@iptvnator/ui/playback',
                            message:
                                'The workspace shell loads at every start: use a narrow playback entry point such as @iptvnator/ui/playback/embedded-mpv-player.',
                        },
                        {
                            name: '@iptvnator/portal/shared/ui',
                            message:
                                'The workspace shell loads at every start: use a file-level entry (e.g. @iptvnator/portal/shared/ui/global-favorites-list); the barrel adds the web players.',
                        },
                    ],
                    patterns: legacyBareAliases.map((name) => ({
                        group: [`${name}/*`],
                        message:
                            'Use the scoped @iptvnator/* path alias instead of the legacy bare alias.',
                    })),
                },
            ],
        },
    },
    {
        files: [
            'apps/tv/src/**/*.{ts,tsx}',
            'libs/tv/**/*.{ts,tsx}',
            'libs/portal/{xtream,stalker}/client/src/**/*.{ts,tsx}',
        ],
        ignores: ['**/testing/**', 'libs/portal/*/client/**/*.spec.ts'],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    paths: [...legacyBareAliases, ...builtinModules].map(
                        (name) => ({
                            name,
                            message: 'TV and provider clients use scoped, browser-only imports.',
                        })
                    ),
                    patterns: [
                        ...legacyBareAliases.map((name) => `${name}/*`),
                        '@angular/*',
                        '@ngrx/*',
                        'rxjs',
                        'rxjs/*',
                        'electron',
                        'electron/*',
                        'node:*',
                        '@iptvnator/services',
                        '@iptvnator/services/*',
                        '@iptvnator/portal/*/data-access',
                        '@iptvnator/portal/*/data-access/*',
                    ],
                },
            ],
        },
    },
    {
        // AGENTS.md file-size rule for production code: target under 300 lines,
        // hard maximum 400. Files that predate the rule are baselined below.
        files: ['**/*.ts', '**/*.tsx'],
        ignores: TEST_FILE_GLOBS,
        rules: {
            'max-lines': [
                'error',
                { max: MAX_LINES_PROD, ...MAX_LINES_OPTIONS },
            ],
        },
    },
    {
        // Tests get a much higher ceiling — see tools/eslint/max-lines-config.mjs
        // for why a long spec is not the same signal as a long component.
        files: TEST_FILE_GLOBS,
        rules: {
            'max-lines': [
                'error',
                { max: MAX_LINES_TEST, ...MAX_LINES_OPTIONS },
            ],
        },
    },
    {
        files: maxLinesBaseline,
        rules: {
            'max-lines': 'off',
        },
    },
    {
        // Production code logs through createLogger() from
        // @iptvnator/shared/logging, which redacts credentials first. Files
        // that predate the rule are ratcheted by call count in
        // tools/eslint/console-usage-baseline.json
        // (pnpm run code:console:validate).
        files: CONSOLE_SCAN_ROOTS.flatMap((root) => [
            `${root}/**/*.ts`,
            `${root}/**/*.tsx`,
        ]),
        ignores: [...TEST_FILE_GLOBS, ...CONSOLE_ALLOWED_GLOBS],
        rules: {
            'no-console': 'error',
        },
    },
    {
        // Browsers glide a scripted 'smooth' scroll even when the system asks
        // for reduced motion, so the behavior comes from the shared helper.
        files: ['apps/web/src/**/*.ts', 'libs/**/*.ts'],
        ignores: [
            ...TEST_FILE_GLOBS,
            'libs/ui/motion/src/lib/motion.ts',
            // Still unguarded: the EPG timeline's scrolls are reworked apart.
            'libs/ui/epg/src/lib/epg-timeline/epg-timeline-scroll.controller.ts',
        ],
        rules: {
            'no-restricted-syntax': [
                'error',
                dynamicEpgStoreImport,
                {
                    selector: "Literal[value='smooth']",
                    message:
                        'Use smoothScrollBehavior() from @iptvnator/ui/motion: it jumps under prefers-reduced-motion.',
                },
            ],
        },
    },
    {
        files: Object.keys(consoleUsageBaseline),
        rules: {
            'no-console': 'off',
        },
    },
].map((config) => ({ basePath: import.meta.dirname, ...config }));

// TV runtime is browser-only; framework-free provider entry points are explicit.

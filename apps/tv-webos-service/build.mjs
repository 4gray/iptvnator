import { build } from 'esbuild';
import {
    copyFileSync,
    mkdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { strict as assert } from 'node:assert';
import { createRequire } from 'node:module';
import { resolve, sep } from 'node:path';

const require = createRequire(import.meta.url);
const parser = createRequire(require.resolve('eslint'))('espree');
const app = JSON.parse(readFileSync('dist/apps/tv/appinfo.json', 'utf8'));
const { version } = app;
// webOS requires a service ID that extends the owning app ID.
const id = `${app.id}.service`;
assert.doesNotMatch(
    id,
    /-|\.\d/,
    'LG Luna service names cannot contain hyphens or period-number'
);
const out = 'dist/apps/tv-webos-service';
const description = 'IPTVnator provider requests for this TV';
const libraries = resolve('libs') + sep;

/**
 * Workspace libraries hold pure helpers and contracts, but their packages do
 * not declare it. Without this, every module behind a barrel stays in the
 * bundle, including ones Node 8 cannot even load.
 */
const pureLibraries = {
    name: 'pure-workspace-libraries',
    setup(context) {
        context.onResolve({ filter: /.*/ }, async (args) => {
            if (args.pluginData?.resolving || args.kind === 'entry-point')
                return undefined;
            const result = await context.resolve(args.path, {
                kind: args.kind,
                importer: args.importer,
                resolveDir: args.resolveDir,
                pluginData: { resolving: true },
            });
            if (result.errors.length) return { errors: result.errors };
            return {
                path: result.path,
                external: result.external,
                namespace: result.namespace,
                sideEffects: result.path.startsWith(libraries)
                    ? false
                    : result.sideEffects,
            };
        });
    },
};

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const file of [
    'bootstrap.cjs',
    'native-pairing.cjs',
    'native-library.cjs',
    'native-library-http.cjs',
    'native-library-replies.cjs',
    'native-access.cjs',
    'native-linked-provider.cjs',
    'isrg-root-x2.pem',
]) {
    copyFileSync('apps/tv-webos-service/' + file, out + '/' + file);
    if (file.endsWith('.cjs'))
        parser.parse(readFileSync(out + '/' + file, 'utf8'), {
            ecmaVersion: 5,
            sourceType: 'script',
        });
}
await build({
    entryPoints: ['apps/tv-webos-service/src/main.ts'],
    outfile: `${out}/main.js`,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    // webOS 5 and 6 run JS services on Node 8.12.
    target: 'node8',
    external: ['webos-service'],
    plugins: [pureLibraries],
    tsconfig: 'apps/tv-webos-service/tsconfig.app.json',
    legalComments: 'none',
    logLevel: 'warning',
});
// main.js registers under this package name at runtime.
writeFileSync(
    `${out}/package.json`,
    JSON.stringify(
        { name: id, version, description, main: 'bootstrap.cjs' },
        null,
        4
    ) + '\n'
);
writeFileSync(
    `${out}/services.json`,
    JSON.stringify(
        {
            id,
            description,
            services: [
                {
                    name: id,
                    description,
                    commands: [
                        { name: 'start', public: false },
                        { name: 'libraryPairing', public: false },
                        { name: 'libraryRequest', public: false },
                        { name: 'libraryReply', public: false },
                        { name: 'secureRequest', public: false },
                        { name: 'secureReply', public: false },
                        { name: 'pkce', public: false },
                        { name: 'linkedProviderMeta', public: false },
                    ],
                },
            ],
        },
        null,
        4
    ) + '\n'
);
const code = readFileSync(`${out}/main.js`, 'utf8');
// Node 8 parses ES2017 plus object spread; syntax beyond that is lowered by esbuild.
parser.parse(code, { ecmaVersion: 2018, sourceType: 'script' });
// Lowering cannot help RegExp features that Node 8 (V8 6.2) lacks.
assert.doesNotMatch(
    code,
    /\\[pP]\{|\(\?<[A-Za-z_$]/,
    'Unicode property escapes and named groups do not load on Node 8'
);
console.log(
    `Built ${id} (${Buffer.byteLength(code)} bytes) for the webOS Node 8 runtime.`
);

/**
 * nx-electron build hook (project.json `webpackConfig`).
 *
 * The backend compiles with TypeScript's NodeNext resolution, which spells a
 * relative dynamic import with a `.js` extension (main.ts loads
 * `./app/startup/deferred-events.js`). webpack must map that back onto the
 * `.ts` source, which is what `resolve.extensionAlias` does.
 */
const { isBuiltin } = require('node:module');
const { compilerOptions } = require('../../tsconfig.base.json');

/**
 * Dependencies compiled into main.app.js and deferred-events.js.
 *
 * Left as run-time `require` calls, each of them is resolved and read from
 * node_modules file by file on every launch, a few hundred files before the
 * window exists. Compiled in, they are part of the two files the launch reads
 * anyway. List a package only when it is plain JavaScript: no native addon,
 * and no file it reads from its own folder at run time. Everything else,
 * including any dependency added later, stays a run-time `require`.
 */
const BUNDLED_PACKAGES = new Set([
    'axios',
    'date-fns',
    'debug',
    'drizzle-orm',
    'electron-conf',
    'http-proxy-agent',
    'https-proxy-agent',
    'iptv-playlist-parser',
    'proxy-from-env',
    'socks-proxy-agent',
]);

/** Never compiled in, not even when a bundled package asks for them. */
const RUNTIME_ONLY_PACKAGES = new Set(['electron', 'better-sqlite3']);

const WORKSPACE_ALIASES = Object.keys(compilerOptions.paths);

function isWorkspaceAlias(request) {
    return WORKSPACE_ALIASES.some((alias) =>
        alias.endsWith('/*')
            ? request.startsWith(alias.slice(0, -1))
            : request === alias
    );
}

function packageName(request) {
    const segments = request.split('/');
    return request.startsWith('@')
        ? segments.slice(0, 2).join('/')
        : segments[0];
}

function bundleMainProcessDependencies(config) {
    config.externals = [
        ({ context, request }, callback) => {
            const isPackage =
                !/^(\.|\/|[A-Za-z]:[\\/])/.test(request) &&
                !isBuiltin(request) &&
                !isWorkspaceAlias(request);
            if (!isPackage) return callback();

            const name = packageName(request);
            // A bundled package brings its own dependencies along.
            const fromDependency = /[\\/]node_modules[\\/]/.test(context ?? '');
            if (
                !RUNTIME_ONLY_PACKAGES.has(name) &&
                (fromDependency || BUNDLED_PACKAGES.has(name))
            ) {
                return callback();
            }
            callback(null, `commonjs ${request}`);
        },
    ];
    // The packaged main process is exactly main.js, main.app.js,
    // deferred-events.js and main.preload.js (the package layout check and
    // the `package` target list them by name), so bundled code must not
    // add files: no shared vendor chunk, and a dependency's own dynamic
    // import() is compiled into the chunk that contains it.
    config.optimization = { ...config.optimization, splitChunks: false };
    config.module.rules.push({
        test: /\.[cm]?js$/,
        include: /node_modules/,
        parser: { dynamicImportMode: 'eager' },
    });
}

module.exports = (config) => {
    // Async chunks keep their webpackChunkName instead of a numeric id, so
    // packaging and the layout check can list them by name.
    config.output = { ...config.output, chunkFilename: '[name].js' };
    config.resolve = {
        ...config.resolve,
        extensionAlias: {
            ...config.resolve?.extensionAlias,
            '.js': ['.ts', '.js'],
        },
    };
    bundleMainProcessDependencies(config);
    return config;
};

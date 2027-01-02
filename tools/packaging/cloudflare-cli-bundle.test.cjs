const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const {
    bundleCloudflareCli,
    nativeTarget,
    validateBundle,
    verifyArchive,
    isolatedNpmEnvironment,
} = require('./cloudflare-cli-bundle.cjs');

function temp(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iptvnator-cli-test-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
}
function fakePackage(root, name, version, file) {
    const dir = path.join(root, 'node_modules', name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
        path.join(dir, 'package.json'),
        JSON.stringify({ name, version })
    );
    if (file) {
        const target = path.join(dir, file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, 'synthetic fixture');
    }
}

test('native packaging admits supported targets but never cross-architecture bundles', () => {
    for (const [platform, arch] of [
        ['win32', 'x64'],
        ['darwin', 'x64'],
        ['darwin', 'arm64'],
        ['linux', 'x64'],
        ['linux', 'arm64'],
    ]) {
        assert.equal(nativeTarget(platform, arch, platform, arch), true);
    }
    assert.equal(nativeTarget('win32', 'arm64', 'win32', 'arm64'), false);
    assert.equal(nativeTarget('linux', 'arm64', 'linux', 'x64'), false);
    assert.equal(nativeTarget('darwin', 'x64', 'linux', 'x64'), false);
});

test('locked graph contains exact public registry digests and platform-compatible keyring', () => {
    const manifest = require('./cloudflare-cli/package.json');
    const lock = require('./cloudflare-cli/package-lock.json');
    assert.deepEqual(manifest.dependencies, {
        '@napi-rs/keyring': '1.3.0',
        cf: '1.0.0',
    });
    assert.deepEqual(lock.packages[''].dependencies, manifest.dependencies);
    for (const [name, entry] of Object.entries(lock.packages)) {
        if (!name) continue;
        assert.ok(
            entry.resolved.startsWith('https://registry.npmjs.org/'),
            name
        );
        assert.match(entry.integrity, /^sha512-/);
    }
    for (const suffix of [
        'win32-x64-msvc',
        'darwin-x64',
        'darwin-arm64',
        'linux-x64-gnu',
        'linux-arm64-gnu',
    ]) {
        assert.equal(
            lock.packages[`node_modules/@napi-rs/keyring-${suffix}`].version,
            '1.3.0'
        );
    }
});

test('Cloudflare CLI overrides only the pinned Miniflare ws dependency', () => {
    const { overrides } = require('./cloudflare-cli/package.json');
    const { packages } = require('./cloudflare-cli/package-lock.json');
    const miniflare = packages['node_modules/miniflare'];
    const versions = Object.entries(packages)
        .filter(([name]) => name.endsWith('node_modules/ws'))
        .map(([, entry]) => entry.version);
    assert.deepEqual(versions, ['8.23.4']);
    assert.deepEqual(overrides, {
        [`miniflare@${miniflare.version}`]: {
            [`ws@${miniflare.dependencies.ws}`]: '8.23.4',
        },
    });
});

test('layout verifies runtime entry, Node and specific native keyring version', (t) => {
    const root = temp(t);
    fs.writeFileSync(path.join(root, 'node.exe'), 'synthetic');
    fakePackage(root, 'cf', '1.0.0', 'bin/cf');
    fakePackage(root, '@napi-rs/keyring', '1.3.0');
    fakePackage(
        root,
        '@napi-rs/keyring-win32-x64-msvc',
        '1.3.0',
        'keyring.node'
    );
    validateBundle(root, 'win32', 'x64');
    assert.throws(() => validateBundle(root, 'darwin', 'arm64'));
    fakePackage(root, 'cf', '2.0.0');
    assert.throws(
        () => validateBundle(root, 'win32', 'x64'),
        /Unexpected Cloudflare CLI package/
    );
});

test('rejects changed archives and leaves no partial packaged CLI', async (t) => {
    const root = temp(t);
    const bytes = Buffer.from('synthetic archive');
    verifyArchive(bytes, createHash('sha256').update(bytes).digest('hex'));
    assert.throws(
        () => verifyArchive(bytes, '0'.repeat(64)),
        /SHA-256 mismatch/
    );
    if (!nativeTarget(process.platform, process.arch)) return;
    t.mock.method(globalThis, 'fetch', async () => new Response(bytes));
    await assert.rejects(
        bundleCloudflareCli(root, process.platform, process.arch),
        /SHA-256 mismatch/
    );
    assert.deepEqual(fs.readdirSync(root), []);
});

test('build restore does not inherit credentials or arbitrary npm settings', (t) => {
    const root = temp(t);
    const env = isolatedNpmEnvironment(root, root, process.platform);
    assert.equal(env.NPM_CONFIG_IGNORE_SCRIPTS, 'true');
    assert.equal(env.NPM_CONFIG_ENGINE_STRICT, 'true');
    assert.equal(env.NPM_CONFIG_REGISTRY, 'https://registry.npmjs.org/');
    for (const name of [
        'GH_TOKEN',
        'CLOUDFLARE_API_TOKEN',
        'NODE_OPTIONS',
        'HTTP_PROXY',
        'NPM_TOKEN',
    ])
        assert.equal(env[name], undefined);
    assert.equal(fs.readFileSync(env.NPM_CONFIG_USERCONFIG, 'utf8'), '');
});

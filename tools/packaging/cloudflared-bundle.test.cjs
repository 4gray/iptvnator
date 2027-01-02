const assert = require('node:assert/strict');
const { existsSync } = require('node:fs');
const { mkdir, mkdtemp, rm, rmdir, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const {
    bundleCloudflared,
    verifyWindowsCloudflared,
} = require('./cloudflared-bundle.cjs');

test('a changed upstream asset cannot be installed into the package', async (t) => {
    const target = await mkdtemp(join(tmpdir(), 'iptvnator-cloudflared-test-'));
    t.after(() => rmdir(target));
    t.mock.method(
        globalThis,
        'fetch',
        async () => new Response('changed asset')
    );

    await assert.rejects(
        bundleCloudflared(target, 'win32', 'x64'),
        /SHA-256 mismatch/
    );
    assert.equal(existsSync(join(target, 'cloudflared')), false);
});

test('unsupported package architectures fail before downloading', async (t) => {
    const fetch = t.mock.method(
        globalThis,
        'fetch',
        async () => new Response()
    );
    await assert.rejects(
        bundleCloudflared('unused', 'win32', 'arm64'),
        /No pinned cloudflared release asset for win32-arm64/
    );
    assert.equal(fetch.mock.callCount(), 0);
});

test('Windows post-package verification refuses an absent or changed connector', async (t) => {
    const target = await mkdtemp(
        join(tmpdir(), 'iptvnator-cloudflared-output-test-')
    );
    t.after(() => rm(target, { recursive: true, force: true }));
    assert.throws(
        () => verifyWindowsCloudflared(target, 'x64'),
        /Missing packaged cloudflared file: cloudflared.exe/
    );
    await mkdir(join(target, 'cloudflared'));
    await writeFile(
        join(target, 'cloudflared', 'cloudflared.exe'),
        'changed asset'
    );
    assert.throws(
        () => verifyWindowsCloudflared(target, 'x64'),
        /Packaged cloudflared SHA-256 mismatch: cloudflared.exe/
    );
    assert.throws(
        () => verifyWindowsCloudflared(target, 'arm64'),
        /No pinned cloudflared release asset/
    );
});

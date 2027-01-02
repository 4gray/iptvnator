import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tvBuildInfo, tvBuildIdentity } from './build-info.ts';

function fixture(t) {
    const root = mkdtempSync(join(tmpdir(), 'tv-build-info-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'apps/tv/public'), { recursive: true });
    const app = {
        title: 'Synthetic TV',
        version: '0.9.7',
        id: 'com.synthetic.tv',
        vendor: 'Synthetic publisher',
    };
    writeFileSync(
        join(root, 'apps/tv/public/appinfo.json'),
        JSON.stringify(app)
    );
    writeFileSync(
        join(root, 'package.json'),
        JSON.stringify({
            version: '0.30.0',
            license: 'MIT',
            homepage: 'https://project.invalid',
        })
    );
    return { root, app };
}

test('TV version follows the workspace even with a stale app manifest and no Git', (t) => {
    const { root, app } = fixture(t);
    assert.deepEqual(tvBuildInfo(root, '2026-01-02T03:04:05.000Z', '', ''), {
        title: app.title,
        version: '0.30.0',
        vendor: app.vendor,
        appId: app.id,
        releaseVersion: '0.30.0',
        license: 'MIT',
        projectUrl: 'https://project.invalid',
        revision: undefined,
        modified: false,
        builtAt: '2026-01-02T03:04:05.000Z',
    });
});

test('Nightly uses a separate application and an increasing numeric webOS version', (t) => {
    const { root } = fixture(t);
    const version = '0.30.1-nightly.20260102.99';
    const first = tvBuildInfo(root, undefined, version, '');
    const next = tvBuildInfo(
        root,
        undefined,
        '0.30.1-nightly.20260102.100',
        ''
    );
    assert.equal(first.title, 'Synthetic TV Nightly');
    assert.equal(first.appId, 'com.iptvnator.tv.nightly');
    assert.equal(first.releaseVersion, version);
    assert.equal(first.version, '0.30.99');
    assert.equal(next.version, '0.30.100');
    assert.equal(next.appId, first.appId);
    for (const invalid of ['0.30.0', version + '-test', version + '00000000'])
        assert.throws(
            () => tvBuildInfo(root, undefined, invalid, ''),
            /TV_NIGHTLY_VERSION/
        );
});

test('a new revision and local changes invalidate the build identity cache key', (t) => {
    const { root } = fixture(t);
    mkdirSync(join(root, 'libs/shared/epg'), { recursive: true });
    const shared = join(root, 'libs/shared/epg/index.ts');
    writeFileSync(shared, 'export const syntheticSchedule = 1;');
    const git = (...args) =>
        execFileSync(
            'git',
            [
                '-c',
                'core.hooksPath=/dev/null',
                '-c',
                'commit.gpgsign=false',
                ...args,
            ],
            { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
        ).trim();
    git('init', '--quiet');
    git('config', 'user.name', 'Synthetic builder');
    git('config', 'user.email', 'builder@example.invalid');
    git('add', '.');
    git('commit', '--quiet', '-m', 'Synthetic initial revision');
    const first = tvBuildIdentity(root);
    assert.equal(first.modified, false);
    assert.equal(first.revision, git('rev-parse', 'HEAD'));
    writeFileSync(join(root, 'apps/tv/public/marker.txt'), 'Synthetic change');
    assert.equal(tvBuildIdentity(root).modified, true);
    git('add', '.');
    git('commit', '--quiet', '-m', 'Synthetic next revision');
    const next = tvBuildIdentity(root);
    assert.equal(next.modified, false);
    assert.notEqual(next.revision, first.revision);
    // TV bundles also include shared code outside the TV application/libraries.
    writeFileSync(shared, 'export const syntheticSchedule = 2;');
    assert.equal(tvBuildIdentity(root).modified, true);
    const script = fileURLToPath(new URL('./build-info.ts', import.meta.url));
    assert.deepEqual(
        JSON.parse(
            execFileSync(process.execPath, [script, '--cache-key'], {
                cwd: root,
                encoding: 'utf8',
            })
        ),
        { ...next, modified: true }
    );
});

test('explicit server client is separate and cannot reinterpret stable or nightly upgrades', (t) => {
    const { root, app } = fixture(t);
    const stable = tvBuildInfo(root, undefined, '', '');
    const optIn = tvBuildInfo(root, undefined, '', '0.30.100');
    assert.equal(stable.appId, app.id);
    assert.equal(stable.serverClient, undefined);
    assert.equal(optIn.appId, 'com.iptvnator.tv.serverclient');
    assert.equal(optIn.serverClient, true);
    assert.equal(optIn.version, '0.30.100');
    assert.throws(() =>
        tvBuildInfo(root, undefined, '0.30.1-nightly.20260102.99', '0.30.100')
    );
    assert.throws(() => tvBuildInfo(root, undefined, '', 'invalid'));
});

test('Nightly Server Client is explicit, stable across runs and separately permissioned', (t) => {
    const { root } = fixture(t);
    const normal = tvBuildInfo(
        root,
        undefined,
        '0.30.1-nightly.20260102.100',
        '',
        ''
    );
    const first = tvBuildInfo(
        root,
        undefined,
        '0.30.1-nightly.20260102.100',
        '',
        '1'
    );
    const next = tvBuildInfo(
        root,
        undefined,
        '0.30.1-nightly.20260103.101',
        '',
        '1'
    );
    assert.equal(first.appId, 'com.iptvnator.tv.nightly.serverclient');
    assert.equal(first.appId, next.appId);
    assert.notEqual(first.appId, normal.appId);
    assert.equal(first.version, normal.version);
    assert.equal(first.serverClient, true);
    assert.equal(next.version, '0.30.101');
    assert.equal(first.title, 'Synthetic TV Nightly Server Client');
    assert.throws(
        () => tvBuildInfo(root, undefined, '', '', '1'),
        /TV_NIGHTLY_SERVER_CLIENT/
    );
    assert.throws(
        () =>
            tvBuildInfo(
                root,
                undefined,
                '0.30.1-nightly.20260102.100',
                '',
                'yes'
            ),
        /TV_NIGHTLY_SERVER_CLIENT/
    );
    assert.throws(() =>
        tvBuildInfo(
            root,
            undefined,
            '0.30.1-nightly.20260102.100',
            '0.30.100',
            '1'
        )
    );
});

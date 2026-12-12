import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    tvBuildInfo,
    tvBuildIdentity,
    tvPackageVersion,
} from './build-info.ts';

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

test('TV build metadata follows the manifests and remains usable without Git', (t) => {
    const { root, app } = fixture(t);
    assert.deepEqual(tvBuildInfo(root, '2026-01-02T03:04:05.000Z'), {
        title: app.title,
        version: app.version,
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

test('the TV package version puts the build number in place of the patch', (t) => {
    const { root } = fixture(t);
    const saved = process.env.TV_BUILD_NUMBER;
    t.after(() => {
        if (saved === undefined) delete process.env.TV_BUILD_NUMBER;
        else process.env.TV_BUILD_NUMBER = saved;
    });
    delete process.env.TV_BUILD_NUMBER;
    // No Git history: the manifest version stays.
    assert.equal(tvPackageVersion(root, '0.30.0'), '0.30.0');
    const git = (...args) =>
        execFileSync(
            'git',
            ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args],
            { cwd: root, stdio: 'ignore' }
        );
    git('init', '--quiet');
    git('config', 'user.name', 'Synthetic builder');
    git('config', 'user.email', 'builder@example.invalid');
    git('add', '.');
    git('commit', '--quiet', '-m', 'Synthetic first revision');
    git('commit', '--quiet', '--allow-empty', '-m', 'Synthetic second revision');
    assert.equal(tvPackageVersion(root, '0.30.0'), '0.30.2');
    assert.equal(tvBuildInfo(root).version, '0.9.2');
    process.env.TV_BUILD_NUMBER = '4200';
    assert.equal(tvPackageVersion(root, '0.30.0'), '0.30.4200');
    for (const bad of ['65536', '01', '1.2', 'x']) {
        process.env.TV_BUILD_NUMBER = bad;
        assert.throws(() => tvPackageVersion(root, '0.30.0'), bad);
    }
});

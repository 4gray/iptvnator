import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildRepository, stablePackage } from './webos-repository.mjs';

function release(version, bytes = Buffer.from('sample')) {
    return {
        tag_name: `v${version}`,
        draft: false,
        prerelease: false,
        published_at: '2026-01-01T00:00:00Z',
        assets: [
            {
                name: `iptvnator-tv-webos-${version}.ipk`,
                state: 'uploaded',
                digest:
                    'sha256:' +
                    createHash('sha256').update(bytes).digest('hex'),
            },
        ],
    };
}

test('only a published stable tag with its matching uploaded IPK is eligible', () => {
    const stable = release('1.2.3');
    for (const change of [
        { draft: true },
        { prerelease: true },
        { published_at: null },
        { tag_name: 'v1.2.3-nightly.1' },
        { tag_name: 'v1.2.4' },
        { assets: [] },
        { assets: [{ ...stable.assets[0], digest: null }] },
    ])
        assert.throws(() => stablePackage({ ...stable, ...change }));
    assert.throws(
        () => buildRepository(stablePackage(stable), Buffer.from('bad'), ''),
        /checksum/
    );
});

test(
    'Pages links to the versioned release IPK with its real version, icon and digest',
    { skip: process.platform === 'win32' },
    (t) => {
        const root = mkdtempSync(join(tmpdir(), 'webos-repo-'));
        t.after(() => rmSync(root, { recursive: true, force: true }));
        const id = 'com.iptvnator.tv.prototype';
        const app = join(root, 'usr/palm/applications', id);
        mkdirSync(app, { recursive: true });
        writeFileSync(join(app, 'icon.png'), 'synthetic icon');
        const output = join(root, 'webos');
        for (const [version, tv] of [
            ['0.26.0', '0.1.25'],
            ['1.2.3', '1.2.3'],
        ]) {
            writeFileSync(
                join(app, 'appinfo.json'),
                JSON.stringify({
                    id,
                    title: 'Synthetic TV',
                    type: 'web',
                    version: tv,
                    icon: 'icon.png',
                })
            );
            execFileSync('tar', ['-czf', 'data.tar.gz', 'usr'], { cwd: root });
            execFileSync('ar', ['rcS', 'app.ipk', 'data.tar.gz'], {
                cwd: root,
            });
            const bytes = readFileSync(join(root, 'app.ipk'));
            const pkg = stablePackage(release(version, bytes));
            buildRepository(pkg, bytes, output);
            const { packages, paging } = JSON.parse(
                readFileSync(join(output, 'repo.json'), 'utf8')
            );
            assert.equal(paging.itemsTotal, 1);
            const [{ manifest, shortDescription }] = packages;
            assert.equal(shortDescription, `IPTVnator TV · Stable v${version}`);
            assert.equal(manifest.id, id);
            assert.equal(manifest.title, 'Synthetic TV');
            assert.equal(manifest.version, tv);
            assert.equal(manifest.rootRequired, false);
            assert.equal(manifest.ipkHash.sha256, pkg.digest.slice(7));
            assert.equal(
                manifest.ipkUrl,
                `https://github.com/4gray/iptvnator/releases/download/v${version}/${pkg.name}`
            );
            assert.equal(
                manifest.iconUri,
                'https://4gray.github.io/iptvnator/webos/icon.png'
            );
            assert.equal(
                readFileSync(join(output, 'icon.png'), 'utf8'),
                'synthetic icon'
            );
            const mismatch = stablePackage(release('1.2.4', bytes));
            assert.throws(
                () => buildRepository(mismatch, bytes, output),
                /Unexpected TV version/
            );
        }
    }
);

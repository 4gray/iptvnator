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
import {
    buildRepository,
    stablePackage,
    nightlyPackage,
} from './webos-repository.mjs';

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

function ipk(root, id, version) {
    const app = join(root, 'usr/palm/applications', id);
    mkdirSync(app, { recursive: true });
    writeFileSync(join(app, 'icon.png'), 'synthetic icon');
    writeFileSync(
        join(app, 'appinfo.json'),
        JSON.stringify({
            id,
            title: 'Synthetic TV',
            type: 'web',
            version,
            icon: 'icon.png',
        })
    );
    return archive(root);
}
function archive(root) {
    execFileSync('tar', ['-czf', 'data.tar.gz', 'usr'], { cwd: root });
    execFileSync('ar', ['rcS', 'app.ipk', 'data.tar.gz'], {
        cwd: root,
    });
    return readFileSync(join(root, 'app.ipk'));
}

function nightly(run, bytes) {
    const result = release(`1.2.3-nightly.20260102.${run}`, bytes);
    result.prerelease = true;
    result.assets[0].name = `com.iptvnator.tv.nightly_1.2.${run}_all.ipk`;
    return result;
}

test('Nightly skips legacy packages and picks the highest published numeric tag', () => {
    const legacy = { ...release('1.2.3-nightly.20260101.8'), prerelease: true };
    assert.equal(nightlyPackage([legacy]), undefined);
    const selected = nightlyPackage([
        legacy,
        nightly(9),
        { ...nightly(11), draft: true },
        nightly(10),
        { ...nightly(12), published_at: null },
        { ...nightly(13), prerelease: false },
        release('1.3.0'),
    ]);
    assert.equal(selected.tvVersion, '1.2.10');
    assert.equal(selected.appId, 'com.iptvnator.tv.nightly');
    assert.equal(
        selected.url,
        'https://github.com/4gray/iptvnator-nightly/releases/download/v1.2.3-nightly.20260102.10/com.iptvnator.tv.nightly_1.2.10_all.ipk'
    );
    assert.throws(
        () => nightlyPackage([{ ...nightly(11), assets: [] }, nightly(9)]),
        /Missing uploaded/
    );
    assert.throws(() => nightlyPackage([release('1.3.0')]), /No published/);
});

test(
    'Nightly has a separate catalog and rejects a Stable app under a Nightly filename',
    { skip: process.platform === 'win32' },
    (t) => {
        const root = mkdtempSync(join(tmpdir(), 'webos-nightly-'));
        t.after(() => rmSync(root, { recursive: true, force: true }));
        const output = join(root, 'webos');
        mkdirSync(output);
        writeFileSync(join(output, 'repo.json'), 'stable');
        const id = 'com.iptvnator.tv.nightly';
        const bytes = ipk(root, id, '1.2.10');
        const pkg = nightlyPackage([nightly(10, bytes)]);
        buildRepository(pkg, bytes, output);
        const {
            packages: [{ manifest }],
        } = JSON.parse(readFileSync(join(output, 'nightly/repo.json'), 'utf8'));
        assert.equal(manifest.id, id);
        assert.equal(manifest.version, '1.2.10');
        assert.equal(manifest.ipkUrl, pkg.url);
        assert.equal(
            manifest.iconUri,
            'https://4gray.github.io/iptvnator/webos/nightly/icon.png'
        );
        assert.equal(manifest.ipkHash.sha256, pkg.digest.slice(7));
        assert.equal(readFileSync(join(output, 'repo.json'), 'utf8'), 'stable');
        const wrong = ipk(root, id, '1.2.11');
        assert.throws(
            () =>
                buildRepository(
                    nightlyPackage([nightly(10, wrong)]),
                    wrong,
                    output
                ),
            /Unexpected TV version/
        );
        const path = join(root, 'usr/palm/applications', id, 'appinfo.json');
        const info = JSON.parse(readFileSync(path, 'utf8'));
        writeFileSync(
            path,
            JSON.stringify({ ...info, id: 'com.iptvnator.tv.prototype' })
        );
        const stable = archive(root);
        assert.throws(
            () =>
                buildRepository(
                    nightlyPackage([nightly(11, stable)]),
                    stable,
                    output
                ),
            /Unexpected webOS app ID/
        );
    }
);

test(
    'Pages links to the versioned release IPK with its real version, icon and digest',
    { skip: process.platform === 'win32' },
    (t) => {
        const root = mkdtempSync(join(tmpdir(), 'webos-repo-'));
        t.after(() => rmSync(root, { recursive: true, force: true }));
        const id = 'com.iptvnator.tv.prototype';
        const output = join(root, 'webos');
        for (const [version, tv] of [
            ['0.26.0', '0.1.25'],
            ['1.2.3', '1.2.3'],
        ]) {
            const bytes = ipk(root, id, tv);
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

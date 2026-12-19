import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const repository = '4gray/iptvnator';
const sourceUrl = `https://github.com/${repository}`;
const base = 'https://4gray.github.io/iptvnator/webos';
const appId = 'com.iptvnator.tv.prototype';

export function stablePackage(release) {
    assert.equal(release.draft, false);
    assert.equal(release.prerelease, false);
    assert.ok(release.published_at, 'Expected a published release');
    assert.match(release.tag_name, /^v\d+\.\d+\.\d+$/);
    const version = release.tag_name.slice(1);
    const name = `iptvnator-tv-webos-${version}.ipk`;
    const asset = release.assets.find((item) => item.name === name);
    assert.ok(asset && asset.state === 'uploaded', `Missing uploaded ${name}`);
    assert.match(asset.digest, /^sha256:[a-f0-9]{64}$/);
    return {
        version,
        name,
        digest: asset.digest,
        url: `${sourceUrl}/releases/download/${release.tag_name}/${name}`,
    };
}

function readPayload(bytes) {
    const temp = mkdtempSync(join(tmpdir(), 'webos-ipk-'));
    try {
        const path = join(temp, 'app.ipk');
        writeFileSync(path, bytes);
        return execFileSync('ar', ['p', path, 'data.tar.gz'], {
            maxBuffer: 32 * 1024 * 1024,
        });
    } finally {
        rmSync(temp, { recursive: true, force: true });
    }
}

// Read only known files from the published IPK. The site checkout may
// already have a different version, icon or title.
export function buildRepository(pkg, bytes, output) {
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    assert.equal('sha256:' + sha256, pkg.digest, 'IPK checksum mismatch');
    const data = readPayload(bytes);
    const read = (file) =>
        execFileSync(
            'tar',
            ['-xzOf', '-', `usr/palm/applications/${appId}/${file}`],
            { input: data }
        );
    const { id, title, type, version, icon } = JSON.parse(
        read('appinfo.json').toString()
    );
    assert.equal(id, appId);
    assert.equal(type, 'web');
    assert.ok(title);
    assert.equal(icon, 'icon.png');
    // v0.26.0 shipped before TV and desktop versioning were unified.
    assert.equal(
        version,
        pkg.version === '0.26.0' ? '0.1.25' : pkg.version,
        'Unexpected TV version'
    );
    mkdirSync(output, { recursive: true });
    const iconName = 'icon.png';
    writeFileSync(join(output, iconName), read(icon));
    const iconUri = `${base}/${iconName}`;
    const shortDescription = `IPTVnator TV · Stable v${pkg.version}`;
    const manifest = {
        id,
        title,
        version,
        type,
        iconUri,
        appDescription: shortDescription,
        sourceUrl,
        rootRequired: false,
        // Cached catalogs must keep working across Pages deployments.
        ipkUrl: pkg.url,
        ipkHash: { sha256 },
    };
    const catalog = {
        paging: { page: 1, count: 1, maxPage: 1, itemsTotal: 1 },
        packages: [{ id, title, shortDescription, iconUri, manifest }],
    };
    writeFileSync(
        join(output, 'repo.json'),
        JSON.stringify(catalog, null, 2) + '\n'
    );
}

if (import.meta.main) {
    const release = JSON.parse(
        execFileSync('gh', ['api', `repos/${repository}/releases/latest`], {
            encoding: 'utf8',
        })
    );
    const pkg = stablePackage(release);
    const response = await fetch(pkg.url, {
        signal: AbortSignal.timeout(60000),
    });
    assert.ok(
        response.ok,
        `Downloading ${pkg.name} failed: ${response.status}`
    );
    buildRepository(
        pkg,
        Buffer.from(await response.arrayBuffer()),
        'dist/apps/website/webos'
    );
    console.log(`Published package verified: ${pkg.name} (${pkg.digest})`);
}

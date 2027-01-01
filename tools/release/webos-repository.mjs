import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const repository = '4gray/iptvnator';
const sourceUrl = `https://github.com/${repository}`;
const base = 'https://4gray.github.io/iptvnator/webos';
const nightlyId = 'com.iptvnator.tv.nightly';
const nightlyServerClientId = `${nightlyId}.serverclient`;
const nightlyTag = /^v(\d+)\.(\d+)\.\d+-nightly\.\d{8}\.([1-9]\d{0,8})$/;

function releaseAsset(release, name, repo) {
    const asset = release.assets.find((item) => item.name === name);
    assert.ok(asset && asset.state === 'uploaded', `Missing uploaded ${name}`);
    assert.match(asset.digest, /^sha256:[a-f0-9]{64}$/);
    return {
        name,
        digest: asset.digest,
        url: `https://github.com/${repo}/releases/download/${release.tag_name}/${name}`,
    };
}

export function stablePackage(release) {
    assert.equal(release.draft, false);
    assert.equal(release.prerelease, false);
    assert.ok(release.published_at, 'Expected a published release');
    assert.match(release.tag_name, /^v\d+\.\d+\.\d+$/);
    const version = release.tag_name.slice(1);
    return {
        ...releaseAsset(
            release,
            `iptvnator-tv-webos-${version}.ipk`,
            repository
        ),
        appId: 'com.iptvnator.tv.prototype',
        // v0.26.0 shipped before TV and desktop versioning were unified.
        tvVersion: version === '0.26.0' ? '0.1.25' : version,
        label: `Stable v${version}`,
        directory: '',
    };
}

function publishedNightlies(releases) {
    // Release listing order also includes drafts and older builds re-published
    // later. Follow the publisher's numeric tag ordering, including run number.
    const candidates = releases.filter(
        (release) =>
            release.draft === false &&
            release.prerelease === true &&
            release.published_at &&
            nightlyTag.test(release.tag_name)
    );
    assert.ok(candidates.length, 'No published nightly releases');
    candidates.sort((a, b) =>
        b.tag_name.localeCompare(a.tag_name, 'en', { numeric: true })
    );
    return candidates;
}

function nightlyTvVersion(release) {
    const [, major, minor, run] = nightlyTag.exec(release.tag_name);
    return `${major}.${minor}.${run}`;
}

export function nightlyPackage(releases) {
    const candidates = publishedNightlies(releases);
    const latest = candidates[0];
    // Bootstrap on the first Pages push, before the first isolated IPK exists.
    // Previous nightly assets used the Stable ID and must never be offered.
    if (
        candidates.every((release) =>
            release.assets.some(
                ({ name }) =>
                    name ===
                    `iptvnator-tv-webos-${release.tag_name.slice(1)}.ipk`
            )
        )
    )
        return undefined;
    const tvVersion = nightlyTvVersion(latest);
    return {
        ...releaseAsset(
            latest,
            `${nightlyId}_${tvVersion}_all.ipk`,
            repository + '-nightly'
        ),
        appId: nightlyId,
        tvVersion,
        label: `Nightly ${latest.tag_name}`,
        directory: 'nightly',
    };
}

export function nightlyServerClientPackage(releases) {
    const candidates = publishedNightlies(releases);
    const name = (release) =>
        `${nightlyServerClientId}_${nightlyTvVersion(release)}_all.ipk`;
    // The Pages build can run before this opt-in variant has ever published.
    // Once introduced, require it in the newest release, just like Nightly;
    // never fall back to a different application ID or an older package.
    if (
        !candidates.some((release) =>
            release.assets.some((asset) => asset.name === name(release))
        )
    )
        return undefined;
    const latest = candidates[0];
    return {
        ...releaseAsset(latest, name(latest), repository + '-nightly'),
        appId: nightlyServerClientId,
        tvVersion: nightlyTvVersion(latest),
        label: `Nightly Server Client ${latest.tag_name}`,
        directory: 'nightly-serverclient',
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
    const { appId } = pkg;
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
    assert.equal(id, appId, 'Unexpected webOS app ID');
    assert.equal(type, 'web');
    assert.ok(title);
    assert.equal(icon, 'icon.png');
    assert.equal(version, pkg.tvVersion, 'Unexpected TV version');
    const folder = join(output, pkg.directory);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, icon), read(icon));
    const iconUri = [base, pkg.directory, icon].filter(Boolean).join('/');
    const shortDescription = `IPTVnator TV · ${pkg.label}`;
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
        join(folder, 'repo.json'),
        JSON.stringify(catalog, null, 2) + '\n'
    );
}

async function publish(pkg) {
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

function github(path) {
    return JSON.parse(
        execFileSync('gh', ['api', `repos/${path}`], {
            encoding: 'utf8',
            maxBuffer: 16 * 1024 * 1024,
        })
    );
}

if (import.meta.main) {
    await publish(stablePackage(github(`${repository}/releases/latest`)));
    // The publisher retains 20 nightlies. Leave room for incomplete drafts.
    const releases = github(`${repository}-nightly/releases?per_page=100`);
    const nightly = nightlyPackage(releases);
    if (nightly) await publish(nightly);
    else console.log('Waiting for the first separate Nightly TV package.');
    const serverClient = nightlyServerClientPackage(releases);
    if (serverClient) await publish(serverClient);
    else console.log('Waiting for the first Nightly Server Client TV package.');
}

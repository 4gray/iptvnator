import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
    existsSync,
    mkdtempSync,
    mkdirSync,
    readFileSync,
    rmSync,
    statSync,
    utimesSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import {
    backfillIndex,
    releasesFromChangelog,
} from './release-index-changelog.mjs';
import { extractPublicSection } from './extract-changelog-section.mjs';
import {
    checkIndexFiles,
    readIndex,
    readReleaseFiles,
    writeIndex,
} from './release-index-store.mjs';
import {
    archivedNotes,
    digest,
    emptyIndex,
    noteFingerprint,
    releaseFromNotes,
    serializeIndex,
    upsertRelease,
    validateIndex,
} from './release-index.mjs';
import { parseNote } from './release-notes.mjs';

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..'
);
const temporary = [];
after(() =>
    temporary.forEach((dir) => rmSync(dir, { recursive: true, force: true }))
);

function manifestPath() {
    const directory = mkdtempSync(path.join(tmpdir(), 'release-store-'));
    temporary.push(directory);
    return path.join(directory, 'release-index.json');
}

function release(version = '1.2.0', body = 'Choose a track.') {
    return releaseFromNotes(
        [
            parseNote(
                `---\ntype: feature\narea: playback\nhighlight: Audio choices\n---\n${body}`,
                '.changes/audio.md'
            ),
        ],
        { version, date: '2026-12-07' }
    );
}

test('split storage is a compact manifest and round-trips complete release documents', () => {
    const filename = manifestPath();
    const index = upsertRelease(
        upsertRelease(emptyIndex(), release()),
        release('1.1.0')
    );
    writeIndex(filename, index);
    const manifest = JSON.parse(readFileSync(filename, 'utf8'));
    assert.equal(manifest.schemaVersion, 2);
    assert.ok(manifest.releases.every((entry) => !('entries' in entry)));
    assert.equal(manifest.releases[0].file, 'releases/1.2.0.json');
    assert.equal(manifest.releases[0].entryCount, 1);
    assert.deepEqual(readIndex(filename), index);
    assert.doesNotThrow(() => checkIndexFiles(filename, index));

    const unchanged = path.join(path.dirname(filename), 'releases/1.1.0.json');
    utimesSync(unchanged, new Date('2020-01-01'), new Date('2020-01-01'));
    const mtime = statSync(unchanged).mtimeMs;
    writeIndex(
        filename,
        upsertRelease(index, release('1.2.0', 'Choose a different track.'))
    );
    assert.equal(statSync(unchanged).mtimeMs, mtime);
    assert.equal(
        readIndex(filename).releases[0].entries[0].body,
        'Choose a different track.'
    );
});

test('legacy monolithic storage migrates without losing note metadata or versions', () => {
    const filename = manifestPath();
    const index = upsertRelease(
        upsertRelease(emptyIndex(), release()),
        release('1.1.0')
    );
    writeFileSync(filename, serializeIndex(index));
    assert.deepEqual(readIndex(filename), index);
    writeIndex(filename, readReleaseFiles(filename));
    assert.deepEqual(readIndex(filename), index);
    assert.equal(JSON.parse(readFileSync(filename, 'utf8')).schemaVersion, 2);
    assert.equal(
        readIndex(filename).releases[0].entries[0].highlight,
        'Audio choices'
    );
});

test('strict reads reject edits, missing files and path traversal; rebuild accepts validated edits', () => {
    const filename = manifestPath();
    writeIndex(filename, upsertRelease(emptyIndex(), release()));
    const document = path.join(path.dirname(filename), 'releases/1.2.0.json');
    const saved = readFileSync(document, 'utf8');
    writeFileSync(
        document,
        saved.replace('Choose a track.', 'Select a track.')
    );
    assert.throws(() => readIndex(filename), /stale|changed/);
    assert.throws(() => readReleaseFiles(filename), /stale/);
    const edited = JSON.parse(readFileSync(document, 'utf8'));
    edited.source.digest = noteFingerprint(archivedNotes(edited));
    writeFileSync(document, `${JSON.stringify(edited, null, 2)}\n`);
    writeIndex(filename, readReleaseFiles(filename));
    assert.equal(
        readIndex(filename).releases[0].entries[0].body,
        'Select a track.'
    );
    rmSync(document);
    assert.throws(() => readReleaseFiles(filename), /Missing indexed release/);
    assert.throws(() => readIndex(filename));
    const manifest = JSON.parse(readFileSync(filename, 'utf8'));
    manifest.releases[0].file = '../../outside.json';
    writeFileSync(filename, JSON.stringify(manifest));
    assert.throws(() => readIndex(filename), /Invalid release manifest path/);
});

test('check detects unlisted documents and schema mismatches without rewriting them', () => {
    const filename = manifestPath();
    const index = upsertRelease(emptyIndex(), release());
    writeIndex(filename, index);
    const extra = path.join(path.dirname(filename), 'releases/1.1.0.json');
    const record = JSON.parse(
        readFileSync(path.join(path.dirname(filename), 'releases/1.2.0.json'))
    );
    record.version = '1.1.0';
    record.tag = 'v1.1.0';
    writeFileSync(extra, JSON.stringify(record));
    assert.throws(() => readIndex(filename), /differ from the manifest/);
    assert.throws(
        () => checkIndexFiles(filename, index),
        /differ from the manifest/
    );
    writeIndex(filename, readReleaseFiles(filename));
    assert.equal(readIndex(filename).releases.length, 2);
    record.schemaVersion = 999;
    writeFileSync(extra, JSON.stringify(record));
    assert.throws(() => readReleaseFiles(filename), /Invalid release document/);
    assert.equal(JSON.parse(readFileSync(extra)).schemaVersion, 999);
});

test('export joins split records into an aggregate JSON without filesystem writes', () => {
    const filename = manifestPath();
    const index = upsertRelease(emptyIndex(), release());
    writeIndex(filename, index);
    const before = readFileSync(filename, 'utf8');
    const result = spawnSync(
        process.execPath,
        [
            path.join(root, 'tools/release/build-release-index.mjs'),
            '--export',
            '--output',
            filename,
        ],
        { encoding: 'utf8' }
    );
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), index);
    assert.equal(readFileSync(filename, 'utf8'), before);
});

test('publication records require per-entry evidence and survive changelog-only backfill', () => {
    const record = release();
    const sources = [
        {
            id: 'github',
            kind: 'github-release',
            url: 'https://github.com/4gray/iptvnator/releases/tag/v1.2.0',
            retrievedOn: '2026-12-07',
        },
    ];
    record.source = {
        kind: 'external',
        sources,
        digest: digest(JSON.stringify(sources)),
    };
    record.publishedAt = '2026-12-07T10:00:00Z';
    record.limitations = ['Synthetic announcement, not a full commit history.'];
    record.entries[0].evidence = [{ source: 'github', section: 'Features' }];
    const index = upsertRelease(emptyIndex(), record);
    assert.doesNotThrow(() => validateIndex(index));
    const parsed = backfillIndex(
        '# 1.2.0 (2026-12-07)\n### Features\n- A shorter description.',
        index
    );
    assert.deepEqual(parsed, index);
    record.entries[0].evidence = [{ source: 'missing', section: 'Features' }];
    assert.throws(
        () => validateIndex(index),
        /Missing historical entry evidence/
    );
});

test('published history includes all twelve stable tags and traces website evidence to source sections', () => {
    const index = readIndex(
        path.join(root, 'tools/release/release-index.json')
    );
    const historical = index.releases.filter(
        (record) => record.source.kind === 'external'
    );
    assert.deepEqual(
        historical.map((record) => record.version).sort(),
        [
            '0.13.0',
            '0.14.0',
            '0.15.0',
            '0.15.1',
            '0.16.0',
            '0.17.0',
            '0.17.1',
            '0.18.0',
            '0.19.0',
            '0.20.0',
            '0.21.0',
            '0.22.0',
        ].sort()
    );
    for (const record of historical) {
        assert.ok(record.entries.length > 0);
        assert.equal(
            new Set(
                record.entries.map((entry) => `${entry.area}:${entry.body}`)
            ).size,
            record.entries.length
        );
        assert.equal(record.publishedAt.slice(0, 10), record.date);
        assert.ok(
            record.entries.every(
                (entry) =>
                    !/USDT|TRC20|@[a-z0-9]|user-attachments/i.test(entry.body)
            )
        );
        for (const source of record.source.sources.filter(
            (source) => source.kind === 'website-post'
        )) {
            assert.ok(existsSync(path.join(root, source.path)));
            assert.match(source.revision, /^[a-f0-9]{40}$/);
            assert.match(source.contentDigest, /^[a-f0-9]{64}$/);
            const text = readFileSync(path.join(root, source.path), 'utf8');
            // A later editorial change must not invalidate citations to an older revision.
            if (digest(text) !== source.contentDigest) continue;
            for (const entry of record.entries)
                for (const evidence of entry.evidence.filter(
                    (ref) => ref.source === source.id
                )) {
                    assert.ok(
                        evidence.section
                            .split(' / ')
                            .every((section) => text.includes(section)),
                        `${record.version}: ${evidence.section}`
                    );
                }
        }
    }
    const mac = historical
        .find((record) => record.version === '0.21.0')
        .entries.find((entry) =>
            entry.body.includes('experimental Embedded MPV')
        );
    const linux = historical
        .find((record) => record.version === '0.22.0')
        .entries.find((entry) => entry.body.includes('system MPV'));
    assert.match(mac.body, /macOS-only/);
    assert.match(linux.body, /Snap and Flatpak/);
});

test('website evidence rejects missing or malformed snapshot fields even after citation rehashing', () => {
    const original = readIndex(
        path.join(root, 'tools/release/release-index.json')
    ).releases.find((record) => record.version === '0.21.0');
    for (const field of ['path', 'revision', 'contentDigest']) {
        for (const value of [undefined, '../outside', 'invalid']) {
            const record = structuredClone(original);
            const source = record.source.sources.find(
                (source) => source.kind === 'website-post'
            );
            if (value === undefined) delete source[field];
            else source[field] = value;
            record.source.digest = digest(
                JSON.stringify(record.source.sources)
            );
            assert.throws(
                () => validateIndex({ ...emptyIndex(), releases: [record] }),
                /Invalid historical source/
            );
        }
    }
});

test('corrected historical claims retain tagged evidence and platform or package limits', () => {
    const index = readIndex(
        path.join(root, 'tools/release/release-index.json')
    );
    for (const [version, id, expected] of [
        ['0.17.1', 'history:2', /imported playlist title/],
        [
            '0.17.0',
            'history:6',
            /Electron desktop.*not rendered in the browser\/PWA/,
        ],
        ['0.21.0', 'history:24', /disabled in Flatpak/],
        ['0.19.0', 'history:11', /Electron desktop.*browser\/PWA/],
        ['0.19.0', 'history:17', /Electron desktop.*browser\/PWA/],
        [
            '0.22.0',
            'history:11',
            /macOS, Windows NSIS and Linux AppImage.*other Linux packages.*browser handoff/,
        ],
    ]) {
        const record = index.releases.find(
            (record) => record.version === version
        );
        const entry = record.entries.find((entry) => entry.id === id);
        assert.match(entry.body, expected);
        const source = record.source.sources.find(
            (source) => source.kind === 'tagged-file'
        );
        assert.ok(source);
        assert.ok(entry.evidence.some((ref) => ref.source === source.id));
    }
});

test('Git attributes preserve manifest hashes under an autocrlf checkout', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'release-crlf-'));
    temporary.push(directory);
    mkdirSync(path.join(directory, 'tools/release'), { recursive: true });
    const filename = path.join(directory, 'tools/release/release-index.json');
    const index = upsertRelease(emptyIndex(), release());
    writeIndex(filename, index);
    writeFileSync(
        path.join(directory, '.gitattributes'),
        readFileSync(path.join(root, '.gitattributes'))
    );
    assert.equal(spawnSync('git', ['init', '-q', directory]).status, 0);
    for (const args of [
        ['-c', 'core.autocrlf=true', 'add', '.gitattributes', 'tools/release'],
        ['-c', 'core.autocrlf=true', 'checkout-index', '--force', '--all'],
    ]) {
        const result = spawnSync('git', args, {
            cwd: directory,
            encoding: 'utf8',
        });
        assert.equal(result.status, 0, result.stderr);
    }
    assert.ok(!readFileSync(filename, 'utf8').includes('\r\n'));
    assert.deepEqual(readIndex(filename), index);
});

test('legacy migration recovery retains additional split note records and their metadata', () => {
    const filename = manifestPath();
    const legacy = upsertRelease(emptyIndex(), release('1.1.0'));
    const complete = upsertRelease(legacy, release());
    writeIndex(filename, complete);
    // Split files survived, but publishing the schema-2 manifest was interrupted.
    writeFileSync(filename, serializeIndex(legacy));
    assert.throws(
        () => readIndex(filename),
        /additional split release documents/
    );
    assert.deepEqual(readReleaseFiles(filename), complete);
    const changelogPath = path.join(path.dirname(filename), 'CHANGELOG.md');
    writeFileSync(
        changelogPath,
        '# 1.2.0 (2026-12-07)\n### Features\n- **playback** — Choose a track.\n# 1.1.0 (2026-12-07)\n### Features\n- **playback** — Choose a track.\n'
    );
    const result = spawnSync(
        process.execPath,
        [
            path.join(root, 'tools/release/build-release-index.mjs'),
            '--changelog',
            changelogPath,
            '--output',
            filename,
        ],
        { encoding: 'utf8' }
    );
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(readIndex(filename), complete);
    assert.equal(
        readIndex(filename).releases[0].entries[0].highlight,
        'Audio choices'
    );
});

test('legacy migration conflicts stop strict reads and recovery before either record is overwritten', () => {
    const filename = manifestPath();
    const legacy = upsertRelease(emptyIndex(), release());
    const updated = structuredClone(legacy);
    updated.releases[0].entries[0].highlight = 'Updated archived highlight';
    updated.releases[0].source.digest = noteFingerprint(
        archivedNotes(updated.releases[0])
    );
    writeIndex(filename, updated);
    const document = path.join(path.dirname(filename), 'releases/1.2.0.json');
    const savedDocument = readFileSync(document, 'utf8');
    const savedLegacy = serializeIndex(legacy);
    writeFileSync(filename, savedLegacy);
    for (const read of [readIndex, readReleaseFiles])
        assert.throws(
            () => read(filename),
            /Conflicting legacy and split release/
        );
    const changelogPath = path.join(path.dirname(filename), 'CHANGELOG.md');
    writeFileSync(
        changelogPath,
        '# 1.2.0 (2026-12-07)\n### Features\n- **playback** — Choose a track.\n'
    );
    const result = spawnSync(
        process.execPath,
        [
            path.join(root, 'tools/release/build-release-index.mjs'),
            '--changelog',
            changelogPath,
            '--output',
            filename,
        ],
        { encoding: 'utf8' }
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Conflicting legacy and split release/);
    assert.equal(readFileSync(document, 'utf8'), savedDocument);
    assert.equal(readFileSync(filename, 'utf8'), savedLegacy);
});

test('backfill stops historical entries at a top-level appendix', () => {
    const source =
        '# 1.2.0 (2026-12-07)\n### Fixes\n- **playback** — A real fix.\n\n# Appendix\n### Fixes\n- **docs** — A separate appendix bullet.\n';
    const record = releasesFromChangelog(source)[0];
    assert.equal(record.entries.length, 1);
    assert.equal(record.entries[0].body, 'A real fix.');
    assert.equal(
        record.source.digest,
        digest(source.slice(0, source.indexOf('# Appendix')).trim())
    );
    assert.equal(
        extractPublicSection(source, '1.2.0'),
        '### Fixes\n- **playback** — A real fix.'
    );
    const filename = manifestPath();
    const changelogPath = path.join(path.dirname(filename), 'CHANGELOG.md');
    writeFileSync(changelogPath, source);
    const result = spawnSync(
        process.execPath,
        [
            path.join(root, 'tools/release/build-release-index.mjs'),
            '--changelog',
            changelogPath,
            '--output',
            filename,
        ],
        { encoding: 'utf8' }
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readIndex(filename).releases[0].entries.length, 1);
});

test('rebuild rejects missing or altered authored metadata before publishing a new manifest', () => {
    const filename = manifestPath();
    const index = upsertRelease(emptyIndex(), release());
    writeIndex(filename, index);
    const document = path.join(path.dirname(filename), 'releases/1.2.0.json');
    const savedDocument = readFileSync(document, 'utf8');
    const savedManifest = readFileSync(filename, 'utf8');
    const changelogPath = path.join(path.dirname(filename), 'CHANGELOG.md');
    writeFileSync(
        changelogPath,
        '# 1.2.0 (2026-12-07)\n### Features\n- **playback** — Choose a track.\n'
    );
    for (const change of [
        (record) => {
            record.entries = [];
        },
        (record) => {
            record.entries[0].body = 'Accidentally changed.';
        },
        (record) => {
            record.entries[0].highlight = null;
        },
    ]) {
        const record = JSON.parse(savedDocument);
        change(record);
        const corrupted = JSON.stringify(record, null, 2) + '\n';
        writeFileSync(document, corrupted);
        const result = spawnSync(
            process.execPath,
            [
                path.join(root, 'tools/release/build-release-index.mjs'),
                '--changelog',
                changelogPath,
                '--output',
                filename,
            ],
            { encoding: 'utf8' }
        );
        assert.equal(result.status, 1);
        assert.match(result.stderr, /metadata is stale or empty/);
        assert.equal(readFileSync(filename, 'utf8'), savedManifest);
        assert.equal(readFileSync(document, 'utf8'), corrupted);
        assert.throws(() => readIndex(filename), /metadata is stale or empty/);
    }
    writeFileSync(document, savedDocument);
    assert.deepEqual(readIndex(filename), index);
});

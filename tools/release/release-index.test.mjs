import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    symlinkSync,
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
import {
    assertNotesIndexed,
    emptyIndex,
    releaseFromNotes,
    serializeIndex,
    upsertRelease,
} from './release-index.mjs';
import { readIndex, writeIndex } from './release-index-store.mjs';
import { parseNote } from './release-notes.mjs';
import { extractPublicSection } from './extract-changelog-section.mjs';

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..'
);
const temporary = [];
const repo = 'https://github.com/4gray/iptvnator';
const changelog = `# Changelog
<!-- next-release -->
# [1.2.0](${repo}/compare/v1.1.1...v1.2.0) (2026-12-07)
- **Overview**: an editorial summary, not another feature.
### Features
- **playback** — Choose an audio track. ([#12](${repo}/pull/12), closes [#9](${repo}/issues/9))
  The choice survives a channel change.
<details>
<summary>Internal changes</summary>
- **build** — Preserve build metadata. ([abcdef0](${repo}/commit/abcdef0123456789abcdef0123456789abcdef01))
</details>
## [1.1.1](${repo}/compare/v1.1.0...v1.1.1) (2026-12-01)
### Important change
Storage moves to a new location.
Existing data is retained.
### Bug Fixes
* **epg:** Keep the guide. ([abcdef0](${repo}/commit/**abcdef0123456789abcdef0123456789abcdef01**))
### Reverts
* Revert an earlier change.
# 1.1.0 (2026-11-01)
* An entry with unknown category and area.
`;

after(() =>
    temporary.forEach((dir) => rmSync(dir, { recursive: true, force: true }))
);

test('backfill keeps modern, legacy, internal and unclassified evidence without editorial duplicates', () => {
    const releases = releasesFromChangelog(changelog.replaceAll('\n', '\r\n'));
    assert.deepEqual(
        releases.map((r) => [r.version, r.entries.length]),
        [
            ['1.2.0', 2],
            ['1.1.1', 3],
            ['1.1.0', 1],
        ]
    );
    const feature = releases[0].entries[0];
    assert.equal(feature.type, 'feature');
    assert.equal(feature.area, 'playback');
    assert.match(feature.body, /survives a channel change/);
    assert.deepEqual(feature.issues, [9]);
    assert.deepEqual(feature.pullRequests, [12]);
    assert.equal(releases[0].entries[1].type, 'internal');
    assert.equal(releases[1].entries[0].type, 'breaking');
    assert.match(releases[1].entries[0].body, /Existing data is retained/);
    assert.equal(releases[1].entries[1].area, 'epg');
    assert.deepEqual(releases[1].entries[1].commits, [
        'abcdef0123456789abcdef0123456789abcdef01',
    ]);
    assert.equal(releases[1].entries[2].type, 'revert');
    assert.equal(releases[2].entries[0].type, null);
    assert.ok(releases[2].entries[0].unavailableFields.includes('area'));
    assert.equal(feature.highlight, null);
    assert.ok(feature.unavailableFields.includes('highlight'));
    const sourceLine = changelog
        .slice(changelog.indexOf('# [1.2.0]'))
        .split('\n')[feature.sectionLine - 1];
    assert.match(sourceLine, /Choose an audio track/);
});

test('backfill rejects duplicate versions, invalid dates and missing release sections', () => {
    assert.throws(
        () => backfillIndex('# Changelog\nNo releases'),
        /No release sections/
    );
    assert.throws(
        () => backfillIndex(changelog + '# 1.2.0 (2026-12-07)\n'),
        /Duplicate/
    );
    assert.throws(
        () => backfillIndex(changelog.replace('2026-12-07', '2026-02-30')),
        /Invalid release identity/
    );
});

test('original note metadata survives lossy history rebuild and consumption detects edited notes', () => {
    const note = parseNote(
        '---\ntype: feature\narea: playback\nhighlight: Audio choices\nissues: [9]\n---\nChoose a track.',
        '.changes/audio.md'
    );
    const links = new Map([
        [note.sourcePath, { pr: 12, commit: 'a'.repeat(40) }],
    ]);
    const release = releaseFromNotes([note], {
        version: '1.2.0',
        date: '2026-12-07',
        links,
    });
    const index = backfillIndex(
        changelog,
        upsertRelease(emptyIndex(), release)
    );
    assert.deepEqual(index.releases[0], release);
    assert.equal(index.releases[0].entries[0].highlight, 'Audio choices');
    assert.deepEqual(index.releases[0].entries[0].commits, ['a'.repeat(40)]);
    assert.doesNotThrow(() => assertNotesIndexed(index, [note], '1.2.0'));
    const damaged = structuredClone(index);
    damaged.releases[0].entries = [];
    assert.throws(() => assertNotesIndexed(damaged, [note], '1.2.0'), /stale/);
    assert.throws(
        () =>
            assertNotesIndexed(index, [{ ...note, body: 'Changed.' }], '1.2.0'),
        /stale/
    );
    assert.throws(() => assertNotesIndexed(index, [note], '1.3.0'), /missing/);
    assert.equal(
        serializeIndex(backfillIndex(changelog, index)),
        serializeIndex(index)
    );
});

function fixture() {
    const dir = mkdtempSync(path.join(tmpdir(), 'release-index-'));
    temporary.push(dir);
    mkdirSync(path.join(dir, 'tools/release'), { recursive: true });
    mkdirSync(path.join(dir, '.changes'));
    for (const name of readdirSync(path.join(root, 'tools/release'))) {
        if (name.endsWith('.mjs') || name === 'screenshots.manifest.json') {
            cpSync(
                path.join(root, 'tools/release', name),
                path.join(dir, 'tools/release', name)
            );
        }
    }
    writeFileSync(path.join(dir, 'CHANGELOG.md'), changelog);
    writeFileSync(path.join(dir, 'package.json'), '{"version":"1.3.0"}');
    writeFileSync(
        path.join(dir, '.changes/audio.md'),
        '---\ntype: feature\narea: playback\nhighlight: Audio choices\n---\nChoose a track.\n'
    );
    return dir;
}

function run(dir, script, args = []) {
    return spawnSync(
        process.execPath,
        [path.join(dir, 'tools/release', script), ...args],
        { cwd: dir, encoding: 'utf8' }
    );
}

test('release CLI writes changelog and index together, then consumes only indexed notes', () => {
    const dir = fixture();
    const note = path.join(dir, '.changes/audio.md');
    const index = path.join(dir, 'tools/release/release-index.json');
    let result = run(dir, 'build-release-notes.mjs', ['--consume']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /missing or stale/);
    assert.ok(existsSync(note));
    result = run(dir, 'build-release-notes.mjs', [
        '--format',
        'changelog',
        '--date',
        '2026-12-07',
    ]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(
        readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8'),
        /# (?:\[)?1\.3\.0/
    );
    assert.equal(
        readIndex(index).releases[0].entries[0].highlight,
        'Audio choices'
    );
    const previous = readFileSync(index, 'utf8');
    assert.equal(
        run(dir, 'build-release-notes.mjs', [
            '--format',
            'changelog',
            '--date',
            '2026-12-07',
        ]).status,
        0
    );
    assert.equal(readFileSync(index, 'utf8'), previous);
    assert.equal(run(dir, 'build-release-index.mjs', ['--check']).status, 0);
    assert.equal(run(dir, 'build-release-notes.mjs', ['--consume']).status, 0);
    assert.ok(!existsSync(note));
    assert.equal(readFileSync(index, 'utf8'), previous);
});

test('index-only preview preserves notes and changelog; changed notes stop the entire consume batch', () => {
    const dir = fixture();
    const result = run(dir, 'build-release-notes.mjs', [
        '--format',
        'index',
        '--date',
        '2026-12-07',
    ]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(
        readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8'),
        changelog
    );
    const manifest = JSON.parse(
        readFileSync(path.join(dir, 'tools/release/release-index.json'))
    );
    const target = path.join(
        dir,
        'tools/release',
        manifest.releases.find((r) => r.version === '1.3.0').file
    );
    const saved = readFileSync(target, 'utf8');
    writeFileSync(target, saved.replace('Choose a track.', 'A changed track.'));
    assert.equal(run(dir, 'build-release-notes.mjs', ['--consume']).status, 1);
    assert.ok(existsSync(path.join(dir, '.changes/audio.md')));
    writeFileSync(target, saved);
    writeFileSync(
        path.join(dir, '.changes/another.md'),
        '---\ntype: fix\narea: playback\n---\nAnother change.'
    );
    assert.equal(run(dir, 'build-release-notes.mjs', ['--consume']).status, 1);
    assert.ok(existsSync(path.join(dir, '.changes/audio.md')));
    assert.ok(existsSync(path.join(dir, '.changes/another.md')));
});

test('backfill CLI is repeatable and check is read-only and detects stale history', () => {
    const dir = fixture();
    assert.equal(run(dir, 'build-release-index.mjs').status, 0);
    const filename = path.join(dir, 'tools/release/release-index.json');
    const original = readFileSync(filename, 'utf8');
    assert.equal(run(dir, 'build-release-index.mjs', ['--check']).status, 0);
    writeFileSync(
        path.join(dir, 'CHANGELOG.md'),
        changelog.replace('Choose an audio track.', 'Select an audio track.')
    );
    assert.equal(run(dir, 'build-release-index.mjs', ['--check']).status, 1);
    assert.equal(readFileSync(filename, 'utf8'), original);
    assert.equal(run(dir, 'build-release-index.mjs').status, 0);
    assert.notEqual(readFileSync(filename, 'utf8'), original);
    writeFileSync(filename, '{"schemaVersion":999}');
    assert.equal(run(dir, 'build-release-index.mjs').status, 1);
    assert.equal(readFileSync(filename, 'utf8'), '{"schemaVersion":999}');
});

test('committed historical index covers every source section and stays reproducible', () => {
    const history = readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
    const filename = path.join(root, 'tools/release/release-index.json');
    const index = readIndex(filename);
    const checked = run(root, 'build-release-index.mjs', ['--check']);
    assert.equal(checked.status, 0, checked.stderr);
    for (const release of releasesFromChangelog(history)) {
        assert.ok(index.releases.some((r) => r.version === release.version));
    }
});

test('index-only previews cannot consume notes without a matching changelog', () => {
    const dir = fixture();
    assert.equal(
        run(dir, 'build-release-notes.mjs', ['--format', 'index']).status,
        0
    );
    const result = run(dir, 'build-release-notes.mjs', ['--consume']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Changelog.*missing or stale/);
    assert.ok(existsSync(path.join(dir, '.changes/audio.md')));
});

test('consumption rejects stale changelog text but allows editorial introductions', () => {
    const dir = fixture();
    assert.equal(
        run(dir, 'build-release-notes.mjs', ['--format', 'changelog']).status,
        0
    );
    const filename = path.join(dir, 'CHANGELOG.md');
    const original = readFileSync(filename, 'utf8');
    writeFileSync(
        filename,
        original.replace('Choose a track.', 'A stale description.')
    );
    assert.equal(run(dir, 'build-release-notes.mjs', ['--consume']).status, 1);
    assert.ok(existsSync(path.join(dir, '.changes/audio.md')));
    writeFileSync(
        filename,
        original.replace(
            '### Features',
            'An editorial introduction.\n\n### Features'
        )
    );
    assert.equal(run(dir, 'build-release-notes.mjs', ['--consume']).status, 0);
});

test('normal generation preserves surviving release documents when the manifest is lost', () => {
    const dir = fixture();
    assert.equal(
        run(dir, 'build-release-notes.mjs', ['--format', 'changelog']).status,
        0
    );
    const filename = path.join(dir, 'tools/release/release-index.json');
    const document = path.join(dir, 'tools/release/releases/1.3.0.json');
    const saved = readFileSync(document, 'utf8');
    rmSync(filename);
    const result = run(dir, 'build-release-notes.mjs', ['--format', 'index']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /manifest is missing/);
    assert.equal(readFileSync(document, 'utf8'), saved);
    assert.equal(run(dir, 'build-release-index.mjs').status, 0);
    assert.equal(
        readIndex(filename).releases[0].entries[0].highlight,
        'Audio choices'
    );
});

test('history checks and backfill reject deleted changelog source sections', () => {
    const dir = fixture();
    assert.equal(run(dir, 'build-release-index.mjs').status, 0);
    const filename = path.join(dir, 'tools/release/release-index.json');
    const saved = readFileSync(filename, 'utf8');
    writeFileSync(
        path.join(dir, 'CHANGELOG.md'),
        changelog.slice(0, changelog.indexOf('# 1.1.0'))
    );
    for (const args of [[], ['--check']]) {
        const result = run(dir, 'build-release-index.mjs', args);
        assert.equal(result.status, 1);
        assert.match(result.stderr, /Missing changelog source sections: 1.1.0/);
    }
    assert.equal(readFileSync(filename, 'utf8'), saved);
});

test('index previews cannot replace archived versions, but explicit temporary previews are allowed', () => {
    const dir = fixture();
    assert.equal(run(dir, 'build-release-index.mjs').status, 0);
    const filename = path.join(dir, 'tools/release/release-index.json');
    const saved = readFileSync(filename, 'utf8');
    const result = run(dir, 'build-release-notes.mjs', [
        '--format',
        'index',
        '--version',
        '1.2.0',
    ]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /already exists in release history/);
    assert.equal(readFileSync(filename, 'utf8'), saved);
    const preview = path.join(dir, 'preview/release-index.json');
    assert.equal(
        run(dir, 'build-release-notes.mjs', [
            '--format',
            'index',
            '--version',
            '1.2.0',
            '--index',
            preview,
        ]).status,
        0
    );
    assert.equal(
        readIndex(preview).releases[0].entries[0].highlight,
        'Audio choices'
    );
    assert.equal(readFileSync(filename, 'utf8'), saved);
});

test('Git tags protect note-backed releases from canonical generation', () => {
    const dir = fixture();
    assert.equal(
        run(dir, 'build-release-notes.mjs', ['--format', 'changelog']).status,
        0
    );
    assert.equal(spawnSync('git', ['init', '-q', dir]).status, 0);
    const blob = spawnSync('git', ['hash-object', '-w', '--stdin'], {
        cwd: dir,
        input: 'Synthetic release fixture',
        encoding: 'utf8',
    });
    assert.equal(blob.status, 0);
    assert.equal(
        spawnSync(
            'git',
            ['update-ref', 'refs/tags/v1.3.0', blob.stdout.trim()],
            { cwd: dir }
        ).status,
        0
    );
    for (const format of ['index', 'changelog']) {
        const result = run(dir, 'build-release-notes.mjs', [
            '--format',
            format,
        ]);
        assert.equal(result.status, 1);
        assert.match(result.stderr, /already exists in release history/);
    }
});

test('temporary index output cannot authorize destructive consumption', () => {
    const dir = fixture();
    const preview = path.join(dir, 'preview/release-index.json');
    assert.equal(
        run(dir, 'build-release-notes.mjs', [
            '--format',
            'index',
            '--index',
            preview,
        ]).status,
        0
    );
    const result = run(dir, 'build-release-notes.mjs', [
        '--consume',
        '--index',
        preview,
    ]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Custom indexes are previews/);
    assert.ok(existsSync(path.join(dir, '.changes/audio.md')));
});

test('consumption requires a heading accepted by the tag build extractor', () => {
    const dir = fixture();
    assert.equal(
        run(dir, 'build-release-notes.mjs', ['--format', 'changelog']).status,
        0
    );
    const filename = path.join(dir, 'CHANGELOG.md');
    writeFileSync(
        filename,
        readFileSync(filename, 'utf8').replace('# 1.3.0 (', '## 1.3.0 (')
    );
    const result = run(dir, 'build-release-notes.mjs', ['--consume']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /tag build extractor/);
    assert.ok(existsSync(path.join(dir, '.changes/audio.md')));
});

test('temporary manifests cannot share the tracked release-document directory', () => {
    const dir = fixture();
    assert.equal(run(dir, 'build-release-index.mjs').status, 0);
    const document = path.join(dir, 'tools/release/releases/1.2.0.json');
    const saved = readFileSync(document, 'utf8');
    const result = run(dir, 'build-release-notes.mjs', [
        '--format',
        'index',
        '--version',
        '1.2.0',
        '--index',
        path.join(dir, 'tools/release/preview.json'),
    ]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /separate directory/);
    assert.equal(readFileSync(document, 'utf8'), saved);
});

test('backfill previews reject canonical archive directories and symlink aliases', () => {
    const dir = fixture();
    assert.equal(run(dir, 'build-release-index.mjs').status, 0);
    const document = path.join(dir, 'tools/release/releases/1.2.0.json');
    const saved = readFileSync(document, 'utf8');
    const custom = path.join(dir, 'custom.md');
    writeFileSync(
        custom,
        changelog.replace('Choose an audio track.', 'A preview only.')
    );
    symlinkSync(
        path.join(dir, 'tools/release'),
        path.join(dir, 'alias'),
        'dir'
    );
    mkdirSync(path.join(dir, 'preview'));
    symlinkSync(
        path.join(dir, 'tools/release/releases'),
        path.join(dir, 'preview/releases'),
        'dir'
    );
    symlinkSync(
        path.join(dir, 'tools/release/release-index.json'),
        path.join(dir, 'preview/alias.json')
    );
    for (const output of [
        'tools/release/releases/1.2.0.json',
        'tools/release/releases/nested/index.json',
        'preview/alias.json',
        'tools/release/preview.json',
        'alias/preview.json',
        'preview/index.json',
    ]) {
        const result = run(dir, 'build-release-index.mjs', [
            '--changelog',
            custom,
            '--output',
            path.join(dir, output),
        ]);
        assert.equal(result.status, 1, output);
        assert.match(result.stderr, /separate directory/);
    }
    assert.equal(readFileSync(document, 'utf8'), saved);
});

test('recovery promotes an exact untagged changelog import back to original notes', () => {
    const dir = fixture();
    assert.equal(
        run(dir, 'build-release-notes.mjs', ['--format', 'changelog']).status,
        0
    );
    const index = path.join(dir, 'tools/release/release-index.json');
    rmSync(index);
    rmSync(path.join(dir, 'tools/release/releases/1.3.0.json'));
    assert.equal(run(dir, 'build-release-index.mjs').status, 0);
    assert.equal(readIndex(index).releases[0].source.kind, 'changelog');
    let result = run(dir, 'build-release-notes.mjs', ['--format', 'changelog']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readIndex(index).releases[0].source.kind, 'notes');
    result = run(dir, 'build-release-notes.mjs', ['--consume']);
    assert.equal(result.status, 0, result.stderr);
});

test('consumption verifies entries inside the actual tag-build section', () => {
    const dir = fixture();
    assert.equal(
        run(dir, 'build-release-notes.mjs', ['--format', 'changelog']).status,
        0
    );
    const filename = path.join(dir, 'CHANGELOG.md');
    writeFileSync(
        filename,
        readFileSync(filename, 'utf8').replace(
            '### Features',
            '# Editorial heading\n\n### Features'
        )
    );
    const result = run(dir, 'build-release-notes.mjs', ['--consume']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Changelog.*missing or stale/);
    assert.ok(existsSync(path.join(dir, '.changes/audio.md')));
});

test('interrupted consumption preserves the complete archive and safely retries remaining notes', () => {
    const dir = fixture();
    const second = path.join(dir, '.changes/second.md');
    writeFileSync(
        second,
        '---\ntype: fix\narea: playback\n---\nKeep the second change.'
    );
    assert.equal(
        run(dir, 'build-release-notes.mjs', ['--format', 'changelog']).status,
        0
    );
    const filename = path.join(dir, 'CHANGELOG.md');
    const original = readFileSync(filename, 'utf8');
    const index = path.join(dir, 'tools/release/release-index.json');
    const archive = readFileSync(index, 'utf8');
    rmSync(path.join(dir, '.changes/audio.md'));
    let result = run(dir, 'build-release-notes.mjs', ['--format', 'changelog']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /batch is incomplete/);
    assert.equal(readFileSync(filename, 'utf8'), original);
    writeFileSync(
        filename,
        original.replace('Choose a track.', 'Missing archived change.')
    );
    result = run(dir, 'build-release-notes.mjs', ['--consume']);
    assert.equal(result.status, 1);
    assert.ok(existsSync(second));
    writeFileSync(filename, original);
    result = run(dir, 'build-release-notes.mjs', ['--consume']);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(!existsSync(second));
    assert.equal(readFileSync(index, 'utf8'), archive);
    assert.equal(readIndex(index).releases[0].entries.length, 2);
    assert.equal(run(dir, 'build-release-notes.mjs', ['--consume']).status, 0);
});

test('custom index previews cannot rewrite the tracked changelog', () => {
    const dir = fixture();
    const result = run(dir, 'build-release-notes.mjs', [
        '--format',
        'changelog',
        '--index',
        path.join(dir, 'preview/index.json'),
    ]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /require --format index/);
    assert.equal(
        readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8'),
        changelog
    );
});

test('inline internal-summary text stays a verified note rather than a section marker', () => {
    const dir = fixture();
    writeFileSync(
        path.join(dir, '.changes/summary.md'),
        '---\ntype: feature\narea: playback\n---\nRender <summary>Internal changes</summary> literally.'
    );
    assert.equal(
        run(dir, 'build-release-notes.mjs', ['--format', 'changelog']).status,
        0
    );
    const filename = path.join(dir, 'CHANGELOG.md');
    const original = readFileSync(filename, 'utf8');
    writeFileSync(
        filename,
        original
            .split('\n')
            .filter((line) => !line.includes('Render <summary>'))
            .join('\n')
    );
    const result = run(dir, 'build-release-notes.mjs', ['--consume']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Changelog.*missing or stale/);
    assert.ok(existsSync(path.join(dir, '.changes/summary.md')));
    assert.ok(existsSync(path.join(dir, '.changes/audio.md')));
    writeFileSync(filename, original);
    assert.equal(run(dir, 'build-release-notes.mjs', ['--consume']).status, 0);
});

test('custom changelog writes require an isolated output archive', () => {
    const dir = fixture();
    assert.equal(run(dir, 'build-release-index.mjs').status, 0);
    const filename = path.join(dir, 'tools/release/release-index.json');
    const saved = readFileSync(filename, 'utf8');
    const custom = path.join(dir, 'custom.md');
    writeFileSync(
        custom,
        '# 9.0.0 (2026-12-07)\n### Features\n- **release** — A preview only.\n'
    );
    for (const extra of [[], ['--output', filename]]) {
        const result = run(dir, 'build-release-index.mjs', [
            '--changelog',
            custom,
            ...extra,
        ]);
        assert.equal(result.status, 1);
        assert.match(result.stderr, /separate directory/);
    }
    assert.equal(readFileSync(filename, 'utf8'), saved);
    assert.equal(run(dir, 'build-release-index.mjs', ['--check']).status, 0);
    const preview = path.join(dir, 'preview/index.json');
    const result = run(dir, 'build-release-index.mjs', [
        '--changelog',
        custom,
        '--output',
        preview,
    ]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readIndex(preview).releases[0].version, '9.0.0');
    assert.equal(readFileSync(filename, 'utf8'), saved);
});

test('an index-only preview can defer notes before first changelog preparation', () => {
    const dir = fixture();
    const second = path.join(dir, '.changes/second.md');
    writeFileSync(
        second,
        '---\ntype: fix\narea: playback\n---\nKeep the second change.'
    );
    assert.equal(
        run(dir, 'build-release-notes.mjs', ['--format', 'index']).status,
        0
    );
    const filename = path.join(dir, 'tools/release/release-index.json');
    assert.equal(
        readIndex(filename).releases[0].source.changelogPrepared,
        false
    );
    rmSync(path.join(dir, '.changes/audio.md'));
    const result = run(dir, 'build-release-notes.mjs', [
        '--format',
        'changelog',
    ]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(
        readIndex(filename).releases[0].source.changelogPrepared,
        true
    );
    assert.equal(readIndex(filename).releases[0].entries.length, 1);
    // Losing the changelog after preparation must not turn it back into a preview.
    writeFileSync(path.join(dir, 'CHANGELOG.md'), changelog);
    rmSync(second);
    writeFileSync(
        path.join(dir, '.changes/third.md'),
        '---\ntype: fix\narea: playback\n---\nA later change.'
    );
    const retry = run(dir, 'build-release-notes.mjs', [
        '--format',
        'changelog',
    ]);
    assert.equal(retry.status, 1);
    assert.match(retry.stderr, /batch is incomplete/);
    assert.equal(
        readIndex(filename).releases[0].entries[0].notePath,
        '.changes/second.md'
    );
});

test('index previews cannot downgrade a changelog section that has not been indexed yet', () => {
    const dir = fixture();
    const original = readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8');
    const result = run(dir, 'build-release-notes.mjs', [
        '--format',
        'index',
        '--version',
        '1.2.0',
    ]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /already exists in release history/);
    assert.ok(!existsSync(path.join(dir, 'tools/release/release-index.json')));
    assert.equal(
        readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8'),
        original
    );
});

test('interrupted preparation preserves the complete changelog until all notes are restored', () => {
    for (const prior of ['missing', 'historical', 'preview', 'prepared']) {
        const dir = fixture();
        const filename = path.join(dir, 'tools/release/release-index.json');
        if (prior === 'historical')
            assert.equal(run(dir, 'build-release-index.mjs').status, 0);
        if (['preview', 'prepared'].includes(prior))
            assert.equal(
                run(dir, 'build-release-notes.mjs', [
                    '--format',
                    prior === 'preview' ? 'index' : 'changelog',
                ]).status,
                0
            );
        const previous = existsSync(filename) ? readIndex(filename) : null;
        const second = path.join(dir, '.changes/second.md');
        const text =
            '---\ntype: fix\narea: playback\n---\nKeep the complete second change.';
        writeFileSync(second, text);
        assert.equal(
            run(dir, 'build-release-notes.mjs', ['--format', 'changelog'])
                .status,
            0
        );
        const changelogPath = path.join(dir, 'CHANGELOG.md');
        const saved = readFileSync(changelogPath, 'utf8');
        // Recreate interruption between the changelog and archive writes.
        if (previous) {
            writeIndex(filename, previous);
            if (
                !previous.releases.some(
                    (release) => release.version === '1.3.0'
                )
            )
                rmSync(path.join(dir, 'tools/release/releases/1.3.0.json'));
        } else {
            rmSync(filename);
            rmSync(path.join(dir, 'tools/release/releases'), {
                recursive: true,
            });
        }
        rmSync(second);
        const result = run(dir, 'build-release-notes.mjs', [
            '--format',
            'changelog',
        ]);
        assert.equal(result.status, 1, prior);
        assert.match(result.stderr, /differs from the complete note batch/);
        assert.equal(readFileSync(changelogPath, 'utf8'), saved);
        writeFileSync(second, text);
        const retry = run(dir, 'build-release-notes.mjs', [
            '--format',
            'changelog',
        ]);
        assert.equal(retry.status, 0, `${prior}: ${retry.stderr}`);
        assert.equal(readIndex(filename).releases[0].entries.length, 2);
        assert.equal(
            readIndex(filename).releases[0].entries.find(
                (entry) => entry.notePath === '.changes/audio.md'
            ).highlight,
            'Audio choices'
        );
    }
});

test('release-index check verifies consumed prepared notes against the tag-build section', () => {
    const dir = fixture();
    assert.equal(
        run(dir, 'build-release-notes.mjs', ['--format', 'changelog']).status,
        0
    );
    assert.equal(run(dir, 'build-release-notes.mjs', ['--consume']).status, 0);
    const filename = path.join(dir, 'CHANGELOG.md');
    const original = readFileSync(filename, 'utf8');
    const indexPath = path.join(dir, 'tools/release/release-index.json');
    const savedIndex = readFileSync(indexPath, 'utf8');
    assert.equal(run(dir, 'build-release-index.mjs', ['--check']).status, 0);
    const missingEntry = original
        .split('\n')
        .filter((line) => !line.includes('Choose a track.'))
        .join('\n');
    for (const changed of [
        changelog,
        missingEntry,
        original.replace('Choose a track.', 'A stale entry.'),
        original.replace('# 1.3.0 (', '## 1.3.0 ('),
    ]) {
        writeFileSync(filename, changed);
        const result = run(dir, 'build-release-index.mjs', ['--check']);
        assert.equal(result.status, 1);
        assert.match(result.stderr, /Changelog.*missing or stale/);
        assert.equal(readFileSync(filename, 'utf8'), changed);
        assert.equal(readFileSync(indexPath, 'utf8'), savedIndex);
    }
    writeFileSync(filename, original);
    assert.equal(run(dir, 'build-release-index.mjs', ['--check']).status, 0);
});

test('release-index check exempts pending previews and verifies legacy prepared records', () => {
    const dir = fixture();
    assert.equal(
        run(dir, 'build-release-notes.mjs', ['--format', 'index']).status,
        0
    );
    assert.equal(run(dir, 'build-release-index.mjs', ['--check']).status, 0);
    assert.equal(
        run(dir, 'build-release-notes.mjs', ['--format', 'changelog']).status,
        0
    );
    const filename = path.join(dir, 'tools/release/release-index.json');
    const index = readIndex(filename);
    delete index.releases[0].source.changelogPrepared;
    writeIndex(filename, index);
    assert.equal(run(dir, 'build-release-index.mjs', ['--check']).status, 0);
    writeFileSync(path.join(dir, 'CHANGELOG.md'), changelog);
    assert.equal(run(dir, 'build-release-index.mjs', ['--check']).status, 1);
});

test('complete prepared notes can be edited and regenerated without weakening recovery guards', () => {
    const dir = fixture();
    assert.equal(
        run(dir, 'build-release-notes.mjs', ['--format', 'changelog']).status,
        0
    );
    const note = path.join(dir, '.changes/audio.md');
    writeFileSync(
        note,
        readFileSync(note, 'utf8').replace(
            'Choose a track.',
            'Choose a different audio track.'
        )
    );
    const result = run(dir, 'build-release-notes.mjs', [
        '--format',
        'changelog',
    ]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(run(dir, 'build-release-index.mjs', ['--check']).status, 0);
    assert.equal(run(dir, 'build-release-notes.mjs', ['--consume']).status, 0);
    assert.match(
        readIndex(path.join(dir, 'tools/release/release-index.json'))
            .releases[0].entries[0].body,
        /different audio track/
    );
});

test('categorized GitHub summaries do not prevent complete note-batch regeneration', () => {
    const dir = fixture();
    assert.equal(
        run(dir, 'build-release-notes.mjs', ['--format', 'changelog']).status,
        0
    );
    const filename = path.join(dir, 'CHANGELOG.md');
    writeFileSync(
        filename,
        readFileSync(filename, 'utf8').replace(
            '### Features',
            '## Features\n\n- **playback** — A compact public summary.\n\n<!-- end-github-summary -->\n\n### Features'
        )
    );
    assert.equal(run(dir, 'build-release-index.mjs', ['--check']).status, 0);
    const note = path.join(dir, '.changes/audio.md');
    writeFileSync(
        note,
        readFileSync(note, 'utf8').replace(
            'Choose a track.',
            'Choose a different audio track.'
        )
    );
    const result = run(dir, 'build-release-notes.mjs', [
        '--format',
        'changelog',
    ]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(run(dir, 'build-release-index.mjs', ['--check']).status, 0);
    assert.equal(run(dir, 'build-release-notes.mjs', ['--consume']).status, 0);
});

test('a summary copy cannot hide a missing entry in the complete detailed notes', () => {
    const dir = fixture();
    assert.equal(
        run(dir, 'build-release-notes.mjs', ['--format', 'changelog']).status,
        0
    );
    const filename = path.join(dir, 'CHANGELOG.md');
    const original = readFileSync(filename, 'utf8');
    const start = original.indexOf('### Features');
    const bullet = original
        .split('\n')
        .find((line) => line.includes('Choose a track.'));
    const historicalOnly = original.slice(original.indexOf('# [1.2.0]'));
    for (const detailed of [
        original.slice(start).replace(bullet, ''),
        historicalOnly,
    ]) {
        writeFileSync(
            filename,
            original.slice(0, start) +
                '## Features\n\n' +
                bullet +
                '\n\n<!-- end-github-summary -->\n\n' +
                detailed
        );
        assert.equal(
            extractPublicSection(readFileSync(filename, 'utf8'), '1.3.0'),
            `## Features\n\n${bullet}`
        );
        for (const [script, args] of [
            ['build-release-index.mjs', ['--check']],
            ['build-release-notes.mjs', ['--consume']],
        ]) {
            const result = run(dir, script, args);
            assert.equal(result.status, 1);
            assert.match(result.stderr, /Changelog.*missing or stale/);
        }
        assert.ok(existsSync(path.join(dir, '.changes/audio.md')));
    }
});

test('date corrections require synchronizing the archived release before checking or consumption', () => {
    const dir = fixture();
    assert.equal(
        run(dir, 'build-release-notes.mjs', [
            '--format',
            'changelog',
            '--date',
            '2026-12-01',
        ]).status,
        0
    );
    assert.equal(run(dir, 'build-release-index.mjs', ['--check']).status, 0);
    const filename = path.join(dir, 'CHANGELOG.md');
    writeFileSync(
        filename,
        readFileSync(filename, 'utf8').replace(
            '# 1.3.0 (2026-12-01)',
            '# 1.3.0 (2026-12-02)'
        )
    );
    for (const [script, args] of [
        ['build-release-index.mjs', ['--check']],
        ['build-release-notes.mjs', ['--consume']],
    ]) {
        const result = run(dir, script, args);
        assert.equal(result.status, 1);
        assert.match(result.stderr, /missing or stale release date/);
    }
    assert.ok(existsSync(path.join(dir, '.changes/audio.md')));
    const result = run(dir, 'build-release-notes.mjs', [
        '--format',
        'changelog',
        '--date',
        '2026-12-02',
    ]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(
        readIndex(path.join(dir, 'tools/release/release-index.json'))
            .releases[0].date,
        '2026-12-02'
    );
    assert.equal(run(dir, 'build-release-index.mjs', ['--check']).status, 0);
    assert.equal(run(dir, 'build-release-notes.mjs', ['--consume']).status, 0);
});

import assert from 'node:assert/strict';
import fs, {
    existsSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import {
    extractPublicSection,
    readNoteFingerprint,
} from './extract-changelog-section.mjs';
import { releasesFromChangelog } from './release-index-changelog.mjs';
import { digest, emptyIndex, serializeIndex } from './release-index.mjs';
import { readIndex, writeIndex } from './release-index-store.mjs';
import { fixture, run } from './release-index-test-fixtures.mjs';

function fencedHistory(open, close) {
    const example = [
        open,
        '# 9.9.9 (2026-12-07)',
        '## 9.9.8 (2026-12-07)',
        '### Fixes',
        '- **playback** — A literal code example.',
        '<!-- next-release -->',
        '<!-- end-github-summary -->',
        '<!-- release-notes-digest: invalid -->',
        '<details>',
        '<summary>Internal changes</summary>',
        '- **build** — A literal internal example.',
        '</details>',
        '```',
        '# 8.8.8 (2026-12-07)',
        close,
    ].join('\n');
    const source =
        '# 1.2.0 (2026-12-07)\n\n### Features\n\n- **playback** — Before the example.\n\nA fenced example:\n\n' +
        example +
        '\n\n- **playback** — After the example.\n\n<details open>\n<!-- editorial annotation -->\n<summary>Internal changes</summary>\n\n- **build** — Real internal maintenance.\n\n</details>\n\n<!-- release-notes-digest: ' +
        'c'.repeat(64) +
        ' -->\n';
    return { source, example };
}

test('fenced examples remain public text without becoming release boundaries, notes or control markers', () => {
    for (const [open, close] of [
        ['````markdown', '`````'],
        ['~~~~markdown', '~~~~'],
        ['  ````text', '  ````'],
        ['````html <!--', '````'],
    ]) {
        const { source, example } = fencedHistory(open, close);
        const records = releasesFromChangelog(source.replaceAll('\n', '\r\n'));
        assert.deepEqual(
            records.map((record) => record.version),
            ['1.2.0']
        );
        assert.deepEqual(
            records[0].entries.map((entry) => entry.body),
            [
                'Before the example.',
                'After the example.',
                'Real internal maintenance.',
            ]
        );
        assert.equal(readNoteFingerprint(source), 'c'.repeat(64));
        const publicBody = extractPublicSection(source, '1.2.0');
        assert.ok(publicBody.includes(example));
        assert.match(publicBody, /After the example/);
        assert.ok(!publicBody.includes('Real internal maintenance'));
        assert.ok(!publicBody.includes('c'.repeat(64)));
    }
});

test('generation ignores fenced root-marker examples and preserves their source through regeneration', () => {
    const dir = fixture();
    const history = fencedHistory('````markdown', '````');
    const source = history.source.replace(
        /\n<!-- release-notes-digest: c+ -->\n$/,
        '\n'
    );
    const { example } = history;
    const preface =
        '# Changelog\n\n```markdown\n## 7.7.7 (2026-12-07)\n<!-- next-release -->\n```\n\n<!-- next-release -->\n\n';
    const filename = path.join(dir, 'CHANGELOG.md');
    writeFileSync(filename, preface + source);
    for (let attempt = 0; attempt < 2; attempt += 1) {
        const result = run(dir, 'build-release-notes.mjs', [
            '--format',
            'changelog',
        ]);
        assert.equal(result.status, 0, result.stderr);
        const updated = readFileSync(filename, 'utf8');
        assert.ok(updated.startsWith(preface));
        assert.ok(updated.endsWith(source));
        assert.ok(updated.includes(example));
        assert.deepEqual(
            releasesFromChangelog(updated).map((record) => record.version),
            ['1.3.0', '1.2.0']
        );
        assert.equal(
            run(dir, 'build-release-index.mjs', ['--check']).status,
            0
        );
    }
});

test('commented-out notes cannot authorize checks or source consumption', () => {
    for (const opener of ['<!--\n### Features', '### Features <!--']) {
        const dir = fixture();
        assert.equal(
            run(dir, 'build-release-notes.mjs', ['--format', 'changelog'])
                .status,
            0
        );
        const filename = path.join(dir, 'CHANGELOG.md');
        const source = readFileSync(filename, 'utf8');
        writeFileSync(
            filename,
            source
                .replace('### Features', opener)
                .replace(/(Choose a track\.[^\n]*)/, '$1\n-->')
        );
        for (const [script, args] of [
            ['build-release-index.mjs', ['--check']],
            ['build-release-notes.mjs', ['--consume']],
        ]) {
            const result = run(dir, script, args);
            assert.equal(result.status, 1, `${opener}: ${result.stderr}`);
            assert.match(result.stderr, /missing|stale|differs/);
            assert.ok(existsSync(path.join(dir, '.changes/audio.md')));
        }
    }
});

test('a comment opener authored in a note cannot hide other archived notes from verification', () => {
    const dir = fixture();
    writeFileSync(
        path.join(dir, '.changes/audio.md'),
        '---\ntype: feature\narea: playback\n---\nShow a literal <!-- token.'
    );
    writeFileSync(
        path.join(dir, '.changes/second.md'),
        '---\ntype: fix\narea: playback\n---\nKeep this second change visible.'
    );
    assert.equal(
        run(dir, 'build-release-notes.mjs', ['--format', 'changelog']).status,
        1
    );
    for (const [script, args] of [
        ['build-release-index.mjs', ['--check']],
        ['build-release-notes.mjs', ['--consume']],
    ]) {
        const result = run(dir, script, args);
        assert.equal(result.status, 1, result.stderr);
        assert.match(result.stderr, /missing|stale/);
        for (const name of ['audio.md', 'second.md'])
            assert.ok(existsSync(path.join(dir, '.changes', name)));
    }
});

test('orphaned internal summaries and public internal headings cannot authorize consumption', () => {
    for (const summary of [
        '<summary>Internal changes</summary>',
        '### Internal',
    ]) {
        const dir = fixture();
        writeFileSync(
            path.join(dir, '.changes/audio.md'),
            '---\ntype: internal\narea: build\n---\nSynthetic private maintenance.'
        );
        assert.equal(
            run(dir, 'build-release-notes.mjs', ['--format', 'changelog'])
                .status,
            0
        );
        const filename = path.join(dir, 'CHANGELOG.md');
        writeFileSync(
            filename,
            readFileSync(filename, 'utf8')
                .replace(
                    '<details>\n<summary>Internal changes</summary>',
                    summary
                )
                .replace('</details>', '')
        );
        for (const [script, args] of [
            ['build-release-index.mjs', ['--check']],
            ['build-release-notes.mjs', ['--consume']],
        ]) {
            const result = run(dir, script, args);
            assert.equal(result.status, 1, result.stderr);
            assert.match(result.stderr, /missing|stale/);
            assert.ok(existsSync(path.join(dir, '.changes/audio.md')));
        }
    }
});

test('public notes moved inside a private details block cannot authorize consumption', () => {
    const dir = fixture();
    assert.equal(
        run(dir, 'build-release-notes.mjs', ['--format', 'changelog']).status,
        0
    );
    const filename = path.join(dir, 'CHANGELOG.md');
    writeFileSync(
        filename,
        readFileSync(filename, 'utf8')
            .replace(
                '### Features',
                '<details>\n<summary>Internal changes</summary>\n\n### Features'
            )
            .replace(
                '<!-- release-notes-digest:',
                '</details>\n\n<!-- release-notes-digest:'
            )
    );
    for (const [script, args] of [
        ['build-release-index.mjs', ['--check']],
        ['build-release-notes.mjs', ['--consume']],
    ]) {
        const result = run(dir, script, args);
        assert.equal(result.status, 1, result.stderr);
        assert.ok(existsSync(path.join(dir, '.changes/audio.md')));
    }
});

test('continuation-line fences close relative to their list container', () => {
    const dir = fixture();
    assert.equal(
        run(dir, 'build-release-notes.mjs', ['--format', 'changelog']).status,
        0
    );
    const filename = path.join(dir, 'CHANGELOG.md');
    const example =
        '- Example:\n\n  ```html\n  <!-- end-github-summary -->\n  <!-- release-notes-digest: literal-example -->\n    ```';
    const source = readFileSync(filename, 'utf8').replace(
        '### Features',
        `${example}\n\n### Features`
    );
    writeFileSync(filename, source);
    const body = extractPublicSection(source, '1.3.0');
    assert.ok(body.includes(example));
    assert.match(body, /Choose a track/);
    assert.ok(!body.includes('Choose an audio track'));
    assert.ok(!body.includes(readNoteFingerprint(source)));
    assert.deepEqual(
        releasesFromChangelog(source).map((release) => release.version),
        ['1.3.0', '1.2.0', '1.1.1', '1.1.0']
    );
    assert.equal(run(dir, 'build-release-index.mjs', ['--check']).status, 0);
});

test('quoted code comments cannot hide internal blocks or later release headings', () => {
    const dir = fixture();
    writeFileSync(
        path.join(dir, '.changes/internal.md'),
        '---\ntype: internal\narea: build\n---\nPrivate synthetic maintenance.'
    );
    assert.equal(
        run(dir, 'build-release-notes.mjs', ['--format', 'changelog']).status,
        0
    );
    const filename = path.join(dir, 'CHANGELOG.md');
    const example = '> ```html\n> <!--\n> ```';
    const source = readFileSync(filename, 'utf8').replace(
        '### Features',
        example + '\n\n### Features'
    );
    writeFileSync(filename, source);
    const body = extractPublicSection(source, '1.3.0');
    assert.ok(body.includes(example));
    assert.match(body, /Choose a track/);
    assert.ok(!body.includes('Private synthetic maintenance'));
    assert.ok(!body.includes('Choose an audio track'));
    assert.deepEqual(
        releasesFromChangelog(source).map((release) => release.version),
        ['1.3.0', '1.2.0', '1.1.1', '1.1.0']
    );
    assert.equal(run(dir, 'build-release-index.mjs', ['--check']).status, 0);
});

test('case aliases cannot overwrite the canonical archive through a preview', (t) => {
    const dir = fixture();
    if (!existsSync(path.join(dir, 'Tools/Release')))
        return t.skip('Requires a case-insensitive filesystem.');
    assert.equal(run(dir, 'build-release-index.mjs').status, 0);
    const filename = path.join(dir, 'tools/release/release-index.json');
    const before = readIndex(filename);
    const result = run(dir, 'build-release-notes.mjs', [
        '--format',
        'index',
        '--version',
        '1.2.0',
        '--index',
        path.join(dir, 'Tools/Release/release-index.json'),
    ]);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /separate directory/);
    assert.deepEqual(readIndex(filename), before);
});

test('multiline inline code comments cannot hide private blocks or following releases', () => {
    const dir = fixture();
    writeFileSync(
        path.join(dir, '.changes/internal.md'),
        '---\ntype: internal\narea: build\n---\nPrivate synthetic maintenance.'
    );
    assert.equal(
        run(dir, 'build-release-notes.mjs', ['--format', 'changelog']).status,
        0
    );
    const filename = path.join(dir, 'CHANGELOG.md');
    for (const ticks of ['`', '``']) {
        const example = `An example ${ticks}<!-- wrapped\ncomment opener${ticks} stays literal.`;
        const source = readFileSync(filename, 'utf8').replace(
            '### Features',
            example + '\n\n### Features'
        );
        const body = extractPublicSection(source, '1.3.0');
        assert.ok(body.includes(example));
        assert.match(body, /Choose a track/);
        assert.ok(!body.includes('Private synthetic maintenance'));
        assert.ok(!body.includes('Choose an audio track'));
        assert.deepEqual(
            releasesFromChangelog(source).map((release) => release.version),
            ['1.3.0', '1.2.0', '1.1.1', '1.1.0']
        );
    }
});

test('thematic breaks do not turn root fenced examples into list continuations', () => {
    for (const rule of ['* * *', '- - -', '_ _ _']) {
        const source = `# 1.2.0 (2026-12-07)\n\n### Features\n- **playback** — Before the example.\n\n${rule}\n\n  \x60\x60\x60markdown\n# 9.9.9 (2026-12-07)\n- **playback** — A literal example.\n  \x60\x60\x60\n\n### Fixes\n- **playback** — After the example.\n\n# 1.1.0 (2026-12-01)\n- A previous fix.\n`;
        const releases = releasesFromChangelog(source);
        assert.deepEqual(
            releases.map((release) => release.version),
            ['1.2.0', '1.1.0']
        );
        assert.deepEqual(
            releases[0].entries.map((entry) => entry.body),
            ['Before the example.', 'After the example.']
        );
        const body = extractPublicSection(source, '1.2.0');
        assert.match(body, /After the example/);
        assert.ok(!body.includes('A previous fix'));
    }
});

test('comment-only GitHub summaries fall back to detailed public notes', () => {
    const dir = fixture();
    writeFileSync(
        path.join(dir, '.changes/internal.md'),
        '---\ntype: internal\narea: build\n---\nPrivate synthetic maintenance.'
    );
    assert.equal(
        run(dir, 'build-release-notes.mjs', ['--format', 'changelog']).status,
        0
    );
    const filename = path.join(dir, 'CHANGELOG.md');
    for (const summary of [
        '<!-- pending summary -->',
        '<!--\npending summary\n-->',
    ]) {
        const source = readFileSync(filename, 'utf8').replace(
            '### Features',
            `${summary}\n\n<!-- end-github-summary -->\n\n### Features`
        );
        const body = extractPublicSection(source, '1.3.0');
        assert.match(body, /Choose a track/);
        assert.ok(!body.includes('Private synthetic maintenance'));
        assert.ok(!body.includes('pending summary'));
    }
});

test('marker-only list items contain continuation fences that end at dedent', () => {
    for (const marker of ['-', '-  ', '1.']) {
        const dir = fixture();
        const filename = path.join(dir, 'CHANGELOG.md');
        const indentation = ' '.repeat(marker.trimEnd().length + 1);
        const source = readFileSync(filename, 'utf8').replace(
            '<!-- next-release -->',
            `<!-- next-release -->\n\n${marker}\n${indentation}\x60\x60\x60html\n${indentation}literal code\n`
        );
        writeFileSync(filename, source);
        assert.deepEqual(
            releasesFromChangelog(source).map((release) => release.version),
            ['1.2.0', '1.1.1', '1.1.0']
        );
        assert.match(
            extractPublicSection(source, '1.2.0'),
            /Choose an audio track/
        );
        const result = run(dir, 'build-release-notes.mjs', [
            '--format',
            'changelog',
        ]);
        assert.equal(result.status, 0, result.stderr);
        assert.equal(
            run(dir, 'build-release-index.mjs', ['--check']).status,
            0
        );
    }
});

test('breaking-change imports exclude blank-separated indented code and retain migration prose', () => {
    const source =
        '# 1.2.0 (2026-12-07)\n### Breaking changes\nStorage moves to a new location.\nExisting data remains available.\n\n    Synthetic example command.\n    Another example line.\n\nThe migration is automatic.\n';
    const entries = releasesFromChangelog(source)[0].entries;
    assert.deepEqual(
        entries.map((entry) => entry.body),
        [
            'Storage moves to a new location. Existing data remains available.',
            'The migration is automatic.',
        ]
    );
    assert.ok(entries.every((entry) => entry.type === 'breaking'));
});

test('strict reads hash original bytes and writes repair invalid UTF-8 rather than skipping it', () => {
    const dir = fixture();
    const filename = path.join(dir, 'tools/release/release-index.json');
    const index = {
        ...emptyIndex(),
        releases: releasesFromChangelog(
            '# 1.2.0 (2026-12-07)\n### Fixes\n- **playback** — Handle � in text.\n'
        ),
    };
    writeIndex(filename, index);
    const target = path.join(dir, 'tools/release/releases/1.2.0.json');
    const original = readFileSync(target);
    const position = original.indexOf(Buffer.from('�'));
    assert.ok(position > 0);
    const corrupt = Buffer.concat([
        original.subarray(0, position),
        Buffer.from([255]),
        original.subarray(position + 3),
    ]);
    assert.equal(corrupt.toString('utf8'), original.toString('utf8'));
    writeFileSync(target, corrupt);
    assert.throws(() => readIndex(filename), /encoded data|stale|changed/);
    const manifest = JSON.parse(readFileSync(filename, 'utf8'));
    manifest.releases[0].sha256 = digest(corrupt);
    writeFileSync(filename, JSON.stringify(manifest));
    assert.throws(() => readIndex(filename), /encoded data/);
    writeIndex(filename, index);
    assert.deepEqual(readFileSync(target), original);
    assert.deepEqual(readIndex(filename), index);
});

test('indented top-level note bullets survive verification without becoming nested note entries', () => {
    for (const indentation of [' ', '  ', '   ']) {
        const dir = fixture();
        assert.equal(
            run(dir, 'build-release-notes.mjs', ['--format', 'changelog'])
                .status,
            0
        );
        const filename = path.join(dir, 'CHANGELOG.md');
        const source = readFileSync(filename, 'utf8').replace(
            '- **playback** — Choose a track.',
            `${indentation}- **playback** — Choose a track.`
        );
        writeFileSync(filename, source);
        const entries = releasesFromChangelog(source)[0].entries;
        assert.equal(entries.length, 1);
        assert.equal(entries[0].body, 'Choose a track.');
        for (const [script, args] of [
            ['build-release-index.mjs', ['--check']],
            ['build-release-notes.mjs', ['--consume']],
        ]) {
            const result = run(dir, script, args);
            assert.equal(result.status, 0, result.stderr);
        }
    }
    const entries = releasesFromChangelog(
        '# 1.2.0 (2026-12-07)\n### Fixes\n- **playback** — Parent.\n  - Nested explanation.\n'
    )[0].entries;
    assert.equal(entries.length, 1);
});

test('historical attribution omits contributor handles while preserving source and PR evidence', () => {
    const source =
        '# 1.2.0 (2026-12-07)\n### Features\n- **i18n** — A synthetic language — contributed by @sample-contributor. ([#12](https://github.com/4gray/iptvnator/pull/12))\n';
    const entry = releasesFromChangelog(source)[0].entries[0];
    assert.ok(!entry.body.includes('@sample-contributor'));
    assert.match(entry.body, /A synthetic language\./);
    assert.deepEqual(entry.pullRequests, [12]);
    assert.equal(entry.sectionLine, 3);
});

test('list-nested protocol examples do not become root insertion or summary markers', () => {
    const dir = fixture();
    const filename = path.join(dir, 'CHANGELOG.md');
    writeFileSync(
        filename,
        readFileSync(filename, 'utf8').replace(
            '<!-- next-release -->',
            '- Example:\n  <!-- next-release -->\n\n<!-- next-release -->'
        )
    );
    const generated = run(dir, 'build-release-notes.mjs', [
        '--format',
        'changelog',
    ]);
    assert.equal(generated.status, 0, generated.stderr);
    const example =
        '- Summary marker example:\n  <!-- end-github-summary -->\n  <!-- release-notes-digest: literal-example -->';
    const source = readFileSync(filename, 'utf8').replace(
        '### Features',
        `${example}\n\n### Features`
    );
    writeFileSync(filename, source);
    const body = extractPublicSection(source, '1.3.0');
    assert.ok(body.includes(example));
    assert.match(body, /Choose a track/);
    assert.equal(run(dir, 'build-release-index.mjs', ['--check']).status, 0);
});

test('strict reads return the release bytes actually verified by the manifest during replacement', (t) => {
    const dir = fixture();
    assert.equal(run(dir, 'build-release-index.mjs').status, 0);
    const filename = path.join(dir, 'tools/release/release-index.json');
    const before = readIndex(filename);
    const target = path.join(dir, 'tools/release/releases/1.2.0.json');
    const replacement = JSON.parse(readFileSync(target, 'utf8'));
    replacement.entries[0].body = 'Synthetic concurrent replacement.';
    const nativeRead = fs.readFileSync;
    let replaced = false;
    t.mock.method(fs, 'readFileSync', (file, ...args) => {
        const bytes = nativeRead(file, ...args);
        if (file === target && !replaced) {
            replaced = true;
            writeFileSync(target, JSON.stringify(replacement));
        }
        return bytes;
    });
    syncBuiltinESMExports();
    try {
        assert.deepEqual(readIndex(filename), before);
    } finally {
        t.mock.restoreAll();
        syncBuiltinESMExports();
    }
    assert.ok(replaced);
});

test('invalid proposed changelogs leave the archive untouched and allow corrected notes to regenerate', () => {
    for (const prepared of [false, true]) {
        const dir = fixture();
        assert.equal(
            run(
                dir,
                prepared
                    ? 'build-release-notes.mjs'
                    : 'build-release-index.mjs',
                prepared ? ['--format', 'changelog'] : []
            ).status,
            0
        );
        const paths = [
            'CHANGELOG.md',
            'tools/release/release-index.json',
            ...readdirSync(path.join(dir, 'tools/release/releases')).map(
                (name) => `tools/release/releases/${name}`
            ),
        ];
        const before = paths.map((name) =>
            readFileSync(path.join(dir, name), 'utf8')
        );
        writeFileSync(
            path.join(dir, '.changes/audio.md'),
            '---\ntype: feature\narea: playback\n---\nChoose another track. <!-- editorial comment -->'
        );
        assert.equal(
            run(dir, 'build-release-notes.mjs', ['--validate']).status,
            0
        );
        const result = run(dir, 'build-release-notes.mjs', [
            '--format',
            'changelog',
        ]);
        assert.equal(result.status, 1, result.stderr);
        assert.deepEqual(
            paths.map((name) => readFileSync(path.join(dir, name), 'utf8')),
            before
        );
        assert.equal(
            existsSync(path.join(dir, 'tools/release/releases/1.3.0.json')),
            prepared
        );
        writeFileSync(
            path.join(dir, '.changes/audio.md'),
            '---\ntype: feature\narea: playback\n---\nChoose another track.'
        );
        const corrected = run(dir, 'build-release-notes.mjs', [
            '--format',
            'changelog',
        ]);
        assert.equal(corrected.status, 0, corrected.stderr);
        assert.equal(
            run(dir, 'build-release-index.mjs', ['--check']).status,
            0
        );
    }
});

test('indented legacy headings remain distinct releases during extraction, replacement and backfill', () => {
    const dir = fixture();
    const filename = path.join(dir, 'CHANGELOG.md');
    const source = readFileSync(filename, 'utf8').replace(
        /^(#{1,2}) (?=\[?\d)/gm,
        '<!-- release boundary -->\n  $1 '
    );
    writeFileSync(filename, source);
    const records = releasesFromChangelog(source);
    assert.deepEqual(
        records.map((record) => record.version),
        ['1.2.0', '1.1.1', '1.1.0']
    );
    assert.equal(records[0].entries.length, 2);
    assert.equal(records[1].entries.length, 3);
    assert.ok(
        !extractPublicSection(source, '1.2.0').includes('Keep the guide')
    );
    assert.equal(run(dir, 'build-release-index.mjs').status, 0);
    for (let attempt = 0; attempt < 2; attempt++) {
        const result = run(dir, 'build-release-notes.mjs', [
            '--format',
            'changelog',
        ]);
        assert.equal(result.status, 0, result.stderr);
        assert.ok(
            readFileSync(filename, 'utf8').endsWith(
                source.slice(source.indexOf('  # [1.2.0]'))
            )
        );
        assert.equal(
            run(dir, 'build-release-index.mjs', ['--check']).status,
            0
        );
    }
});

test('visible category titles tolerate trailing whitespace, comments and closing hashes', () => {
    for (const heading of [
        '### Fixes   ',
        '  ### Fixes <!-- annotation -->',
        '### Fixes ###',
    ]) {
        const records = releasesFromChangelog(
            `# 1.2.0 (2026-12-07)\n${heading}\n- **playback** — A visible fix.\n`
        );
        assert.equal(records[0].entries.length, 1, heading);
        assert.equal(records[0].entries[0].type, 'fix');
        assert.equal(records[0].entries[0].body, 'A visible fix.');
    }
});

test('unreadable public internal blocks stop checks and consumption before notes are removed', () => {
    const dir = fixture();
    writeFileSync(
        path.join(dir, '.changes/internal.md'),
        '---\ntype: internal\narea: build\n---\nMaintain synthetic build metadata.'
    );
    assert.equal(
        run(dir, 'build-release-notes.mjs', ['--format', 'changelog']).status,
        0
    );
    const filename = path.join(dir, 'CHANGELOG.md');
    writeFileSync(
        filename,
        readFileSync(filename, 'utf8').replace('</details>', '')
    );
    for (const [script, args] of [
        ['build-release-index.mjs', ['--check']],
        ['build-release-notes.mjs', ['--consume']],
    ]) {
        const result = run(dir, script, args);
        assert.equal(result.status, 1, result.stderr);
        assert.match(result.stderr, /Unclosed internal/);
        for (const name of ['audio.md', 'internal.md'])
            assert.ok(existsSync(path.join(dir, '.changes', name)));
    }
});

test('list-item fences cannot turn literal protocol markers into active release boundaries', () => {
    for (const prefix of ['- ', '1. ', '  - ', '- - ', '-\t']) {
        for (const fence of ['```', '~~~~']) {
            const dir = fixture();
            assert.equal(
                run(dir, 'build-release-notes.mjs', ['--format', 'changelog'])
                    .status,
                0
            );
            const indentation =
                prefix === '-\t' ? '\t' : ' '.repeat(prefix.length);
            const example = [
                `${prefix}${fence}html`,
                `${indentation}<!-- end-github-summary -->`,
                `${indentation}<!-- release-notes-digest: invalid -->`,
                `${indentation}# 9.9.9 (2026-12-07)`,
                `${indentation}${fence}`,
            ].join('\n');
            const filename = path.join(dir, 'CHANGELOG.md');
            const source = readFileSync(filename, 'utf8').replace(
                '### Features',
                example + '\n\n### Features'
            );
            writeFileSync(filename, source);
            const publicBody = extractPublicSection(source, '1.3.0');
            assert.ok(publicBody.includes(example), publicBody);
            assert.match(publicBody, /Choose a track/);
            assert.ok(!publicBody.includes(readNoteFingerprint(source)));
            assert.deepEqual(
                releasesFromChangelog(source).map((release) => release.version),
                ['1.3.0', '1.2.0', '1.1.1', '1.1.0']
            );
            for (const [script, args] of [
                ['build-release-index.mjs', ['--check']],
                ['build-release-notes.mjs', ['--consume']],
            ]) {
                const result = run(dir, script, args);
                assert.equal(
                    result.status,
                    0,
                    `${prefix}${fence}: ${result.stderr}`
                );
            }
        }
    }
});

test('HTML comments hide structural examples while inline and indented code remain literal', () => {
    const source =
        '# 1.2.0 (2026-12-07)\n\n### Features\n- **playback** — Before the comment.\n<!--\n# 9.9.9 (2026-12-07)\n### Fixes\n- **playback** — Hidden change.\n<!-- release-notes-digest: invalid -->\n\n### Features\n- **playback** — A literal `<!--` token.\n- **playback** — After the token.\n    <!--\n- **playback** — After indented code.\n';
    const releases = releasesFromChangelog(source);
    assert.deepEqual(
        releases.map((release) => release.version),
        ['1.2.0']
    );
    assert.deepEqual(
        releases[0].entries.map((entry) => entry.body),
        [
            'Before the comment.',
            'A literal `<!--` token.',
            'After the token. <!--',
            'After indented code.',
        ]
    );
    assert.equal(readNoteFingerprint(source), null);
});

test('backfill keeps a fingerprinted interrupted release incomplete until original metadata is restored', () => {
    const dir = fixture();
    assert.equal(run(dir, 'build-release-index.mjs').status, 0);
    const filename = path.join(dir, 'tools/release/release-index.json');
    const old = readIndex(filename);
    assert.equal(
        run(dir, 'build-release-notes.mjs', ['--format', 'changelog']).status,
        0
    );
    const complete = readIndex(filename).releases[0];
    writeIndex(filename, old);
    rmSync(path.join(dir, 'tools/release/releases/1.3.0.json'));
    assert.equal(run(dir, 'build-release-index.mjs').status, 0);
    const lossy = readIndex(filename).releases[0];
    assert.equal(lossy.source.kind, 'changelog');
    assert.equal(lossy.source.noteDigest, complete.source.digest);
    assert.equal(lossy.entries[0].highlight, null);
    for (const flag of ['--check', '--export']) {
        const result = run(dir, 'build-release-index.mjs', [flag]);
        assert.equal(result.status, 1, result.stderr);
        assert.match(result.stderr, /incomplete.*original note archive/);
        assert.equal(result.stdout, '');
    }
    assert.equal(
        run(dir, 'build-release-notes.mjs', ['--format', 'changelog']).status,
        0
    );
    assert.deepEqual(readIndex(filename).releases[0], complete);
    for (const flag of ['--check', '--export']) {
        const result = run(dir, 'build-release-index.mjs', [flag]);
        assert.equal(result.status, 0, result.stderr);
    }
});

test('leading indented examples preserve indentation and cannot hide notes or leak the active digest', () => {
    for (const indentation of ['    ', '\t', '  \t']) {
        const dir = fixture();
        assert.equal(
            run(dir, 'build-release-notes.mjs', ['--format', 'changelog'])
                .status,
            0
        );
        const filename = path.join(dir, 'CHANGELOG.md');
        const example = `${indentation}\x60\x60\x60\n${indentation}<!-- release-notes-digest: literal-example -->`;
        const source = readFileSync(filename, 'utf8').replace(
            /(# 1\.3\.0[^\n]*\n)/,
            `$1\n${example}\n`
        );
        writeFileSync(filename, source);
        const publicBody = extractPublicSection(source, '1.3.0');
        assert.ok(publicBody.startsWith(example), publicBody);
        assert.ok(!publicBody.includes(readNoteFingerprint(source)));
        assert.match(publicBody, /Choose a track/);
        for (const [script, args] of [
            ['build-release-index.mjs', ['--check']],
            ['build-release-notes.mjs', ['--consume']],
        ]) {
            const result = run(dir, script, args);
            assert.equal(result.status, 0, result.stderr);
        }
    }
});

test('canonical exports reject missing release writes and stale overlapping previews without emitting JSON', () => {
    for (const state of ['missing-release', 'old-preview']) {
        const dir = fixture();
        assert.equal(run(dir, 'build-release-index.mjs').status, 0);
        if (state === 'old-preview')
            assert.equal(
                run(dir, 'build-release-notes.mjs', ['--format', 'index'])
                    .status,
                0
            );
        const filename = path.join(dir, 'tools/release/release-index.json');
        const previous = readIndex(filename);
        if (state === 'old-preview')
            writeFileSync(
                path.join(dir, '.changes/second.md'),
                '---\ntype: fix\narea: playback\n---\nA second authored change.'
            );
        assert.equal(
            run(dir, 'build-release-notes.mjs', ['--format', 'changelog'])
                .status,
            0
        );
        writeIndex(filename, previous);
        if (state === 'missing-release')
            rmSync(path.join(dir, 'tools/release/releases/1.3.0.json'));
        const saved = readFileSync(filename, 'utf8');
        const result = run(dir, 'build-release-index.mjs', ['--export']);
        assert.equal(result.status, 1, state);
        assert.equal(result.stdout, '');
        assert.match(result.stderr, /stale|incomplete/);
        assert.equal(readFileSync(filename, 'utf8'), saved);
        assert.equal(
            run(dir, 'build-release-index.mjs', ['--check']).status,
            1
        );
        assert.equal(run(dir, 'build-release-index.mjs').status, 0);
        const recovered = run(dir, 'build-release-notes.mjs', [
            '--format',
            'changelog',
        ]);
        assert.equal(recovered.status, 0, recovered.stderr);
        const exported = run(dir, 'build-release-index.mjs', ['--export']);
        assert.equal(exported.status, 0, exported.stderr);
        assert.equal(
            JSON.parse(exported.stdout).releases[0].entries.length,
            state === 'old-preview' ? 2 : 1
        );
    }
});

test('strict consumers reject nonexistent manifests while generation can explicitly start an empty archive', () => {
    const dir = fixture();
    const filename = path.join(dir, 'preview/typo.json');
    const result = run(dir, 'build-release-index.mjs', [
        '--export',
        '--output',
        filename,
    ]);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /manifest is missing/);
    assert.ok(!existsSync(filename));
    assert.throws(() => readIndex(filename), /manifest is missing/);
    assert.deepEqual(readIndex(filename, { allowMissing: true }), emptyIndex());
    writeIndex(filename, emptyIndex());
    const exported = run(dir, 'build-release-index.mjs', [
        '--export',
        '--output',
        filename,
    ]);
    assert.equal(exported.status, 0, exported.stderr);
    assert.deepEqual(JSON.parse(exported.stdout).releases, []);
});

test('a valid canonical legacy aggregate can export without a forced migration or filesystem writes', () => {
    const dir = fixture();
    assert.equal(run(dir, 'build-release-index.mjs').status, 0);
    const filename = path.join(dir, 'tools/release/release-index.json');
    const index = readIndex(filename);
    const aggregate = serializeIndex(index);
    writeFileSync(filename, aggregate);
    const result = run(dir, 'build-release-index.mjs', ['--export']);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), index);
    assert.equal(readFileSync(filename, 'utf8'), aggregate);
});

test('isolated existing-version previews retain independent export and check support', () => {
    const dir = fixture();
    const filename = path.join(dir, 'preview/release-index.json');
    const result = run(dir, 'build-release-notes.mjs', [
        '--format',
        'index',
        '--version',
        '1.2.0',
        '--index',
        filename,
    ]);
    assert.equal(result.status, 0, result.stderr);
    const exported = run(dir, 'build-release-index.mjs', [
        '--export',
        '--output',
        filename,
    ]);
    assert.equal(exported.status, 0, exported.stderr);
    assert.equal(
        JSON.parse(exported.stdout).releases[0].source.changelogPrepared,
        false
    );
    assert.equal(
        run(dir, 'build-release-index.mjs', ['--check', '--output', filename])
            .status,
        0
    );
});

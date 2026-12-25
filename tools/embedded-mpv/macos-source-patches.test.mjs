import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const workspaceRoot = path.resolve(currentDir, '..', '..');
const modulePath = path.join(currentDir, 'macos-source-patches.mjs');
const { MACOS_SOURCE_PATCHES, applySourcePatches } = await import(
    pathToFileURL(modulePath)
);
const { assertNoUnresolvedRuntimeSymbols, findUnresolvedRuntimeSymbols } =
    await import(
        pathToFileURL(path.join(currentDir, 'macos-runtime-symbols.mjs'))
    );

const ORIGINAL = 'one\ntwo\n';
const PATCHED = 'one\nTWO\n';
const TWO_TO_UPPER = [
    'diff --git a/audio/f.c b/audio/f.c',
    '--- a/audio/f.c',
    '+++ b/audio/f.c',
    '@@ -1,2 +1,2 @@',
    ' one',
    '-two',
    '+TWO',
    '',
].join('\n');
const THREE_TO_UPPER = TWO_TO_UPPER.replaceAll('two', 'three').replaceAll(
    'TWO',
    'THREE'
);

function sha256(value) {
    return crypto.createHash('sha256').update(value).digest('hex');
}

function withFixture(sourceText, run) {
    const root = fs.mkdtempSync(
        path.join(os.tmpdir(), 'iptvnator-source-patches-test-')
    );
    try {
        const sourcePath = path.join(root, 'source');
        fs.mkdirSync(path.join(sourcePath, 'audio'), { recursive: true });
        fs.writeFileSync(path.join(sourcePath, 'audio', 'f.c'), sourceText);
        const readSource = () =>
            fs.readFileSync(path.join(sourcePath, 'audio', 'f.c'), 'utf8');
        const addPatch = (name, text, overrides = {}) => {
            fs.mkdirSync(path.join(root, 'patches'), { recursive: true });
            fs.writeFileSync(path.join(root, 'patches', name), text);
            return {
                packageId: 'mpv',
                path: `patches/${name}`,
                sha256: sha256(text),
                upstreamCommit: 'a'.repeat(40),
                upstreamPullRequest: 'https://example.invalid/pull/1',
                ...overrides,
            };
        };
        return run({ root, sourcePath, readSource, addPatch });
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
}

test('pins every mpv patch by SHA-256 and upstream commit or issue', () => {
    const mpvPatches = MACOS_SOURCE_PATCHES.filter(
        (patch) => patch.packageId === 'mpv'
    );
    assert.equal(mpvPatches.length, 4);
    for (const patch of mpvPatches) {
        const patchPath = path.join(workspaceRoot, patch.path);
        assert.equal(fs.existsSync(patchPath), true, patch.path);
        const bytes = fs.readFileSync(patchPath);
        assert.equal(sha256(bytes), patch.sha256, patch.path);
        const firstLine = bytes.toString('utf8').split('\n')[0];
        if (patch.upstreamCommit === null) {
            assert.match(
                patch.issue,
                /^https:\/\/github\.com\/4gray\/iptvnator\/issues\/\d+$/
            );
            assert.equal(firstLine, 'From: IPTVnator maintainers');
            continue;
        }
        assert.match(patch.upstreamCommit, /^[0-9a-f]{40}$/);
        assert.equal(
            firstLine,
            `From ${patch.upstreamCommit} Mon Sep 17 00:00:00 2001`
        );
    }
});

test('limits each mpv patch to the files it is meant to touch', () => {
    const expectedFiles = new Map([
        [
            '0001-ao_coreaudio-cleanup-ao-on-init-failure.patch',
            ['audio/out/ao_coreaudio.c'],
        ],
        [
            '0002-ao_coreaudio-register-hotplug-after-successful-audiounit-init.patch',
            ['audio/out/ao_coreaudio.c'],
        ],
        [
            '0003-meson-build-utils-mac-for-apple-audio-outputs.patch',
            ['meson.build'],
        ],
        [
            '0004-meson-videotoolbox-gl-interop-with-plain-gl.patch',
            ['meson.build'],
        ],
    ]);
    for (const patch of MACOS_SOURCE_PATCHES) {
        const text = fs.readFileSync(
            path.join(workspaceRoot, patch.path),
            'utf8'
        );
        const diffLines = text
            .split('\n')
            .filter((line) => line.startsWith('diff --git '));
        const files = expectedFiles.get(path.basename(patch.path));
        assert.ok(files, `${patch.path} has no expected file list`);
        assert.deepEqual(
            diffLines,
            files.map((file) => `diff --git a/${file} b/${file}`)
        );
    }
});

test('builds utils-mac.c for the Apple audio outputs without cocoa', () => {
    const text = fs.readFileSync(
        path.join(
            workspaceRoot,
            'tools/embedded-mpv/patches/mpv/0003-meson-build-utils-mac-for-apple-audio-outputs.patch'
        ),
        'utf8'
    );
    assert.match(text, /^-\s+'osdep\/utils-mac\.c',$/m);
    assert.match(
        text,
        /^\+if features\['cocoa'\] or features\['audiounit'\] or features\['coreaudio'\] or features\['avfoundation'\]$/m
    );
    assert.match(text, /^\+ {4}sources \+= files\('osdep\/utils-mac\.c'\)$/m);
    assert.match(text, /^\+avfoundation = .*'Foundation'/m);
});

test('applies a patch and returns its record', () => {
    withFixture(ORIGINAL, ({ root, sourcePath, readSource, addPatch }) => {
        const patch = addPatch('0001-upper.patch', TWO_TO_UPPER);
        const applied = applySourcePatches({
            packageId: 'mpv',
            sourcePath,
            workspaceRoot: root,
            patches: [patch],
        });
        assert.equal(readSource(), PATCHED);
        assert.deepEqual(applied, [
            {
                name: '0001-upper.patch',
                sha256: patch.sha256,
                upstreamCommit: patch.upstreamCommit,
                upstreamPullRequest: patch.upstreamPullRequest,
            },
        ]);
    });
});

test('applies a patch when the source sits in an ignored folder of another repository', () => {
    withFixture(ORIGINAL, ({ root, sourcePath, readSource, addPatch }) => {
        const enclosing = spawnSync('git', ['init', '-q', root]);
        assert.equal(enclosing.status, 0);
        fs.writeFileSync(path.join(root, '.gitignore'), 'source/\n');
        const patch = addPatch('0001-upper.patch', TWO_TO_UPPER);
        applySourcePatches({
            packageId: 'mpv',
            sourcePath,
            workspaceRoot: root,
            patches: [patch],
        });
        assert.equal(readSource(), PATCHED);
    });
});

test('skips patches for other packages', () => {
    withFixture(ORIGINAL, ({ root, sourcePath, readSource, addPatch }) => {
        const patch = addPatch('0001-upper.patch', TWO_TO_UPPER);
        const applied = applySourcePatches({
            packageId: 'ffmpeg',
            sourcePath,
            workspaceRoot: root,
            patches: [patch],
        });
        assert.deepEqual(applied, []);
        assert.equal(readSource(), ORIGINAL);
    });
});

test('rejects a patch whose bytes changed', () => {
    withFixture(ORIGINAL, ({ root, sourcePath, readSource, addPatch }) => {
        const patch = addPatch('0001-upper.patch', TWO_TO_UPPER, {
            sha256: '0'.repeat(64),
        });
        assert.throws(
            () =>
                applySourcePatches({
                    packageId: 'mpv',
                    sourcePath,
                    workspaceRoot: root,
                    patches: [patch],
                }),
            (error) =>
                error.message.includes('0001-upper.patch') &&
                error.message.includes('expected') &&
                error.message.includes('actual')
        );
        assert.equal(readSource(), ORIGINAL);
    });
});

test('rejects a patch that is already applied', () => {
    withFixture(PATCHED, ({ root, sourcePath, readSource, addPatch }) => {
        const patch = addPatch('0001-upper.patch', TWO_TO_UPPER);
        assert.throws(
            () =>
                applySourcePatches({
                    packageId: 'mpv',
                    sourcePath,
                    workspaceRoot: root,
                    patches: [patch],
                }),
            (error) =>
                error.message.includes('already applied') &&
                error.message.includes('remove')
        );
        assert.equal(readSource(), PATCHED);
    });
});

test('rejects a patch that does not apply', () => {
    withFixture(
        'one\nthree\n',
        ({ root, sourcePath, readSource, addPatch }) => {
            const patch = addPatch('0001-upper.patch', TWO_TO_UPPER);
            assert.throws(
                () =>
                    applySourcePatches({
                        packageId: 'mpv',
                        sourcePath,
                        workspaceRoot: root,
                        patches: [patch],
                    }),
                (error) =>
                    error.message.includes('0001-upper.patch') &&
                    error.message.includes('does not apply')
            );
            assert.equal(readSource(), 'one\nthree\n');
        }
    );
});

test('names the failing patch when a later patch fails', () => {
    withFixture(ORIGINAL, ({ root, sourcePath, addPatch }) => {
        const first = addPatch('0001-upper.patch', TWO_TO_UPPER);
        const second = addPatch('0002-three.patch', THREE_TO_UPPER);
        assert.throws(
            () =>
                applySourcePatches({
                    packageId: 'mpv',
                    sourcePath,
                    workspaceRoot: root,
                    patches: [first, second],
                }),
            (error) =>
                error.message.includes('0002-three.patch') &&
                !error.message.includes('0001-upper.patch')
        );
    });
});

test('rejects a patch that did not land', () => {
    withFixture(ORIGINAL, ({ root, sourcePath, addPatch }) => {
        const patch = addPatch('0001-upper.patch', TWO_TO_UPPER);
        const calls = [];
        // Every git call succeeds except the reverse checks: the first one
        // (already applied?) must fail to proceed, and the final one fails
        // because the stubbed apply changed nothing.
        const runGit = (args) => {
            calls.push(args);
            const isReverseCheck = args.includes('--reverse');
            return { status: isReverseCheck ? 1 : 0, stderr: '' };
        };
        assert.throws(
            () =>
                applySourcePatches({
                    packageId: 'mpv',
                    sourcePath,
                    workspaceRoot: root,
                    patches: [patch],
                    runGit,
                }),
            (error) =>
                error.message.includes('0001-upper.patch') &&
                error.message.includes('did not land')
        );
        assert.equal(calls.length, 3);
    });
});

const macosBuilderSource = fs.readFileSync(
    path.join(currentDir, 'build-macos-runtime.mjs'),
    'utf8'
);

test('applies mpv patches between download and build', () => {
    assert.match(
        macosBuilderSource,
        /import \{ applySourcePatches \} from '\.\/macos-source-patches\.mjs';/
    );
    const mainBlock = macosBuilderSource.slice(
        macosBuilderSource.lastIndexOf('try {')
    );
    const downloadIndex = mainBlock.indexOf('downloadSources();');
    const patchIndex = mainBlock.indexOf('applySourcePatches(');
    const buildIndex = mainBlock.indexOf('buildRuntime();');
    assert.ok(downloadIndex >= 0, 'downloadSources() runs in main block');
    assert.ok(patchIndex > downloadIndex, 'patches follow the download');
    assert.ok(buildIndex > patchIndex, 'the build follows the patches');
});

test('refuses unresolved symbols in the macOS runtime', () => {
    assert.match(macosBuilderSource, /'-Db_lundef=true',/);
    const mainBlock = macosBuilderSource.slice(
        macosBuilderSource.lastIndexOf('try {')
    );
    const buildIndex = mainBlock.indexOf('buildRuntime();');
    const symbolsIndex = mainBlock.indexOf('validateRuntimeSymbols();');
    const manifestIndex = mainBlock.indexOf('writeManifest();');
    assert.ok(symbolsIndex > buildIndex, 'symbols are checked after the build');
    assert.ok(manifestIndex > symbolsIndex, 'the manifest follows the check');
    assert.match(
        macosBuilderSource,
        /assertNoUnresolvedRuntimeSymbols\(listDylibs\(/
    );
});

const NM_CLEAN = [
    '                 (undefined) external _av_frame_alloc (from libavutil)',
    '                 (undefined) external _objc_msgSend (from libobjc)',
    '',
].join('\n');
const NM_FLAT = [
    '                 (undefined) external _av_frame_alloc (from libavutil)',
    '                 (undefined) external _cfstr_get_cstr (dynamically looked up)',
    '',
].join('\n');

test('accepts runtime dylibs whose symbols all come from linked libraries', () => {
    const runNm = () => ({ status: 0, stdout: NM_CLEAN, stderr: '' });
    assert.deepEqual(
        findUnresolvedRuntimeSymbols(['/p/libmpv.2.dylib'], { runNm }),
        []
    );
    assert.doesNotThrow(() =>
        assertNoUnresolvedRuntimeSymbols(['/p/libmpv.2.dylib'], { runNm })
    );
});

test('rejects a dynamically looked up symbol in a runtime dylib', () => {
    const runNm = (dylibPath) => ({
        status: 0,
        stdout: dylibPath.endsWith('libmpv.2.dylib') ? NM_FLAT : NM_CLEAN,
        stderr: '',
    });
    assert.deepEqual(
        findUnresolvedRuntimeSymbols(
            ['/p/libavutil.60.dylib', '/p/libmpv.2.dylib'],
            { runNm }
        ),
        [
            '/p/libmpv.2.dylib: unresolved (undefined) external _cfstr_get_cstr (dynamically looked up)',
        ]
    );
    assert.throws(
        () =>
            assertNoUnresolvedRuntimeSymbols(['/p/libmpv.2.dylib'], { runNm }),
        /symbol validation failed[\s\S]*_cfstr_get_cstr/
    );
});

test('fails when nm cannot inspect a runtime dylib', () => {
    const runNm = () => ({ status: 1, stdout: '', stderr: 'bad file' });
    assert.throws(
        () =>
            assertNoUnresolvedRuntimeSymbols(['/p/libmpv.2.dylib'], { runNm }),
        /Unable to inspect \/p\/libmpv\.2\.dylib: bad file/
    );
});

test('records applied patches in the mpv manifest block', () => {
    const writeManifest = macosBuilderSource.slice(
        macosBuilderSource.indexOf('function writeManifest()')
    );
    const mpvBlock = writeManifest.slice(
        writeManifest.indexOf('mpv: {'),
        writeManifest.indexOf('sourceDistribution:')
    );
    assert.match(mpvBlock, /localPatches: appliedMpvPatches/);
});

test('hashes the patch registry and every patch into the macOS cache key', () => {
    const workflow = fs.readFileSync(
        path.join(workspaceRoot, '.github', 'workflows', 'build-and-make.yaml'),
        'utf8'
    );
    const darwinStart = workflow.indexOf("if (targetPlatform === 'darwin')");
    const darwinEnd = workflow.indexOf(
        "} else if (targetPlatform === 'win32')",
        darwinStart
    );
    assert.ok(darwinStart >= 0 && darwinEnd > darwinStart);
    const darwinBranch = workflow.slice(darwinStart, darwinEnd);
    for (const hashedPath of [
        'tools/embedded-mpv/macos-source-patches.mjs',
        ...MACOS_SOURCE_PATCHES.map((patch) => patch.path),
    ]) {
        assert.ok(
            darwinBranch.includes(`'${hashedPath}'`),
            `${hashedPath} is missing from the macOS cache key`
        );
    }
});

test('runs the patch tests in the packaging project', () => {
    const project = JSON.parse(
        fs.readFileSync(
            path.join(workspaceRoot, 'tools', 'packaging', 'project.json'),
            'utf8'
        )
    );
    assert.match(
        project.targets.test.options.command,
        /tools\/embedded-mpv\/macos-source-patches\.test\.mjs/
    );
    for (const input of [
        '{workspaceRoot}/tools/embedded-mpv/macos-source-patches.mjs',
        '{workspaceRoot}/tools/embedded-mpv/macos-source-patches.test.mjs',
        '{workspaceRoot}/tools/embedded-mpv/patches/**/*',
    ]) {
        assert.ok(project.targets.test.inputs.includes(input), input);
    }
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
    generateAppImageZsync,
    stageAppImageTools,
} from './appimage-updates.mjs';

const targets = [
    ['runtime-x64', 'x86_64'],
    ['runtime-arm64', 'arm64'],
    ['runtime-arm32', 'armv7l'],
];
const section =
    '[27] .upd_info PROGBITS 0000000000000000 000010 000400 00 0 0 1';

function fixture(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'appimage-'));
    t.after(() => fs.rmSync(root, { force: true, recursive: true }));
    const cache = path.join(root, 'cache');
    fs.mkdirSync(path.join(cache, 'runtimes'), { recursive: true });
    const original = Buffer.concat([
        Buffer.alloc(16, 1),
        Buffer.alloc(1024),
        Buffer.from('end'),
    ]);
    for (const [file] of targets) {
        fs.writeFileSync(path.join(cache, 'runtimes', file), original);
    }
    return { cache, original, tools: path.join(root, 'tools') };
}

test('AppImages use the static toolset instead of loading libfuse.so.2 on the host', () => {
    const config = createRequire(import.meta.url)(
        '../../electron-builder.json'
    );
    assert.equal(config.toolsets?.appimage, '1.0.3');
});

test('only the reserved bytes of each staged runtime get a stable, architecture-specific update source', (t) => {
    const { cache, original, tools } = fixture(t);
    stageAppImageTools(cache, tools, (command, [flag, file]) => {
        assert.equal(command, 'readelf');
        assert.equal(flag, '-SW');
        return file.endsWith('arm32')
            ? section.replace('0000000000000000', '00000000')
            : section;
    });

    for (const [file, arch] of targets) {
        const expected = Buffer.from(original);
        expected.write(
            `gh-releases-zsync|4gray|iptvnator|latest|iptvnator-*-linux-${arch}.AppImage.zsync`,
            16
        );
        assert.deepEqual(
            fs.readFileSync(path.join(tools, 'runtimes', file)),
            expected
        );
        assert.deepEqual(
            fs.readFileSync(path.join(cache, 'runtimes', file)),
            original
        );
    }
});

test('rejects missing, undersized, out-of-bounds or occupied update sections', (t) => {
    const { cache, tools } = fixture(t);
    for (const [i, header] of [
        '',
        section.replace('000400', '000010'),
        section.replace('000400', '000500'),
        section.replace('000010', '000008'),
    ].entries()) {
        assert.throws(
            () => stageAppImageTools(cache, tools + i, () => header),
            /\.upd_info/
        );
    }
});

test('zsyncmake uses the exact release filenames relative to each control file', (t) => {
    const { cache } = fixture(t);
    const generated = [];
    generateAppImageZsync(cache, '1.2.3', (command, args, { cwd }) => {
        assert.equal(cwd, cache);
        const arch = targets[generated.length][1];
        const name = `iptvnator-1.2.3-linux-${arch}.AppImage`;
        if (command === 'readelf') {
            assert.deepEqual(args, ['-p', '.upd_info', name]);
            return `  [     0]  gh-releases-zsync|4gray|iptvnator|latest|iptvnator-*-linux-${arch}.AppImage.zsync\n`;
        }
        assert.equal(command, 'zsyncmake');
        assert.deepEqual(args, ['-u', name, name]);
        fs.writeFileSync(path.join(cwd, name + '.zsync'), 'URL: ' + name);
        generated.push(arch);
    });
    assert.deepEqual(generated, ['x86_64', 'arm64', 'armv7l']);
});

test('a missing or wrong-architecture update source stops generation', () => {
    for (const dump of [
        '',
        '[ 0] gh-releases-zsync|4gray|iptvnator|latest|iptvnator-*-linux-arm64.AppImage.zsync',
    ]) {
        assert.throws(
            () =>
                generateAppImageZsync('.', '1.2.3', (command) => {
                    assert.equal(command, 'readelf');
                    return dump;
                }),
            /Incorrect AppImage update information/
        );
    }
});

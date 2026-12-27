import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parse } from 'yaml';
import {
    pinnedSources,
    prepareSources,
    readPinnedResponse,
} from '../scripts/fetch-media3-ffmpeg-sources.mjs';

const pinned = pinnedSources();
function source(name, text) {
    const bytes = Buffer.from(text);
    return {
        name,
        size: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        url: `https://fixture.invalid/${name}`,
        bytes,
    };
}
function fixture(t) {
    const directory = mkdtempSync(join(tmpdir(), 'media3-source-cache-test-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    return {
        directory,
        sources: [
            source('a.tar.xz', 'tar bytes'),
            source('b.java', 'java bytes'),
        ],
    };
}

test('pinned cache has exactly six verified upstream sources and bounded 10,539,436 bytes', () => {
    assert.equal(pinned.length, 6);
    assert.equal(
        pinned.reduce((sum, s) => sum + s.size, 0),
        10539436
    );
    assert.equal(
        pinned[0].url,
        'https://ffmpeg.org/releases/ffmpeg-6.1.6.tar.xz'
    );
    for (const s of pinned.slice(1))
        assert.match(
            s.url,
            /raw\.githubusercontent\.com\/androidx\/media\/8c6678b657ede1e7883fc164ef73ed483c7796c3\//
        );
    assert.ok(pinned.every((s) => /^[a-f0-9]{64}$/.test(s.sha256)));
});
test('cold source fill then warm cache hit verifies all bytes with zero network requests', async (t) => {
    const { directory, sources } = fixture(t);
    let calls = 0;
    const first = await prepareSources(directory, sources, async (s) => {
        calls++;
        return s.bytes;
    });
    assert.equal(first.reused, 0);
    assert.equal(calls, 2);
    const hit = await prepareSources(directory, sources, async () => {
        throw new Error('must not fetch');
    });
    assert.equal(hit.reused, 2);
    assert.deepEqual(readdirSync(directory).sort(), ['a.tar.xz', 'b.java']);
    assert.deepEqual(
        readFileSync(join(directory, 'a.tar.xz')),
        sources[0].bytes
    );
});
test('partial source cache only fetches missing verified bytes', async (t) => {
    const { directory, sources } = fixture(t);
    writeFileSync(join(directory, sources[0].name), sources[0].bytes);
    const result = await prepareSources(directory, sources, async (s) => {
        assert.equal(s.name, 'b.java');
        return s.bytes;
    });
    assert.equal(result.reused, 1);
});
test('corrupted restored byte fails closed before any network or replacement', async (t) => {
    const { directory, sources } = fixture(t);
    writeFileSync(join(directory, 'a.tar.xz'), Buffer.from('bad bytes'));
    await assert.rejects(
        prepareSources(directory, sources, async () => {
            throw new Error('must not fetch');
        }),
        /checksum\/size mismatch|Invalid cached source/
    );
    assert.deepEqual(readdirSync(directory), ['a.tar.xz']);
});
test('foreign compiled output is rejected rather than saved or used', async (t) => {
    const { directory, sources } = fixture(t);
    writeFileSync(join(directory, 'libffmpegJNI.so'), 'not a source');
    await assert.rejects(
        prepareSources(directory, sources, async () => {
            throw new Error('must not fetch');
        }),
        /Unexpected file/
    );
});
test('corrupted download and HTTP failure never publish a source file', async (t) => {
    const { directory, sources } = fixture(t);
    await assert.rejects(
        prepareSources(directory, sources, async () => Buffer.from('wrong')),
        /checksum\/size mismatch/
    );
    assert.deepEqual(readdirSync(directory), []);
    await assert.rejects(
        prepareSources(directory, sources, async () => {
            throw new Error('HTTP 503');
        }),
        /HTTP 503/
    );
    assert.deepEqual(readdirSync(directory), []);
});
test('response reader rejects non-success, oversized and wrong bytes', async () => {
    const s = source('a.java', 'valid');
    assert.deepEqual(
        await readPinnedResponse(s, async () => new Response('valid')),
        s.bytes
    );
    await assert.rejects(
        readPinnedResponse(
            s,
            async () => new Response('error', { status: 503 })
        ),
        /HTTP 503/
    );
    await assert.rejects(
        readPinnedResponse(s, async () => new Response('too long')),
        /Oversized/
    );
    await assert.rejects(
        readPinnedResponse(s, async () => new Response('wrong')),
        /checksum/
    );
});
test('workflow restores exact source key, verifies bytes and saves only on trusted master', () => {
    const workflow = parse(
        readFileSync(
            new URL(
                '../../.github/workflows/build-tv-shell-apk.yml',
                import.meta.url
            ),
            'utf8'
        )
    );
    const steps = workflow.jobs.build.steps;
    const restore = steps.findIndex(
        (s) => s.name === 'Restore pinned Media3 and FFmpeg sources (read only)'
    );
    const verify = steps.findIndex(
        (s) => s.name === 'Verify or fetch pinned Media3 and FFmpeg sources'
    );
    const save = steps.findIndex(
        (s) => s.name === 'Save verified source-only cache (master pushes only)'
    );
    const apk = steps.findIndex((s) => s.name === 'Build the APK');
    assert.ok(restore >= 0 && restore < verify && verify < save && save < apk);
    assert.equal(steps[restore].uses, 'actions/cache/restore@v6');
    assert.equal(steps[save].uses, 'actions/cache/save@v6');
    assert.deepEqual(steps[restore].with, steps[save].with);
    assert.equal(
        steps[save].with.path,
        '${{ runner.temp }}/media3-ffmpeg-sources'
    );
    assert.equal(
        steps[save].with.key,
        "tv-shell-media3-ffmpeg-sources-v1-${{ hashFiles('tv-shell/scripts/media3-ffmpeg-sources.sha256') }}"
    );
    assert.match(steps[save].if, /github\.event_name == 'push'/);
    assert.match(steps[save].if, /github\.ref == 'refs\/heads\/master'/);
    assert.match(steps[save].if, /cache-hit != 'true'/);
    assert.equal(
        steps[apk].env.IPTVNATOR_MEDIA3_SOURCE_DIR,
        '${{ runner.temp }}/media3-ffmpeg-sources'
    );
    assert.match(
        steps[apk].run,
        /\.\/gradlew --no-daemon :app:assembleRelease/
    );
    const script = readFileSync(
        new URL('../scripts/build-media3-ffmpeg.sh', import.meta.url),
        'utf8'
    );
    assert.ok(
        script.indexOf('shasum -a 256 --check') < script.indexOf('tar -xf')
    );
    assert.ok(
        script.indexOf('shasum -a 256 --check') <
            script.indexOf('build_abi arm64-v8a')
    );
});

import { createHash, randomUUID } from 'node:crypto';
import {
    lstatSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    renameSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

// Exactly the upstream Media3 1.11.1 commit used by build-media3-ffmpeg.sh.
const media3Commit = '8c6678b657ede1e7883fc164ef73ed483c7796c3';
const upstream = `https://raw.githubusercontent.com/androidx/media/${media3Commit}/libraries/decoder_ffmpeg/src/main`;
const java = `${upstream}/java/androidx/media3/decoder/ffmpeg`;
const descriptions = [
    [
        'ffmpeg-6.1.6.tar.xz',
        10497884,
        'https://ffmpeg.org/releases/ffmpeg-6.1.6.tar.xz',
    ],
    ['FfmpegAudioDecoder.java', 11765, `${java}/FfmpegAudioDecoder.java`],
    ['FfmpegAudioRenderer.java', 7955, `${java}/FfmpegAudioRenderer.java`],
    [
        'FfmpegDecoderException.java',
        1082,
        `${java}/FfmpegDecoderException.java`,
    ],
    ['FfmpegLibrary.java', 5094, `${java}/FfmpegLibrary.java`],
    ['ffmpeg_jni.cc', 15656, `${upstream}/jni/ffmpeg_jni.cc`],
];

export function pinnedSources() {
    const manifest = readFileSync(
        new URL('./media3-ffmpeg-sources.sha256', import.meta.url),
        'utf8'
    );
    const hashes = new Map();
    for (const line of manifest.trim().split(/\r?\n/)) {
        const match = /^([a-f0-9]{64})  ([A-Za-z0-9_.-]+)$/.exec(line);
        if (!match || hashes.has(match[2]))
            throw new Error('Invalid pinned source manifest');
        hashes.set(match[2], match[1]);
    }
    if (hashes.size !== descriptions.length)
        throw new Error('Wrong pinned source count');
    return descriptions.map(([name, size, url]) => {
        const sha256 = hashes.get(name);
        if (!sha256) throw new Error(`Missing pinned digest: ${name}`);
        return { name, size, url, sha256 };
    });
}

function verify(bytes, source) {
    if (
        bytes.length !== source.size ||
        createHash('sha256').update(bytes).digest('hex') !== source.sha256
    ) {
        throw new Error(`Pinned source checksum/size mismatch: ${source.name}`);
    }
}

function verifyFile(file, source) {
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== source.size) {
        throw new Error(`Invalid cached source file: ${source.name}`);
    }
    verify(readFileSync(file), source);
}

export async function readPinnedResponse(source, request = fetch) {
    const response = await request(source.url, {
        signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok || !response.body)
        throw new Error(
            `Unable to download ${source.name}: HTTP ${response.status}`
        );
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
        size += chunk.byteLength;
        if (size > source.size)
            throw new Error(`Oversized pinned source: ${source.name}`);
        chunks.push(Buffer.from(chunk));
    }
    const bytes = Buffer.concat(chunks);
    verify(bytes, source);
    return bytes;
}

async function download(source) {
    for (let attempt = 0; ; attempt++) {
        try {
            return await readPinnedResponse(source);
        } catch (error) {
            if (attempt === 2) throw error;
            console.warn(`Retrying ${source.name}: ${error.message}`);
            await setTimeout(1000 * (attempt + 1));
        }
    }
}

export async function prepareSources(
    directory,
    sources = pinnedSources(),
    fetcher = download
) {
    mkdirSync(directory, { recursive: true });
    const dirStat = lstatSync(directory);
    if (!dirStat.isDirectory() || dirStat.isSymbolicLink())
        throw new Error('Invalid source cache directory');
    const wanted = new Map();
    for (const source of sources) {
        if (
            !/^[A-Za-z0-9_.-]+$/.test(source.name) ||
            ['.', '..'].includes(source.name) ||
            wanted.has(source.name)
        ) {
            throw new Error('Invalid or duplicate source filename');
        }
        wanted.set(source.name, source);
    }
    const existing = new Set(readdirSync(directory));
    // Validate all restored data before fetching anything. A corrupted or
    // foreign cache is not silently replaced or used, and never saved again.
    for (const name of existing) {
        const source = wanted.get(name);
        if (!source)
            throw new Error(`Unexpected file in source cache: ${name}`);
        verifyFile(join(directory, name), source);
    }
    for (const source of sources) {
        if (existing.has(source.name)) continue;
        const bytes = await fetcher(source);
        verify(bytes, source);
        const target = join(directory, source.name);
        const temporary = `${target}.${randomUUID()}.partial`;
        let owned = false;
        try {
            writeFileSync(temporary, bytes, { flag: 'wx' });
            owned = true;
            renameSync(temporary, target);
        } finally {
            if (owned) rmSync(temporary, { force: true });
        }
    }
    // The six pinned archives/sources (no compiled output) are the only
    // files eligible for the cache. Verify complete exact data once more.
    for (const source of sources)
        verifyFile(join(directory, source.name), source);
    return {
        files: sources.length,
        bytes: sources.reduce((sum, source) => sum + source.size, 0),
        reused: existing.size,
    };
}

if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
    if (process.argv.length !== 3)
        throw new Error('Usage: fetch-media3-ffmpeg-sources.mjs DIRECTORY');
    prepareSources(resolve(process.argv[2]))
        .then((result) => console.log(JSON.stringify(result)))
        .catch((error) => {
            console.error(error.message);
            process.exitCode = 1;
        });
}

#!/usr/bin/env node
/**
 * Regenerates the audio-codec fixtures used by
 * `apps/web-e2e/src/web-player-audio-decode.e2e.ts`:
 *
 *   - vp9-eac3.mkv — VP9 video with E-AC-3 audio, which Chromium plays as
 *     silent video (it has no AC-3/E-AC-3 decoder).
 *   - vp9-opus.mkv — the same video with Opus audio, which Chromium decodes.
 *   - h264-ac3.mpegts — a transport stream with H.264 video and AC-3 audio, the
 *     live channel of `web-player-server-audio.e2e.ts`. mpegts.js plays only
 *     H.264 or HEVC, so that spec skips itself in a Chromium without H.264.
 *
 * VP9 is deliberate: Playwright's bundled Chromium ships no proprietary video
 * codecs, so the picture must decode there for the audio to be the only
 * difference. Twelve seconds outlast the four seconds of played time the web
 * player waits for before it reports missing audio.
 *
 * Requirements: ffmpeg built with libvpx-vp9, libopus and libx264 (its native
 * eac3 and ac3 encoders are enough for the Dolby tracks). Byte-exact output across ffmpeg versions is
 * not guaranteed — the committed files are the source of truth for CI.
 *
 * Usage: node apps/web-e2e/src/fixtures/audio-codecs/generate-fixture.mjs
 */
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT_DIR = dirname(fileURLToPath(import.meta.url));
const DURATION_SECONDS = 12;

const VIDEO_INPUT = ['-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=12'];
const AUDIO_INPUT = [
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:sample_rate=48000',
];
const VIDEO_CODEC = [
    '-c:v',
    'libvpx-vp9',
    '-b:v',
    '40k',
    '-deadline',
    'realtime',
];

for (const [file, audioCodec] of [
    ['vp9-eac3.mkv', ['-c:a', 'eac3', '-b:a', '96k', '-ac', '2']],
    ['vp9-opus.mkv', ['-c:a', 'libopus', '-b:a', '32k', '-ac', '2']],
]) {
    execFileSync(
        'ffmpeg',
        [
            '-v',
            'error',
            '-y',
            ...VIDEO_INPUT,
            ...AUDIO_INPUT,
            '-t',
            String(DURATION_SECONDS),
            ...VIDEO_CODEC,
            ...audioCodec,
            '-fflags',
            '+bitexact',
            '-map_metadata',
            '-1',
            join(OUT_DIR, file),
        ],
        { stdio: 'inherit' }
    );
}

execFileSync(
    'ffmpeg',
    [
        '-v',
        'error',
        '-y',
        ...VIDEO_INPUT,
        ...AUDIO_INPUT,
        '-t',
        String(DURATION_SECONDS),
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-pix_fmt',
        'yuv420p',
        '-g',
        '12',
        '-b:v',
        '60k',
        '-c:a',
        'ac3',
        '-b:a',
        '96k',
        '-ac',
        '2',
        '-fflags',
        '+bitexact',
        '-map_metadata',
        '-1',
        '-f',
        'mpegts',
        join(OUT_DIR, 'h264-ac3.mpegts'),
    ],
    { stdio: 'inherit' }
);

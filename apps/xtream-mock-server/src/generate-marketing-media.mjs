/**
 * Regenerate the offline media with Node and FFmpeg (libx264, libvpx, libvorbis, libopus):
 * node apps/xtream-mock-server/src/generate-marketing-media.mjs
 * Both servers serve the checked-in bytes. Neither starts an encoder.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = fileURLToPath(
    new URL('../../../libs/shared/marketing-fixtures/media/', import.meta.url)
);
const duration = 12;
const fps = 12;
const size = '320x180';
const testCards = [
    ['#123955', '#30c2ce', 350],
    ['#224c33', '#b9eb6b', 390],
    ['#632071', '#ff9ac7', 430],
    ['#672632', '#ffb991', 470],
    ['#273057', '#c4adff', 510],
    ['#184357', '#49deaa', 550],
    ['#305c83', '#f9d55f', 590],
    ['#764228', '#d2e790', 630],
];

function ffmpeg(options, input) {
    execFileSync(
        'ffmpeg',
        ['-nostdin', '-loglevel', 'error', '-y', ...options],
        {
            cwd: root,
            input,
        }
    );
}

// A continuously moving marker distinguishes playing video from a frozen frame.
// Each card also carries a different quiet test tone, with no music.
async function cardFrame(index, frame) {
    const [base, accent] = testCards[index];
    const x = 26 + Math.round((268 * frame) / (duration * fps));
    const tick = frame % fps;
    const time = String(Math.floor(frame / fps)).padStart(2, '0');
    const slots = testCards
        .map(
            ([, color], i) =>
                `<rect x="${26 + i * 34}" y="119" width="31" height="${i === index ? 12 : 5}" fill="${color}"/>`
        )
        .join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180">
        <rect width="320" height="180" fill="${base}"/>
        <g fill="${accent}" opacity=".28" transform="translate(${185 + index * 10} 60) rotate(${index * 27})">
            <rect x="-55" y="-55" width="110" height="110" rx="${index * 7}"/>
            <circle r="35" fill="${base}"/>
        </g>
        <g font-family="sans-serif" fill="#ffffff">
            <text x="26" y="33" font-weight="bold" font-size="12" letter-spacing="2">TEST PATTERN</text>
            <text x="26" y="90" font-size="40" font-weight="bold">SIGNAL 0${index + 1}</text>
            <text x="239" y="33" font-size="13">00:${time}</text>
        </g>
        <circle cx="285" cy="28" r="${3 + Math.floor(tick / 4)}" fill="${accent}"/>
        ${slots}
        <path d="M26 148H294" stroke="white" opacity=".35" stroke-width="2"/>
        <path d="M26 148H${x}" stroke="${accent}" stroke-width="3"/>
        <circle cx="${x}" cy="148" r="6" fill="white"/>
    </svg>`;
    return sharp(Buffer.from(svg)).removeAlpha().raw().toBuffer();
}
const tone = (hz) =>
    `sine=frequency=${hz}:sample_rate=48000:duration=${duration}`;
const h264 = [
    '-c:v',
    'libx264',
    '-threads',
    '1',
    '-pix_fmt',
    'yuv420p',
    '-profile:v',
    'baseline',
    '-g',
    String(fps * 2),
    '-crf',
    '22',
];
for (const [index, [, , hz]] of testCards.entries()) {
    const frames = [];
    for (let frame = 0; frame < duration * fps; frame++)
        frames.push(await cardFrame(index, frame));
    ffmpeg(
        [
            '-f',
            'rawvideo',
            '-pix_fmt',
            'rgb24',
            '-video_size',
            size,
            '-framerate',
            String(fps),
            '-i',
            'pipe:0',
            '-f',
            'lavfi',
            '-i',
            tone(hz),
            ...h264,
            '-c:a',
            'aac',
            '-b:a',
            '40k',
            '-af',
            'volume=0.25',
            '-f',
            'mpegts',
            `card-${index}.mpegts`,
        ],
        Buffer.concat(frames)
    );
}

ffmpeg([
    '-i',
    'card-2.mpegts',
    '-vf',
    'scale=160:90',
    ...h264,
    '-c:a',
    'copy',
    '-f',
    'mpegts',
    'small.mpegts',
]);
ffmpeg([
    '-i',
    'card-0.mpegts',
    '-c',
    'copy',
    '-movflags',
    '+faststart',
    'movie.mp4',
]);
const temp = mkdtempSync(join(tmpdir(), 'demo-subtitles-'));
try {
    const captions = join(temp, 'cues.srt');
    writeFileSync(
        captions,
        '1\n00:00:00,300 --> 00:00:05,900\nFirst test cue\n\n2\n00:00:06,000 --> 00:00:11,900\nSecond test cue\n'
    );
    ffmpeg([
        '-i',
        'card-1.mpegts',
        '-f',
        'lavfi',
        '-i',
        tone(760),
        '-i',
        captions,
        '-map',
        '0:v',
        '-map',
        '0:a',
        '-map',
        '1:a',
        '-map',
        '2:s',
        '-c:v',
        'libvpx-vp9',
        '-g',
        '24',
        '-threads',
        '1',
        '-b:v',
        '0',
        '-crf',
        '32',
        '-c:a',
        'libvorbis',
        '-q:a',
        '1',
        '-filter:a:1',
        'volume=0.25',
        '-c:s',
        'srt',
        '-metadata:s:a:0',
        'language=eng',
        '-metadata:s:a:1',
        'language=fra',
        '-metadata:s:s:0',
        'language=eng',
        'tracks.mkv',
    ]);
} finally {
    rmSync(temp, { recursive: true, force: true });
}
ffmpeg([
    '-i',
    'tracks.mkv',
    '-map',
    '0:v',
    '-map',
    '0:a:0',
    '-c:v',
    'copy',
    '-c:a',
    'libopus',
    '-b:a',
    '32k',
    '-t',
    '12',
    '-f',
    'dash',
    '-dash_segment_type',
    'mp4',
    '-seg_duration',
    '13',
    '-init_seg_name',
    'init-$RepresentationID$.mp4',
    '-media_seg_name',
    'part-$RepresentationID$-$Number$.m4s',
    '53008.mpd',
]);

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

export type SpawnConverter = (
    command: string,
    args: readonly string[]
) => ChildProcessWithoutNullStreams;

export interface AudioConversionOptions {
    /** Program to run. Default: `IPTVNATOR_FFMPEG_PATH`, then `ffmpeg`. */
    readonly ffmpegPath?: string;
    /** Conversions at once; 0 turns the route off. */
    readonly maxConversions?: number;
    readonly spawn?: SpawnConverter;
    /** Whether the program can be started. Default: run it with `-version`. */
    readonly probe?: () => Promise<boolean>;
    /** Milliseconds without provider data before the stream is given up. */
    readonly idleTimeoutMs?: number;
    /** Clock for ticket expiry. */
    readonly now?: () => number;
}

export const DEFAULT_MAX_AUDIO_CONVERSIONS = 2;
export const AUDIO_CONVERSION_IDLE_TIMEOUT_MS = 30_000;

export function audioConversionFfmpegPath(
    options: AudioConversionOptions
): string {
    return (
        options.ffmpegPath ||
        process.env['IPTVNATOR_FFMPEG_PATH']?.trim() ||
        'ffmpeg'
    );
}

export function audioConversionLimit(options: AudioConversionOptions): number {
    if (options.maxConversions !== undefined) return options.maxConversions;
    const raw = process.env['IPTVNATOR_AUDIO_CONVERSIONS']?.trim();
    if (!raw) return DEFAULT_MAX_AUDIO_CONVERSIONS;
    const value = Number(raw);
    return Number.isInteger(value) && value >= 0
        ? value
        : DEFAULT_MAX_AUDIO_CONVERSIONS;
}

export const spawnConverter: SpawnConverter = (command, args) =>
    spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'] });

/** Resolves once; a missing or broken program counts as unavailable. */
export function probeFfmpeg(
    command: string,
    start: SpawnConverter
): Promise<boolean> {
    return new Promise((resolve) => {
        try {
            const child = start(command, ['-hide_banner', '-version']);
            child.once('error', () => resolve(false));
            child.once('exit', (code) => resolve(code === 0));
            child.stdout.resume();
            child.stderr.resume();
            child.stdin.end();
        } catch {
            resolve(false);
        }
    });
}

/**
 * Copies the picture and turns the first sound track into stereo AAC, from
 * standard input to an MPEG transport stream on standard output. The source
 * container is probed, so a transport stream and a Matroska file both work.
 */
export const AUDIO_CONVERSION_ARGS: readonly string[] = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostdin',
    '-probesize',
    '2M',
    '-analyzeduration',
    '2M',
    '-copyts',
    '-i',
    'pipe:0',
    '-map',
    '0:v:0?',
    '-map',
    '0:a:0',
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-ac',
    '2',
    '-b:a',
    '192k',
    '-muxdelay',
    '0',
    '-muxpreload',
    '0',
    '-mpegts_flags',
    '+resend_headers',
    '-flush_packets',
    '1',
    '-f',
    'mpegts',
    'pipe:1',
];

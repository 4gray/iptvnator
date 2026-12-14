import { DVR_ERROR_CODES } from '@iptvnator/shared/interfaces';
import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import {
    buildFfmpegArgs,
    classifyFfmpegError,
    extractSingleClearKeyHex,
    runFfmpegCapture,
    type SpawnProcessFn,
} from './dvr-ffmpeg-capture';
import { reserveRecordingFile } from './dvr-file-reservation';
import { redactDvrErrorMessage } from './dvr-channel-key';

class FakeChildProcess extends EventEmitter {
    readonly stdin = new PassThrough();
    readonly stdout = new PassThrough();
    readonly stderr = new PassThrough();
    exitCode: number | null = null;
    signalCode: NodeJS.Signals | null = null;
    killedSignals: string[] = [];
    stdinWrites: string[] = [];

    constructor() {
        super();
        this.stdin.on('data', (chunk) => {
            this.stdinWrites.push(chunk.toString('utf8'));
        });
    }

    kill(signal: NodeJS.Signals = 'SIGTERM'): boolean {
        this.killedSignals.push(signal);
        this.signalCode = signal;
        setImmediate(() => this.emit('close', null, signal));
        return true;
    }

    finish(code: number, stderrText = ''): void {
        if (stderrText) {
            this.stderr.write(stderrText);
        }
        this.stderr.end();
        this.stdout.end();
        this.exitCode = code;
        setImmediate(() => this.emit('close', code, null));
    }
}

describe('dvr-ffmpeg-capture', () => {
    let tempDir: string;

    beforeEach(async () => {
        tempDir = await mkdtemp(join(tmpdir(), 'iptvnator-dvr-ffmpeg-'));
    });

    afterEach(async () => {
        await rm(tempDir, { recursive: true, force: true });
    });

    it('builds safe ffmpeg arguments for HTTP DASH (with ClearKey) and RTSP TCP', () => {
        const clearKeyHex = '00112233445566778899aabbccddeeff';
        const args = buildFfmpegArgs({
            streamUrl: 'https://cdn.example.test/live/manifest.mpd',
            headers: {
                'User-Agent': 'SyntheticAgent/1.0\r\nX-Injected: bad',
                Referer: 'https://portal.example.test/\r\nBad: 1',
            },
            drm: {
                licenseType: 'clearkey',
                supported: true,
                clearKeys: { kid1: clearKeyHex },
            },
        });

        expect(args).toContain('-protocol_whitelist');
        expect(args[args.indexOf('-protocol_whitelist') + 1]).not.toContain('file');
        expect(args[args.indexOf('-protocol_whitelist') + 1]).not.toContain('pipe');
        expect(args[args.indexOf('-user_agent') + 1]).toBe(
            'SyntheticAgent/1.0 X-Injected: bad'
        );
        expect(args[args.indexOf('-headers') + 1]).toBe(
            'Referer: https://portal.example.test/ Bad: 1\r\n'
        );
        expect(args[args.indexOf('-cenc_decryption_key') + 1]).toBe(clearKeyHex);
        expect(args.slice(-2)).toEqual(['mpegts', 'pipe:1']);

        const rtspArgs = buildFfmpegArgs({
            streamUrl: 'rtsp://cam.example.test/live/ch1',
        });
        expect(rtspArgs).toContain('-rtsp_transport');
        expect(rtspArgs[rtspArgs.indexOf('-rtsp_transport') + 1]).toBe('tcp');
    });

    it('rejects control characters in stream URLs and multi-key ClearKey extraction returns null', () => {
        expect(() =>
            buildFfmpegArgs({ streamUrl: 'https://cdn.example.test/a.mpd\r\n' })
        ).toThrow();

        expect(
            extractSingleClearKeyHex({
                licenseType: 'clearkey',
                supported: true,
                clearKeys: {
                    k1: '00112233445566778899aabbccddeeff',
                    k2: 'ffeeddccbbaa99887766554433221100',
                },
            })
        ).toBeNull();
    });

    it('classifies DRM, ENOENT, unsupported codec, and redacts credentialed URLs from stderr', () => {
        const enoent = Object.assign(new Error('missing'), { code: 'ENOENT' });
        expect(classifyFfmpegError('', null, enoent).code).toBe(
            DVR_ERROR_CODES.FFMPEG_REQUIRED
        );
        expect(
            classifyFfmpegError('Error opening cenc widevine key', 1).code
        ).toBe(DVR_ERROR_CODES.DRM_NOT_SUPPORTED);
        expect(
            classifyFfmpegError('Invalid data found when processing input', 1).code
        ).toBe(DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT);

        const netErr = classifyFfmpegError(
            'Failed https://user:secret@private.example.test:8080/live?token=abc',
            1
        );
        expect(netErr.code).toBe(DVR_ERROR_CODES.STREAM_UNREACHABLE);
        expect(netErr.message).not.toContain('secret');
        expect(netErr.message).not.toContain('abc');
        expect(netErr.message).not.toContain('private.example.test');
    });

    it('does not reserve an output file when ffmpeg fails before emitting video bytes', async () => {
        const fakeChild = new FakeChildProcess();
        const reserveSpy = jest.fn(async (ext: 'ts' | 'mp4') =>
            reserveRecordingFile({
                directory: tempDir,
                channelName: 'DASH Channel',
                ext,
            })
        );
        const controller = new AbortController();

        const runPromise = runFfmpegCapture({
            executablePath: '/usr/bin/ffmpeg',
            streamUrl: 'https://cdn.example.test/live.mpd',
            signal: controller.signal,
            reserveOutput: reserveSpy,
            appendBytes: async () => undefined,
            getBytesWritten: () => 0,
            finalizeOutcome: async (status, error) => ({
                status,
                filePath: null,
                bytesWritten: 0,
                ...(error instanceof Error
                    ? {
                          errorCode: (error as { code?: never }).code,
                          errorMessage: redactDvrErrorMessage(error),
                      }
                    : {}),
            }),
            spawnFn: (() => fakeChild as unknown as ChildProcess) as SpawnProcessFn,
        });

        setImmediate(() =>
            fakeChild.finish(1, 'cenc encryption key missing for widevine')
        );

        const res = await runPromise;
        expect(reserveSpy).not.toHaveBeenCalled();
        expect(res.status).toBe('failed');
        expect(res.errorCode).toBe(DVR_ERROR_CODES.DRM_NOT_SUPPORTED);
    });

    it('reserves output on first stdout chunk, writes TS bytes, and stops cleanly on abort', async () => {
        const fakeChild = new FakeChildProcess();
        let reserved: Awaited<ReturnType<typeof reserveRecordingFile>> | null = null;
        let bytesWritten = 0;
        const controller = new AbortController();

        const runPromise = runFfmpegCapture({
            executablePath: '/usr/bin/ffmpeg',
            streamUrl: 'rtsp://cam.example.test/live',
            signal: controller.signal,
            terminateGraceMs: 25,
            reserveOutput: async (ext) => {
                if (!reserved) {
                    reserved = await reserveRecordingFile({
                        directory: tempDir,
                        channelName: 'RTSP Cam',
                        ext,
                    });
                }
                return reserved;
            },
            appendBytes: async (chunk) => {
                await new Promise<void>((resolve, reject) => {
                    reserved!.stream.write(chunk, (err) =>
                        err ? reject(err) : resolve()
                    );
                });
                bytesWritten += chunk.length;
            },
            getBytesWritten: () => bytesWritten,
            finalizeOutcome: async (status, error) => {
                if (reserved) await reserved.close();
                return {
                    status: bytesWritten > 0 ? status : 'failed',
                    filePath: bytesWritten > 0 ? reserved!.targetPath : null,
                    bytesWritten,
                    ...(error ? { errorMessage: redactDvrErrorMessage(error) } : {}),
                };
            },
            spawnFn: (() => fakeChild as unknown as ChildProcess) as SpawnProcessFn,
        });

        const payload = Buffer.concat([
            Buffer.from([0x47, 0x40, 0x11, 0x10]),
            Buffer.alloc(184, 0xaa),
        ]);
        fakeChild.stdout.write(payload);
        await new Promise((r) => setTimeout(r, 20));
        controller.abort();
        await new Promise((r) => setTimeout(r, 10));
        fakeChild.finish(0);

        const res = await runPromise;
        expect(fakeChild.stdinWrites.join('')).toContain('q');
        expect(res.status).toBe('completed');
        expect(res.bytesWritten).toBe(payload.length);
        await expect(readFile(res.filePath!)).resolves.toEqual(payload);
    });

    it('aborts hung ffmpeg stream on inactivity timeout', async () => {
        const fakeChild = new FakeChildProcess();
        const controller = new AbortController();

        const res = await runFfmpegCapture({
            executablePath: '/usr/bin/ffmpeg',
            streamUrl: 'rtmp://stream.example.test/live',
            signal: controller.signal,
            inactivityTimeoutMs: 30,
            terminateGraceMs: 10,
            reserveOutput: async (ext) =>
                reserveRecordingFile({
                    directory: tempDir,
                    channelName: 'RTMP Feed',
                    ext,
                }),
            appendBytes: async () => undefined,
            getBytesWritten: () => 0,
            finalizeOutcome: async (status, error) => ({
                status,
                filePath: null,
                bytesWritten: 0,
                ...(error instanceof Error
                    ? {
                          errorCode: (error as { code?: never }).code,
                          errorMessage: redactDvrErrorMessage(error),
                      }
                    : {}),
            }),
            spawnFn: (() => fakeChild as unknown as ChildProcess) as SpawnProcessFn,
        });

        expect(res.status).toBe('failed');
        expect(res.errorCode).toBe(DVR_ERROR_CODES.STREAM_UNREACHABLE);
        expect(fakeChild.killedSignals).toContain('SIGTERM');
    });
});

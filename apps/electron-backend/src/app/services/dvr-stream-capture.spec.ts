jest.mock('electron', () => ({
    app: {
        getPath: jest.fn(),
    },
}));

import { DVR_ERROR_CODES } from '@iptvnator/shared/interfaces';
import { createCipheriv, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import * as dvrFfmpegCapture from './dvr-ffmpeg-capture';
import * as dvrFfmpegLocator from './dvr-ffmpeg-locator';
import {
    reserveRecordingFile,
    type DvrOutputExtension,
} from './dvr-file-reservation';
import { sequenceToIvBuffer } from './dvr-hls-parser';
import { alignTsSyncBuffer, captureDvrStream } from './dvr-stream-capture';

function makeTsPacket(fillByte: number): Buffer {
    const buf = Buffer.alloc(188, fillByte);
    buf[0] = 0x47;
    return buf;
}

describe('dvr-stream-capture', () => {
    const proxyEnvKeys = [
        'http_proxy',
        'https_proxy',
        'HTTP_PROXY',
        'HTTPS_PROXY',
    ] as const;
    const savedProxyEnv: Partial<Record<(typeof proxyEnvKeys)[number], string>> =
        {};
    let tempDir: string;
    let baseUrl: string;
    let server: ReturnType<typeof createServer>;
    let handler: (req: IncomingMessage, res: ServerResponse) => void;

    beforeAll(() => {
        for (const key of proxyEnvKeys) {
            savedProxyEnv[key] = process.env[key];
            delete process.env[key];
        }
    });

    afterAll(() => {
        for (const key of proxyEnvKeys) {
            const value = savedProxyEnv[key];
            if (value === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = value;
            }
        }
    });

    beforeEach(async () => {
        tempDir = await mkdtemp(join(tmpdir(), 'iptvnator-dvr-cap-'));
        handler = (_req, res) => {
            res.statusCode = 404;
            res.end();
        };
        server = createServer((req, res) => handler(req, res));
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        const addr = server.address();
        if (!addr || typeof addr === 'string') throw new Error('bad addr');
        baseUrl = `http://127.0.0.1:${addr.port}`;
    });

    afterEach(async () => {
        await new Promise<void>((resolve) => server.close(() => resolve()));
        await rm(tempDir, { recursive: true, force: true });
    });

    const reserveInTemp = (ext: DvrOutputExtension) =>
        reserveRecordingFile({
            directory: tempDir,
            channelName: 'TestChan',
            ext,
        });

    it('captures raw MPEG-TS and reconnects cleanly with 0x47 sync alignment', async () => {
        let connections = 0;
        const pkt1 = makeTsPacket(0x11);
        const pkt2 = makeTsPacket(0x22);
        const pkt3 = makeTsPacket(0x33);
        const controller = new AbortController();

        handler = (_req, res) => {
            connections += 1;
            res.statusCode = 200;
            res.setHeader('Content-Type', 'video/mp2t');
            if (connections === 1) {
                res.write(pkt1);
                res.end();
                return;
            }
            // Prefix unaligned garbage including a false 0x47 byte, then 2 real packets
            const unalignedPrefix = Buffer.from([0x47, 0xaa, 0xbb, 0xcc]);
            res.write(Buffer.concat([unalignedPrefix, pkt2, pkt3]));
            setTimeout(() => controller.abort(), 30);
        };

        const result = await captureDvrStream({
            streamUrl: `${baseUrl}/live.ts`,
            signal: controller.signal,
            reserveOutput: reserveInTemp,
            reconnectDelaysMs: [10, 10],
        });

        expect(connections).toBeGreaterThanOrEqual(2);
        expect(result.status).toBe('completed');
        expect(result.filePath?.endsWith('.ts')).toBe(true);
        const bytes = await readFile(result.filePath!);
        expect(bytes).toEqual(Buffer.concat([pkt1, pkt2, pkt3]));
    });

    it('aligns TS sync buffer at 0x47 verified +188', () => {
        const falseSync = Buffer.alloc(200, 0x99);
        falseSync[0] = 0x47;
        const real = Buffer.concat([makeTsPacket(0x55), makeTsPacket(0x66)]);
        const res = alignTsSyncBuffer(Buffer.alloc(0), Buffer.concat([falseSync, real]));
        expect(res.aligned).toEqual(real);
    });

    it('resolves master HLS playlist, decrypts AES-128 segments, and stops on ENDLIST', async () => {
        const key = randomBytes(16);
        const seg0Plain = makeTsPacket(0x01);
        const seg1Plain = makeTsPacket(0x02);
        const enc = (plain: Buffer, iv: Buffer) => {
            const c = createCipheriv('aes-128-cbc', key, iv);
            return Buffer.concat([c.update(plain), c.final()]);
        };
        const seg0Enc = enc(seg0Plain, sequenceToIvBuffer(10));
        const seg1Enc = enc(seg1Plain, sequenceToIvBuffer(11));

        handler = (req, res) => {
            if (req.url === '/master.m3u8') {
                res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
                res.end(
                    [
                        '#EXTM3U',
                        '#EXT-X-STREAM-INF:BANDWIDTH=900000',
                        '/low.m3u8',
                        '#EXT-X-STREAM-INF:BANDWIDTH=3000000',
                        '/high.m3u8',
                    ].join('\n')
                );
                return;
            }
            if (req.url === '/high.m3u8') {
                res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
                res.end(
                    [
                        '#EXTM3U',
                        '#EXT-X-TARGETDURATION:1',
                        '#EXT-X-MEDIA-SEQUENCE:10',
                        '#EXT-X-KEY:METHOD=AES-128,URI="/key.bin"',
                        '#EXTINF:1.0,',
                        '/seg10.ts',
                        '#EXTINF:1.0,',
                        '/seg11.ts',
                        '#EXT-X-ENDLIST',
                    ].join('\n')
                );
                return;
            }
            if (req.url === '/key.bin') {
                res.end(key);
                return;
            }
            if (req.url === '/seg10.ts') {
                res.end(seg0Enc);
                return;
            }
            if (req.url === '/seg11.ts') {
                res.end(seg1Enc);
                return;
            }
            res.statusCode = 404;
            res.end();
        };

        const controller = new AbortController();
        const result = await captureDvrStream({
            streamUrl: `${baseUrl}/master.m3u8`,
            signal: controller.signal,
            reserveOutput: reserveInTemp,
            minPollIntervalMs: 10,
            maxPollIntervalMs: 20,
        });

        expect(result.status).toBe('completed');
        expect(result.filePath?.endsWith('.ts')).toBe(true);
        const written = await readFile(result.filePath!);
        expect(written).toEqual(Buffer.concat([seg0Plain, seg1Plain]));
    });

    it('writes EXT-X-MAP init segment once and uses .mp4 extension for fMP4 HLS', async () => {
        const initBytes = Buffer.from('ftypmoov-init');
        const segBytes = Buffer.from('moofmdat-seg1');
        let initRequests = 0;

        handler = (req, res) => {
            if (req.url === '/fmp4.m3u8') {
                res.end(
                    [
                        '#EXTM3U',
                        '#EXT-X-TARGETDURATION:1',
                        '#EXT-X-MAP:URI="/init.mp4"',
                        '#EXTINF:1.0,',
                        '/chunk1.m4s',
                        '#EXT-X-ENDLIST',
                    ].join('\n')
                );
                return;
            }
            if (req.url === '/init.mp4') {
                initRequests += 1;
                res.end(initBytes);
                return;
            }
            if (req.url === '/chunk1.m4s') {
                res.end(segBytes);
                return;
            }
            res.statusCode = 404;
            res.end();
        };

        const controller = new AbortController();
        const result = await captureDvrStream({
            streamUrl: `${baseUrl}/fmp4.m3u8`,
            signal: controller.signal,
            reserveOutput: reserveInTemp,
            minPollIntervalMs: 10,
        });

        expect(initRequests).toBe(1);
        expect(result.status).toBe('completed');
        expect(result.filePath?.endsWith('.mp4')).toBe(true);
        await expect(readFile(result.filePath!)).resolves.toEqual(
            Buffer.concat([initBytes, segBytes])
        );
    });

    it('falls back once from 4xx .m3u8 to fallbackStreamUrl for Xtream auto format', async () => {
        const pkt = makeTsPacket(0x7a);
        const controller = new AbortController();
        const requestedUrls: string[] = [];

        handler = (req, res) => {
            requestedUrls.push(req.url ?? '');
            if (req.url === '/live/u/p/10.m3u8') {
                res.statusCode = 404;
                res.end('not found');
                return;
            }
            if (req.url === '/live/u/p/10.ts') {
                res.statusCode = 200;
                res.write(pkt);
                setTimeout(() => controller.abort(), 30);
                return;
            }
            res.statusCode = 500;
            res.end();
        };

        const result = await captureDvrStream({
            streamUrl: `${baseUrl}/live/u/p/10.m3u8`,
            fallbackStreamUrl: `${baseUrl}/live/u/p/10.ts`,
            signal: controller.signal,
            reserveOutput: reserveInTemp,
        });

        expect(requestedUrls).toEqual(['/live/u/p/10.m3u8', '/live/u/p/10.ts']);
        expect(result.status).toBe('completed');
        await expect(readFile(result.filePath!)).resolves.toEqual(pkt);
    });

    it('decompresses gzipped .m3u8 playlists and falls back to TS when an .m3u8 URL streams MPEG-TS', async () => {
        const pkt = makeTsPacket(0x5c);

        handler = (req, res) => {
            if (req.url === '/gzipped.m3u8') {
                const playlist = Buffer.from(
                    [
                        '#EXTM3U',
                        '#EXT-X-TARGETDURATION:1',
                        '#EXTINF:1.0,',
                        '/seg.ts',
                        '#EXT-X-ENDLIST',
                    ].join('\n'),
                    'utf8'
                );
                res.statusCode = 200;
                res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
                res.setHeader('Content-Encoding', 'gzip');
                res.end(gzipSync(playlist));
                return;
            }
            if (req.url === '/seg.ts' || req.url === '/proxy.m3u8') {
                res.statusCode = 200;
                res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
                res.end(pkt);
                return;
            }
            res.statusCode = 404;
            res.end();
        };

        const gzipRes = await captureDvrStream({
            streamUrl: `${baseUrl}/gzipped.m3u8`,
            signal: new AbortController().signal,
            reserveOutput: reserveInTemp,
            minPollIntervalMs: 10,
        });
        expect(gzipRes.status).toBe('completed');
        await expect(readFile(gzipRes.filePath!)).resolves.toEqual(pkt);

        const tsDisguisedController = new AbortController();
        const disguisedRes = await captureDvrStream({
            streamUrl: `${baseUrl}/proxy.m3u8`,
            signal: tsDisguisedController.signal,
            reserveOutput: reserveInTemp,
            reconnectDelaysMs: [10],
            maxReconnectAttempts: 0,
        });
        expect(disguisedRes.status).toBe('interrupted');
        await expect(readFile(disguisedRes.filePath!)).resolves.toEqual(pkt);
    });

    it('rejects unsupported protocols and credentialed HTTP URLs without reserving output files', async () => {
        const reserveSpy = jest.fn(reserveInTemp);
        const controller = new AbortController();

        for (const badUrl of [
            'ftp://stream.example.test/live',
            'file:///tmp/video.ts',
            'http://user:secret@127.0.0.1:9999/live.ts',
        ]) {
            const res = await captureDvrStream({
                streamUrl: badUrl,
                signal: controller.signal,
                reserveOutput: reserveSpy,
            });
            expect(res.status).toBe('failed');
            expect(res.errorCode).toBe(
                DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT
            );
            expect(res.filePath).toBeNull();
        }
        expect(reserveSpy).not.toHaveBeenCalled();
        expect(existsSync(tempDir)).toBe(true);
    });

    it('rejects DRM-protected playback and DRM DASH manifests with DVR_DRM_NOT_SUPPORTED', async () => {
        const reserveSpy = jest.fn(reserveInTemp);
        handler = (_req, res) => {
            res.setHeader('Content-Type', 'application/dash+xml');
            res.end(
                '<MPD><Period><AdaptationSet><ContentProtection schemeIdUri="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"/></AdaptationSet></Period></MPD>'
            );
        };

        const payloadDrm = await captureDvrStream({
            streamUrl: `${baseUrl}/live.mpd`,
            drm: { licenseType: 'com.widevine.alpha', supported: false },
            signal: new AbortController().signal,
            reserveOutput: reserveSpy,
        });
        expect(payloadDrm.status).toBe('failed');
        expect(payloadDrm.errorCode).toBe(DVR_ERROR_CODES.DRM_NOT_SUPPORTED);

        const mpdDrm = await captureDvrStream({
            streamUrl: `${baseUrl}/live.mpd`,
            signal: new AbortController().signal,
            reserveOutput: reserveSpy,
        });
        expect(mpdDrm.status).toBe('failed');
        expect(mpdDrm.errorCode).toBe(DVR_ERROR_CODES.DRM_NOT_SUPPORTED);
        expect(reserveSpy).not.toHaveBeenCalled();
    });

    it('dispatches unencrypted DASH .mpd and RTSP/RTMP streams through ffmpeg fallback and reports missing ffmpeg clearly', async () => {
        handler = (_req, res) => {
            res.setHeader('Content-Type', 'application/dash+xml');
            res.end('<MPD type="dynamic"></MPD>');
        };

        const missingRes = await captureDvrStream({
            streamUrl: `${baseUrl}/clear.mpd`,
            ffmpegPath: join(tempDir, 'nonexistent-ffmpeg.exe'),
            signal: new AbortController().signal,
            reserveOutput: reserveInTemp,
        });
        expect(missingRes.status).toBe('failed');
        expect(missingRes.errorCode).toBe(DVR_ERROR_CODES.FFMPEG_REQUIRED);

        const locatorSpy = jest
            .spyOn(dvrFfmpegLocator, 'resolveFfmpegExecutable')
            .mockResolvedValue('/mock/ffmpeg');
        const captureSpy = jest
            .spyOn(dvrFfmpegCapture, 'runFfmpegCapture')
            .mockResolvedValue({
                status: 'completed',
                filePath: join(tempDir, 'dash.ts'),
                bytesWritten: 188,
            });
        try {
            const dashOk = await captureDvrStream({
                streamUrl: `${baseUrl}/clear.mpd`,
                signal: new AbortController().signal,
                reserveOutput: reserveInTemp,
            });
            expect(dashOk.status).toBe('completed');
            expect(captureSpy).toHaveBeenCalledWith(
                expect.objectContaining({
                    executablePath: '/mock/ffmpeg',
                    streamUrl: `${baseUrl}/clear.mpd`,
                })
            );

            const rtspOk = await captureDvrStream({
                streamUrl: 'rtsp://stream.example.test/live',
                signal: new AbortController().signal,
                reserveOutput: reserveInTemp,
            });
            expect(rtspOk.status).toBe('completed');
            expect(captureSpy).toHaveBeenCalledWith(
                expect.objectContaining({
                    executablePath: '/mock/ffmpeg',
                    streamUrl: 'rtsp://stream.example.test/live',
                })
            );
        } finally {
            locatorSpy.mockRestore();
            captureSpy.mockRestore();
        }
    });
});

import { demoLiveResponse } from './demo-media';
import { MARKETING_LIVE_CHANNELS } from './marketing-live-fixtures';
import { MARKETING_LIVE_STREAM_ID_BASE as BASE } from './marketing-m3u';

it('advances one segment and its discontinuity at each 12-second boundary', () => {
    const playlist = (at: number) => {
        const response = demoLiveResponse('52000.m3u8', undefined, at);
        if (!('body' in response)) throw new Error('Expected HLS text');
        return response.body.split('\n');
    };
    const first = playlist(12_000);
    expect(playlist(23_999)).toEqual(first);
    const next = playlist(24_000);
    expect(next).toContain('#EXT-X-MEDIA-SEQUENCE:2');
    expect(next).toContain('#EXT-X-DISCONTINUITY-SEQUENCE:2');
    expect(next.filter((line) => line === '#EXT-X-DISCONTINUITY')).toHaveLength(
        3
    );
    const segments = (lines: string[]) =>
        lines.filter((s) => s.includes('.ts?segment='));
    expect(segments(next).slice(0, 3)).toEqual(segments(first).slice(1));
});

it('assigns every marketing channel a playable card and keeps diagnostic failures isolated', () => {
    const clips = MARKETING_LIVE_CHANNELS.map((_, i) => {
        const id = BASE + i;
        const response = demoLiveResponse(
            `${id}.ts`,
            undefined,
            0,
            'marketing'
        );
        if (!('file' in response))
            throw new Error(`Missing card for stream ${id}`);
        expect(
            demoLiveResponse(`${id}.m3u8`, undefined, 0, 'marketing')
        ).toMatchObject({
            body: expect.stringContaining(`${id}.ts?segment=0`),
        });
        return response.file;
    });
    expect(new Set(clips).size).toBe(8);
    expect(clips.every((name, i) => name !== clips[i - 1])).toBe(true);
    expect(demoLiveResponse('53012.m3u8', undefined, 0, 'marketing')).toEqual({
        status: 404,
    });
    expect(demoLiveResponse('52000.ts', undefined, 0, 'edge')).toEqual({
        status: 404,
    });
    expect(demoLiveResponse('../card-1.mpegts', undefined, 0)).toEqual({
        status: 404,
    });
});

it('resolves each diagnostic format without leaking the failure cases into regular responses', () => {
    const resolve = (file: string, quality?: string) =>
        demoLiveResponse(file, quality, 0);
    expect(resolve('53008.mpd')).toMatchObject({
        type: 'application/dash+xml',
    });
    expect(resolve('53009.mkv')).toEqual({
        type: 'video/x-matroska',
        file: 'tracks.mkv',
    });
    expect(resolve('53010.m3u8')).toMatchObject({
        body: expect.stringContaining('quality=low'),
    });
    expect(resolve('53010.m3u8', 'low')).toMatchObject({
        body: expect.stringContaining('segment=0&quality=low'),
    });
    expect(resolve('53010.ts', 'low')).toMatchObject({ file: 'small.mpegts' });
    expect(resolve('53010.ts', 'high')).toMatchObject({
        file: 'card-2.mpegts',
    });
    expect(resolve('53012.m3u8')).toEqual({ status: 403 });
    expect(resolve('53012.ts')).toMatchObject({ file: 'card-4.mpegts' });
    expect(resolve('53013.ts')).toEqual({ status: 403 });
    expect(resolve('53014.ts')).toEqual({ type: 'video/mp2t', stallMs: 30000 });
    expect(resolve('53014.m3u8')).toEqual({
        type: 'application/vnd.apple.mpegurl',
        stallMs: 30000,
    });
    expect(resolve('53015.ts')).toMatchObject({
        type: 'video/mp4',
        body: expect.stringMatching(/^Invalid/),
    });
    expect(resolve('99999.ts')).toEqual({ status: 404 });
});

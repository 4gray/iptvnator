import { WebVideoControlsAdapter } from '../player-controls/web-video-controls.adapter';
import { VjsPlayerControlsBridge } from '../vjs-player/vjs-player-controls.bridge';
import type { VideoJsPlayer } from '../vjs-player/vjs-player.types';
import { WebVideoSourceControlsBridge } from './web-video-source-controls.bridge';
import {
    MatroskaSubtitles,
    prepareSubtitleTrack,
    type SubtitleHost,
} from './matroska-subtitles';
import {
    bindMatroskaSubtitles,
    openMatroskaSubtitles,
} from './matroska-subtitle-reader';

const url = 'https://media.example.test/movie.mkv?fixture=1';

function bytes(value: number) {
    const result = [];
    do {
        result.unshift(value % 256);
        value = Math.floor(value / 256);
    } while (value);
    return result;
}

function element(id: number, ...parts: number[][]) {
    const data = parts.flat();
    return [...bytes(id), 0x80 + data.length, ...data];
}

const encode = (value: string) => Array.from(new TextEncoder().encode(value));

/** Keep the index and clusters outside the initial 64 KiB range. */
function movie(codec = 'S_TEXT/UTF8', indexed = true, overlap = false) {
    const data = new Uint8Array(100_000);
    const head = [...element(0x1a45dfa3), ...bytes(0x18538067), 0xff];
    data.set(head);
    const put = (position: number, content: number[]) =>
        data.set(content, head.length + position);
    const seek = (id: number, offset: number) =>
        element(
            0x4dbb,
            element(0x53ab, bytes(id)),
            element(0x53ac, bytes(offset))
        );
    put(
        0,
        element(
            0x114d9b74,
            seek(0x1549a966, 128),
            seek(0x1654ae6b, 256),
            seek(0x1c53bb6b, 95000)
        )
    );
    put(128, element(0x1549a966, element(0x2ad7b1, bytes(2_000_000))));
    put(
        256,
        element(
            0x1654ae6b,
            element(
                0xae,
                element(0x83, [0x11]),
                element(0xd7, [3]),
                element(0x86, encode(codec)),
                element(0x22b59c, encode('eng')),
                element(0x536e, encode('Example text'))
            )
        )
    );
    const cluster = (
        timestamp: number,
        offset: number,
        text: string,
        duration = 1000
    ) => {
        const time = element(0xe7, bytes(timestamp));
        put(
            offset,
            element(
                0x1f43b675,
                time,
                element(
                    0xa0,
                    element(0xa1, [0x83, 0, 0, 0], encode(text)),
                    element(0x9b, bytes(duration))
                )
            )
        );
        return element(
            0xbb,
            element(0xb3, bytes(timestamp)),
            element(
                0xb7,
                element(0xf7, [3]),
                element(0xf1, bytes(offset)),
                indexed ? element(0xf0, bytes(time.length)) : [],
                overlap ? element(0xb2, bytes(duration)) : []
            )
        );
    };
    put(
        95000,
        element(
            0x1c53bb6b,
            ...(overlap
                ? [
                      cluster(5000, 70000, 'Long', 30000),
                      cluster(7500, 80000, 'Short'),
                      cluster(7500, 89000, 'Simultaneous'),
                  ]
                : [
                      cluster(1000, 70000, 'First'),
                      cluster(16000, 83000, 'Пример & <tag>'),
                  ])
        )
    );
    return data;
}

function serve(data = movie()) {
    const ranges: number[] = [];
    const request = vi.fn(async (source: string, options: RequestInit) => {
        expect(source).toBe(url);
        const range = new Headers(options.headers).get('Range') ?? '';
        const [start, end] = range.slice(6).split('-').map(Number);
        ranges.push(start);
        return new Response(data.slice(start, end + 1), {
            status: 206,
            headers: {
                'Content-Range':
                    'bytes ' + start + '-' + end + '/' + data.length,
            },
        });
    });
    vi.stubGlobal('fetch', request);
    return { ranges, request };
}

function setup() {
    const video = document.createElement('video');
    Object.defineProperties(video, {
        currentSrc: { value: url, configurable: true },
        duration: { value: 60, configurable: true },
    });
    const track = {
        mode: 'disabled' as TextTrackMode,
        addCue: vi.fn(),
        removeCue: vi.fn(),
    };
    const remove = vi.fn();
    const host: SubtitleHost = {
        video,
        isLive: () => false,
        hasSubtitles: () => false,
        showCaptions: () => false,
        refresh: vi.fn(),
        addTrack: vi.fn(() => ({ track, remove })),
    };
    return { host, video, track, remove, source: new AbortController() };
}

describe('Matroska subtitle discovery', () => {
    beforeEach(() => {
        vi.stubGlobal(
            'VTTCue',
            class {
                constructor(
                    public startTime: number,
                    public endTime: number,
                    public text: string
                ) {}
            }
        );
    });
    afterEach(() => vi.unstubAllGlobals());

    it('exposes and removes HTML5 subtitle elements through the shared controls', async () => {
        const { request } = serve();
        const { video, track } = setup();
        const adapter = new WebVideoControlsAdapter();
        const bridge = new WebVideoSourceControlsBridge({
            video,
            adapter,
            discoverMatroskaSubtitles: true,
            isLive: () => false,
            showCaptions: () => false,
        });
        // jsdom does not populate HTMLTrackElement.track or video.textTracks.
        Object.defineProperty(video, 'textTracks', {
            get: () =>
                Array.from(video.querySelectorAll('track'), (el) => el.track),
        });
        const append = video.append.bind(video);
        video.append = (element: HTMLTrackElement) => {
            Object.assign(track, {
                kind: element.kind,
                label: element.label,
                language: element.srclang,
            });
            Object.defineProperty(element, 'track', { value: track });
            append(element);
        };
        try {
            bridge.attach();
            bridge.setSource({ kind: 'native' });
            expect(request).not.toHaveBeenCalled();
            adapter.commands.discoverSubtitleTracks?.();
            await vi.waitFor(() =>
                expect(adapter.state().subtitleTracks).toHaveLength(1)
            );
            const [entry] = adapter.state().subtitleTracks;
            expect(entry.label).toBe('Example text');
            expect(entry.selected).toBe(false);
            adapter.commands.setSubtitleTrack(entry.id);
            video.querySelector('track')?.dispatchEvent(new Event('load'));
            await vi.waitFor(() => expect(track.addCue).toHaveBeenCalledOnce());
            bridge.clearSource();
            expect(video.querySelector('track')).toBeNull();
            expect(adapter.state().subtitleTracks).toHaveLength(0);
        } finally {
            bridge.destroy();
        }
    });

    it('keeps Video.js emulated tracks in its own list and clears them on source replacement', async () => {
        serve();
        const { video, track } = setup();
        const tracks: (typeof track)[] = [];
        const player = {
            audioTracks: () => [],
            textTracks: () => tracks,
            duration: () => 60,
            getChild: () => null,
            tech: () => null,
            addRemoteTextTrack: vi.fn((options: object) => {
                tracks.push(Object.assign(track, options));
                return { track };
            }),
            removeRemoteTextTrack: vi.fn(() => tracks.pop()),
        };
        const adapter = new WebVideoControlsAdapter();
        const bridge = new VjsPlayerControlsBridge({
            player: player as unknown as VideoJsPlayer,
            adapter,
            isLive: () => false,
            showCaptions: () => true,
        });
        try {
            bridge.attach(video);
            bridge.setSource();
            adapter.commands.discoverSubtitleTracks?.();
            await vi.waitFor(() => expect(track.addCue).toHaveBeenCalledOnce());
            expect(player.addRemoteTextTrack).toHaveBeenCalledWith(
                { kind: 'subtitles', label: 'Example text', language: 'eng' },
                true
            );
            expect(adapter.state().subtitlesEnabled).toBe(true);
            adapter.commands.setSubtitleTrack(-1);
            expect(track.mode).toBe('disabled');
            bridge.setSource();
            expect(player.removeRemoteTextTrack).toHaveBeenCalledOnce();
            expect(adapter.state().subtitleTracks).toHaveLength(0);
        } finally {
            bridge.destroy();
        }
    });

    it('does not probe live, non-HTTP, non-MKV, unready or already captioned sources', async () => {
        const { request } = serve();
        const { host, video } = setup();
        const session = new MatroskaSubtitles();
        session.discover({ ...host, isLive: () => true });
        session.discover({ ...host, hasSubtitles: () => true });
        for (const value of [
            'blob:https://example.test/clip.mkv',
            'https://example.test/media.mp4',
            'https://example.test/channel.m3u8',
        ]) {
            Object.defineProperty(video, 'currentSrc', { value });
            session.discover(host);
        }
        Object.defineProperty(video, 'currentSrc', { value: url });
        Object.defineProperty(video, 'duration', { value: Infinity });
        session.discover(host);
        expect(request).not.toHaveBeenCalled();
        Object.defineProperty(video, 'duration', { value: 60 });
        session.discover(host);
        session.discover(host);
        await vi.waitFor(() => expect(host.addTrack).toHaveBeenCalledTimes(1));
        expect(
            request.mock.calls.filter(
                ([, opts]) =>
                    new Headers(opts.headers).get('Range') === 'bytes=0-65535'
            )
        ).toHaveLength(1);
        session.clear();
    });

    it('fetches only selected cues around a seek, with scaled times and plain UTF-8 text', async () => {
        const { ranges } = serve();
        const { host, video, track, remove, source } = setup();
        const refresh = await bindMatroskaSubtitles(host, url, source.signal);
        expect(host.addTrack).toHaveBeenCalledWith(
            expect.objectContaining({ label: 'Example text', language: 'eng' })
        );
        expect(track.mode).toBe('disabled');
        expect(ranges).toEqual([0, 95010, 95010]);
        video.currentTime = 32.5;
        track.mode = 'showing';
        refresh?.();
        await vi.waitFor(() =>
            expect(track.addCue).toHaveBeenCalledWith(
                expect.objectContaining({
                    startTime: 32,
                    endTime: 34,
                    text: 'Пример &amp; &lt;tag&gt;',
                })
            )
        );
        expect(ranges).not.toContain(70010);
        video.currentTime = 2;
        video.dispatchEvent(new Event('seeked'));
        await vi.waitFor(() =>
            expect(track.addCue).toHaveBeenCalledWith(
                expect.objectContaining({
                    startTime: 2,
                    endTime: 4,
                    text: 'First',
                })
            )
        );
        video.dispatchEvent(new Event('timeupdate'));
        expect(ranges).toHaveLength(7);
        track.mode = 'disabled';
        refresh?.();
        expect(track.removeCue).toHaveBeenCalledTimes(2);
        source.abort();
        expect(remove).toHaveBeenCalledOnce();
    });

    it('restores overlapping and simultaneous lines on a paused seek and track reselection', async () => {
        const { ranges } = serve(movie('S_TEXT/UTF8', true, true));
        const { host, video, track, source } = setup();
        const refresh = await bindMatroskaSubtitles(host, url, source.signal);
        track.mode = 'showing';
        video.currentTime = 16;
        video.dispatchEvent(new Event('seeked'));
        await vi.waitFor(() => expect(track.addCue).toHaveBeenCalledTimes(3));
        expect(track.addCue.mock.calls.map(([cue]) => cue.text).sort()).toEqual(
            ['Long', 'Short', 'Simultaneous']
        );
        track.mode = 'disabled';
        refresh?.();
        expect(track.removeCue).toHaveBeenCalledTimes(3);
        ranges.length = 0;
        video.currentTime = 62;
        track.mode = 'showing';
        refresh?.();
        await vi.waitFor(() => expect(track.addCue).toHaveBeenCalledTimes(4));
        expect(track.addCue).toHaveBeenLastCalledWith(
            expect.objectContaining({
                text: 'Long',
                startTime: 10,
                endTime: 70,
            })
        );
        expect(ranges).toHaveLength(2);
        source.abort();
    });

    it('waits for the initial native track load before adding programmatic cues', async () => {
        const { ranges } = serve();
        const { host, video, track, source } = setup();
        const element = document.createElement('track');
        Object.defineProperty(element, 'track', { value: track });
        video.append(element);
        host.showCaptions = () => true;
        host.addTrack = () =>
            prepareSubtitleTrack(element, () => element.remove());
        await bindMatroskaSubtitles(host, url, source.signal);
        await vi.waitFor(() => expect(ranges).toHaveLength(5));
        expect(track.addCue).not.toHaveBeenCalled();
        element.dispatchEvent(new Event('load'));
        await vi.waitFor(() => expect(track.addCue).toHaveBeenCalledOnce());
        source.abort();
        expect(video.querySelector('track')).toBeNull();
    });

    it('skips a malformed block without retrying it or losing the rest of the track', async () => {
        const data = movie();
        data[70010] = 0;
        const { ranges } = serve(data);
        const { host, track, video, source } = setup();
        host.showCaptions = () => true;
        const refresh = await bindMatroskaSubtitles(host, url, source.signal);
        await vi.waitFor(() => expect(ranges).toContain(70010));
        await new Promise((resolve) => setTimeout(resolve, 0));
        refresh?.();
        video.currentTime = 32;
        video.dispatchEvent(new Event('timeupdate'));
        await vi.waitFor(() => expect(track.addCue).toHaveBeenCalledOnce());
        expect(ranges.filter((offset) => offset === 70010)).toHaveLength(1);
        source.abort();
    });

    it('loads the new cue after a paused seek even while an earlier range is pending', async () => {
        const { request } = serve();
        const { host, video, track, source } = setup();
        const refresh = await bindMatroskaSubtitles(host, url, source.signal);
        request.mockImplementationOnce(
            (_, options) =>
                new Promise((_, reject) => {
                    options.signal?.addEventListener('abort', () =>
                        reject(new Error('aborted'))
                    );
                })
        );
        track.mode = 'showing';
        refresh?.();
        const old = request.mock.calls[request.mock.calls.length - 1][1].signal;
        video.currentTime = 32;
        video.dispatchEvent(new Event('seeking'));
        video.dispatchEvent(new Event('seeked'));
        expect(old?.aborted).toBe(true);
        await vi.waitFor(() =>
            expect(track.addCue).toHaveBeenCalledWith(
                expect.objectContaining({ startTime: 32 })
            )
        );
        source.abort();
    });

    it('aborts an in-flight default cue when the viewer selects Off', async () => {
        const { request } = serve();
        const { host, track, source } = setup();
        host.showCaptions = () => true;
        const refresh = await bindMatroskaSubtitles(host, url, source.signal);
        expect(track.mode).toBe('showing');
        const last = request.mock.calls[request.mock.calls.length - 1][1];
        expect(new Headers(last.headers).get('Range')).toBe(
            'bytes=70010-70021'
        );
        track.mode = 'disabled';
        refresh?.();
        expect(last.signal?.aborted).toBe(true);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(track.addCue).not.toHaveBeenCalled();
        source.abort();
    });

    it('drops stale discovery when the movie changes or another track arrives', async () => {
        serve();
        const { host, video, source } = setup();
        const pending = bindMatroskaSubtitles(host, url, source.signal);
        Object.defineProperty(video, 'currentSrc', {
            value: 'https://example.test/next.mkv',
        });
        await pending;
        Object.defineProperty(video, 'currentSrc', { value: url });
        host.hasSubtitles = () => true;
        await bindMatroskaSubtitles(host, url, source.signal);
        expect(host.addTrack).not.toHaveBeenCalled();
    });

    it('cancels a full-file response before reading any movie bytes', async () => {
        const reader = { read: vi.fn(), cancel: vi.fn(async () => undefined) };
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => ({
                status: 200,
                headers: new Headers(),
                body: { getReader: () => reader },
            }))
        );
        await expect(
            openMatroskaSubtitles(url, new AbortController().signal)
        ).rejects.toThrow('range response');
        expect(reader.read).not.toHaveBeenCalled();
        expect(reader.cancel).toHaveBeenCalledOnce();
    });

    it('ignores bitmap tracks and missing cue positions', async () => {
        for (const data of [movie('S_HDMV/PGS'), movie('S_TEXT/UTF8', false)]) {
            serve(data);
            const { tracks } = await openMatroskaSubtitles(
                url,
                new AbortController().signal
            );
            expect(tracks).toEqual([]);
        }
    });

    it('rejects invalid EBML and truncated index data', async () => {
        for (const data of [new Uint8Array([0]), movie().slice(0, 95025)]) {
            serve(data);
            await expect(
                openMatroskaSubtitles(url, new AbortController().signal)
            ).rejects.toThrow('Matroska');
        }
    });
});

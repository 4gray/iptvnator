import { fmp4Box, fmp4InitSegment } from '@iptvnator/shared/testing';
import {
    MediaSourceTap,
    type MediaSourceTapChunk,
    findInitSegmentEnd,
} from './media-source-tap';

/** Stand-ins for the browser classes the tap wraps. */
function fakeGlobals() {
    const appended: Uint8Array[] = [];
    class FakeSourceBuffer {
        timestampOffset = 0;
        type = '';
        appendBuffer(data: ArrayBufferView | ArrayBuffer): void {
            appended.push(
                ArrayBuffer.isView(data)
                    ? new Uint8Array(
                          data.buffer,
                          data.byteOffset,
                          data.byteLength
                      )
                    : new Uint8Array(data)
            );
        }
        changeType(type: string): void {
            this.type = type;
        }
    }
    class FakeMediaSource {
        addSourceBuffer(type: string): FakeSourceBuffer {
            const buffer = new FakeSourceBuffer();
            buffer.type = type;
            return buffer;
        }
    }
    let urls = 0;
    const fakeUrl = {
        createObjectURL: (source: object) => `blob:app/${source && ++urls}`,
    };
    return {
        appended,
        FakeMediaSource,
        FakeSourceBuffer,
        globals: {
            MediaSource: FakeMediaSource,
            SourceBuffer: FakeSourceBuffer,
            URL: fakeUrl,
        } as unknown as ConstructorParameters<typeof MediaSourceTap>[0],
        fakeUrl,
    };
}

const AUDIO = 'audio/mp4;codecs="mp4a.40.2"';
const VIDEO = 'video/mp4;codecs="avc1.64001f"';
const media = (size: number, fill = 1) =>
    new Uint8Array([
        ...fmp4Box('moof', new Array<number>(8).fill(0)),
        ...fmp4Box('mdat', new Array<number>(size).fill(fill)),
    ]);
const videoFor = (source: unknown, url = '') =>
    ({ srcObject: source, currentSrc: url, src: url }) as HTMLMediaElement;

describe('MediaSourceTap', () => {
    it('hands every append of the watched Media Source to the listener', () => {
        const { globals, FakeMediaSource, appended } = fakeGlobals();
        const tap = new MediaSourceTap(globals);
        tap.install();
        const source = new FakeMediaSource();
        const buffer = source.addSourceBuffer(AUDIO);
        const chunks: MediaSourceTapChunk[] = [];
        const stop = tap.subscribe(videoFor(source), (chunk) =>
            chunks.push(chunk)
        );
        buffer.timestampOffset = -1.4;
        const bytes = media(16);
        buffer.appendBuffer(bytes);
        buffer.appendBuffer(bytes.buffer);

        expect(appended).toHaveLength(2);
        expect(chunks).toHaveLength(2);
        expect(chunks[0]).toMatchObject({
            mimeType: AUDIO,
            timestampOffset: -1.4,
        });
        expect([...chunks[0].bytes]).toEqual([...bytes]);
        expect(chunks[0].bytes).not.toBe(bytes);

        stop?.();
        buffer.appendBuffer(bytes);
        expect(chunks).toHaveLength(2);
    });

    it('finds the Media Source of a video by its object URL, also once revoked', () => {
        const { globals, FakeMediaSource, fakeUrl } = fakeGlobals();
        const tap = new MediaSourceTap(globals);
        tap.install();
        const source = new FakeMediaSource();
        const url = fakeUrl.createObjectURL(source);
        source.addSourceBuffer(AUDIO);
        expect(
            tap.subscribe(videoFor(null, url), () => undefined)
        ).not.toBeNull();
        expect(
            tap.subscribe(
                videoFor(null, 'https://media.example.test/a.mp4'),
                () => undefined
            )
        ).toBeNull();
        expect(
            tap.subscribe(videoFor(new FakeMediaSource()), () => undefined)
        ).toBeNull();
    });

    it('replays what was appended before the listener came, in order', () => {
        const { globals, FakeMediaSource } = fakeGlobals();
        const tap = new MediaSourceTap(globals);
        tap.install();
        const source = new FakeMediaSource();
        const buffer = source.addSourceBuffer(AUDIO);
        const init = fmp4InitSegment();
        buffer.appendBuffer(init);
        buffer.appendBuffer(media(8, 1));
        buffer.timestampOffset = 10;
        buffer.appendBuffer(media(8, 2));

        const chunks: MediaSourceTapChunk[] = [];
        tap.subscribe(videoFor(source), (chunk) => chunks.push(chunk));
        expect(chunks).toHaveLength(3);
        expect(findInitSegmentEnd(chunks[0].bytes)).toBe(init.length);
        expect(chunks.map((chunk) => chunk.timestampOffset)).toEqual([
            0, 0, 10,
        ]);
        expect(chunks[2].bytes[chunks[2].bytes.length - 1]).toBe(2);
    });

    it('keeps a bounded replay window and puts the init segment in front', () => {
        const { globals, FakeMediaSource } = fakeGlobals();
        const tap = new MediaSourceTap(globals);
        tap.install();
        const source = new FakeMediaSource();
        const buffer = source.addSourceBuffer(AUDIO);
        buffer.appendBuffer(fmp4InitSegment());
        const megabyte = 1024 * 1024;
        for (let index = 0; index < 9; index += 1) {
            buffer.appendBuffer(media(megabyte, index));
        }
        const chunks: MediaSourceTapChunk[] = [];
        tap.subscribe(videoFor(source), (chunk) => chunks.push(chunk));
        const replayed = chunks.slice(1);
        expect(findInitSegmentEnd(chunks[0].bytes)).toBeGreaterThan(0);
        expect(replayed.length).toBeLessThan(9);
        expect(
            replayed.reduce((sum, chunk) => sum + chunk.bytes.length, 0)
        ).toBeLessThanOrEqual(6 * megabyte);
        const last = replayed[replayed.length - 1].bytes;
        expect(last[last.length - 1]).toBe(8);
    });

    it('does not keep a buffer that declares only a picture', () => {
        const { globals, FakeMediaSource } = fakeGlobals();
        const tap = new MediaSourceTap(globals);
        tap.install();
        const source = new FakeMediaSource();
        const picture = source.addSourceBuffer(VIDEO);
        picture.appendBuffer(media(64));
        const chunks: MediaSourceTapChunk[] = [];
        tap.subscribe(videoFor(source), (chunk) => chunks.push(chunk));
        expect(chunks).toEqual([]);
        // It is still passed on live: the type may understate the content.
        picture.appendBuffer(media(64));
        expect(chunks).toHaveLength(1);
        // A changed type is what later appends are judged by.
        picture.changeType('video/mp4;codecs="avc1.64001f,mp4a.40.2"');
        picture.appendBuffer(media(64));
        expect(chunks[1].mimeType).toContain('mp4a');
    });

    it('never lets a failing listener break playback', () => {
        const { globals, FakeMediaSource, appended } = fakeGlobals();
        const tap = new MediaSourceTap(globals);
        tap.install();
        const source = new FakeMediaSource();
        const buffer = source.addSourceBuffer(AUDIO);
        tap.subscribe(videoFor(source), () => {
            throw new Error('listener failed');
        });
        expect(() => buffer.appendBuffer(media(8))).not.toThrow();
        expect(appended).toHaveLength(1);
    });

    it('puts the browser methods back on uninstall', () => {
        const { globals, FakeMediaSource, FakeSourceBuffer, fakeUrl } =
            fakeGlobals();
        const original = {
            add: FakeMediaSource.prototype.addSourceBuffer,
            append: FakeSourceBuffer.prototype.appendBuffer,
            change: FakeSourceBuffer.prototype.changeType,
            url: fakeUrl.createObjectURL,
        };
        const tap = new MediaSourceTap(globals);
        expect(tap.installed).toBe(false);
        tap.install();
        tap.install();
        expect(tap.installed).toBe(true);
        expect(FakeSourceBuffer.prototype.appendBuffer).not.toBe(
            original.append
        );
        tap.uninstall();
        expect(tap.installed).toBe(false);
        expect(FakeMediaSource.prototype.addSourceBuffer).toBe(original.add);
        expect(FakeSourceBuffer.prototype.appendBuffer).toBe(original.append);
        expect(FakeSourceBuffer.prototype.changeType).toBe(original.change);
        expect(fakeUrl.createObjectURL).toBe(original.url);
    });
});

describe('findInitSegmentEnd', () => {
    it('measures an init segment and ignores media', () => {
        const init = fmp4InitSegment();
        expect(findInitSegmentEnd(init)).toBe(init.length);
        expect(findInitSegmentEnd(new Uint8Array([...init, ...media(4)]))).toBe(
            init.length
        );
        expect(findInitSegmentEnd(media(4))).toBe(0);
        expect(findInitSegmentEnd(init.subarray(0, init.length - 3))).toBe(0);
    });
});

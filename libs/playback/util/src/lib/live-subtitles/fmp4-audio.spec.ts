import { Fmp4AudioDemuxer } from './fmp4-audio-demuxer';
import {
    fmp4AudioDecoderConfig,
    parseFmp4AudioTrack,
} from './fmp4-audio-track';
import {
    FMP4_AAC_LC_CONFIG,
    FMP4_AUDIO_TRACK_ID,
    FMP4_VIDEO_TRACK_ID,
    type Fmp4FixtureFrame,
    fmp4AudioEntry,
    fmp4Box,
    fmp4Esds,
    fmp4Fragment,
    fmp4InitSegment,
    fmp4VideoTrak,
} from '@iptvnator/shared/testing';
import { readBoxHeader, readChildBoxes } from './fmp4-boxes';

const zeros = (count: number) => new Array<number>(count).fill(0);

const moovOf = (bytes: Uint8Array) => {
    const moov = readChildBoxes(bytes, 0, bytes.length).find(
        (child) => child.type === 'moov'
    );
    if (!moov) throw new Error('no moov');
    return moov;
};

describe('fMP4 box reading', () => {
    it('tells an incomplete header from bytes that are no box', () => {
        const bytes = new Uint8Array(fmp4Box('free', zeros(4)));
        expect(readBoxHeader(bytes, 0, 4)).toBeNull();
        expect(readBoxHeader(bytes, 0, bytes.length)).toMatchObject({
            type: 'free',
            payload: 8,
            end: 12,
        });
        expect(
            readBoxHeader(new Uint8Array([0, 0, 0, 4, 1, 2, 3, 4]), 0, 8)
        ).toBe('invalid');
    });

    it('reports a box that ends beyond the bytes at hand', () => {
        const bytes = new Uint8Array(fmp4Box('mdat', zeros(100)).slice(0, 20));
        expect(readBoxHeader(bytes, 0, bytes.length)).toMatchObject({
            type: 'mdat',
            end: 108,
        });
    });
});

describe('parseFmp4AudioTrack', () => {
    it('finds the audio track behind a video track', () => {
        const init = fmp4InitSegment(undefined, { duration: 1024, size: 0 });
        const track = parseFmp4AudioTrack(init, moovOf(init));
        expect(track).toMatchObject({
            trackId: FMP4_AUDIO_TRACK_ID,
            timescale: 44100,
            format: 'mp4a',
            sampleRate: 44100,
            channels: 2,
            objectType: 0x40,
            defaultSampleDuration: 1024,
        });
        expect([...(track?.description ?? [])]).toEqual(FMP4_AAC_LC_CONFIG);
    });

    it('returns null for an init segment with only a picture', () => {
        const init = new Uint8Array(fmp4Box('moov', fmp4VideoTrak()));
        expect(parseFmp4AudioTrack(init, moovOf(init))).toBeNull();
    });
});

describe('fmp4AudioDecoderConfig', () => {
    const trackWith = (audio: number[]) => {
        const init = fmp4InitSegment(audio);
        const track = parseFmp4AudioTrack(init, moovOf(init));
        if (!track) throw new Error('no track');
        return track;
    };

    it('names AAC by the object type of its config', () => {
        const config = fmp4AudioDecoderConfig(
            trackWith(
                fmp4AudioEntry('mp4a', fmp4Esds(0x40, FMP4_AAC_LC_CONFIG))
            )
        );
        expect(config?.codec).toBe('mp4a.40.2');
        expect([...(config?.description ?? [])]).toEqual(FMP4_AAC_LC_CONFIG);
    });

    it('rewrites an HE-AAC label whose extension rate equals the core rate', () => {
        const config = fmp4AudioDecoderConfig(
            trackWith(
                fmp4AudioEntry('mp4a', fmp4Esds(0x40, [0x2a, 0x12, 0x08, 0x00]))
            )
        );
        expect(config?.codec).toBe('mp4a.40.2');
        expect([...(config?.description ?? [])]).toEqual(FMP4_AAC_LC_CONFIG);
    });

    it('keeps real HE-AAC as it is', () => {
        const heAac = [0x2b, 0x92, 0x08, 0x00];
        const config = fmp4AudioDecoderConfig(
            trackWith(fmp4AudioEntry('mp4a', fmp4Esds(0x40, heAac)))
        );
        expect(config?.codec).toBe('mp4a.40.5');
        expect([...(config?.description ?? [])]).toEqual(heAac);
    });

    it('maps MP3 and declines formats it does not decode', () => {
        expect(
            fmp4AudioDecoderConfig(trackWith(fmp4AudioEntry('.mp3')))
        ).toEqual({
            codec: 'mp3',
        });
        expect(
            fmp4AudioDecoderConfig(
                trackWith(fmp4AudioEntry('mp4a', fmp4Esds(0x6b, [])))
            )
        ).toEqual({ codec: 'mp3' });
        expect(
            fmp4AudioDecoderConfig(trackWith(fmp4AudioEntry('ac-3')))
        ).toBeNull();
    });
});

describe('Fmp4AudioDemuxer', () => {
    const frames: Fmp4FixtureFrame[] = [
        { bytes: [1, 2, 3], duration: 1024 },
        { bytes: [4, 5], duration: 1024 },
        { bytes: [6, 7, 8, 9], duration: 1024 },
    ];

    it('reads the audio frames of a fragment with their times', () => {
        const demuxer = new Fmp4AudioDemuxer();
        expect(demuxer.push(fmp4InitSegment()).track?.trackId).toBe(
            FMP4_AUDIO_TRACK_ID
        );
        const { samples, track } = demuxer.push(
            fmp4Fragment(FMP4_AUDIO_TRACK_ID, 44100, frames)
        );
        expect(track).toBeUndefined();
        expect(samples.map((sample) => [...sample.data])).toEqual(
            frames.map((frame) => frame.bytes)
        );
        expect(samples[0].time).toBeCloseTo(1, 6);
        expect(samples[1].time).toBeCloseTo(1 + 1024 / 44100, 6);
        expect(samples[2].duration).toBeCloseTo(1024 / 44100, 6);
    });

    it('gives the same frames whatever the chunk sizes are', () => {
        const stream = new Uint8Array([
            ...fmp4InitSegment(),
            ...fmp4Fragment(FMP4_AUDIO_TRACK_ID, 0, frames),
            ...fmp4Fragment(FMP4_AUDIO_TRACK_ID, 3072, frames, {
                wideTime: true,
            }),
        ]);
        for (const size of [1, 7, 64, 333]) {
            const demuxer = new Fmp4AudioDemuxer();
            const times: number[] = [];
            for (let offset = 0; offset < stream.length; offset += size) {
                const chunk = stream.subarray(offset, offset + size);
                times.push(
                    ...demuxer.push(chunk).samples.map((sample) => sample.time)
                );
            }
            expect(times).toHaveLength(6);
            expect(times[3]).toBeCloseTo(3072 / 44100, 6);
        }
    });

    it('takes sample durations from the track defaults', () => {
        const demuxer = new Fmp4AudioDemuxer();
        demuxer.push(fmp4InitSegment(undefined, { duration: 1024, size: 0 }));
        const { samples } = demuxer.push(
            fmp4Fragment(FMP4_AUDIO_TRACK_ID, 0, [
                { bytes: [1] },
                { bytes: [2] },
            ])
        );
        expect(samples[1].time).toBeCloseTo(1024 / 44100, 6);
    });

    it('ignores the picture track of a buffer that carries both', () => {
        const demuxer = new Fmp4AudioDemuxer();
        demuxer.push(fmp4InitSegment());
        expect(
            demuxer.push(
                fmp4Fragment(FMP4_VIDEO_TRACK_ID, 0, [{ bytes: [9, 9, 9] }])
            ).samples
        ).toEqual([]);
    });

    it('hands out the audio before the rest of a large mdat has arrived', () => {
        const demuxer = new Fmp4AudioDemuxer();
        demuxer.push(fmp4InitSegment());
        const first = fmp4Fragment(FMP4_AUDIO_TRACK_ID, 0, frames, {
            trailing: zeros(5000),
        });
        const cut = first.length - 4000;
        expect(demuxer.push(first.subarray(0, cut)).samples).toHaveLength(3);
        expect(demuxer.push(first.subarray(cut)).samples).toEqual([]);
        expect(
            demuxer.push(fmp4Fragment(FMP4_AUDIO_TRACK_ID, 3072, frames))
                .samples
        ).toHaveLength(3);
    });

    it('reads nothing before it has seen an init segment', () => {
        const demuxer = new Fmp4AudioDemuxer();
        expect(
            demuxer.push(fmp4Fragment(FMP4_AUDIO_TRACK_ID, 0, frames)).samples
        ).toEqual([]);
        expect(demuxer.track).toBeNull();
    });
});

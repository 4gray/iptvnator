import { fmp4AudioEntry, fmp4InitSegment } from '@iptvnator/shared/testing';
import {
    type LiveSubtitleAudioFrame,
    type LiveSubtitleAudioIssue,
    LiveSubtitleAudioPipeline,
} from './live-subtitle-audio-pipeline';
import {
    AUDIO_BUFFER_ID,
    audioChunk,
    fakeAudioCodecs,
    initChunk,
} from './live-subtitles.spec-helpers';

function setup(options: { rejectConfig?: boolean } = {}) {
    const frames: LiveSubtitleAudioFrame[] = [];
    const issues: LiveSubtitleAudioIssue[] = [];
    const fake = fakeAudioCodecs(options);
    const pipeline = new LiveSubtitleAudioPipeline({
        codecs: fake.codecs,
        onAudio: (frame) => frames.push(frame),
        onIssue: (issue) => issues.push(issue),
    });
    const samples = () =>
        frames.reduce((sum, frame) => sum + frame.pcm.length, 0);
    return { pipeline, frames, issues, samples, decoders: fake.decoders };
}

describe('LiveSubtitleAudioPipeline', () => {
    it('turns appended audio into 16 kHz mono PCM on the media timeline', () => {
        const { pipeline, frames, samples, decoders } = setup();
        expect(pipeline.audioEndTime).toBeNull();
        pipeline.push(initChunk());
        pipeline.push(audioChunk(20, 2, -1.5));
        pipeline.flush();

        expect(decoders[0].configured).toMatchObject({ codec: 'mp4a.40.2' });
        expect(frames[0].mediaTime).toBeCloseTo(18.5, 3);
        expect(Math.abs(samples() - 32000)).toBeLessThan(400);
        expect(pipeline.audioEndTime).toBeCloseTo(20.5, 1);
        // Stereo 0.25 on both channels stays 0.25 once mixed down.
        expect(frames[0].pcm[2000]).toBeCloseTo(0.25 * 32767, -2);
    });

    it('sends audio on in pieces of at least a quarter of a second', () => {
        const { pipeline, frames } = setup();
        pipeline.push(initChunk());
        pipeline.push(audioChunk(0, 1.2));
        expect(frames.length).toBeGreaterThanOrEqual(3);
        for (const frame of frames) {
            expect(frame.pcm.length).toBeGreaterThanOrEqual(4000);
        }
        for (let index = 1; index < frames.length; index += 1) {
            const previous = frames[index - 1];
            expect(frames[index].mediaTime).toBeCloseTo(
                previous.mediaTime + previous.pcm.length / 16000,
                3
            );
        }
    });

    it('starts a new piece at a break in the audio', () => {
        const { pipeline, frames } = setup();
        pipeline.push(initChunk());
        pipeline.push(audioChunk(0, 0.1));
        pipeline.push(audioChunk(60, 0.1));
        pipeline.flush();
        expect(frames.map((frame) => Math.round(frame.mediaTime))).toEqual([
            0, 60,
        ]);
    });

    it('reads one audio buffer and ignores a second one', () => {
        const { pipeline, samples, decoders } = setup();
        pipeline.push(initChunk());
        pipeline.push(initChunk(AUDIO_BUFFER_ID + 1));
        pipeline.push(audioChunk(0, 1, 0, AUDIO_BUFFER_ID + 1));
        pipeline.flush();
        expect(samples()).toBe(0);
        expect(decoders).toHaveLength(1);
    });

    it('reports a format it cannot read', () => {
        const { pipeline, issues, decoders } = setup();
        pipeline.push({
            ...initChunk(),
            bytes: fmp4InitSegment(fmp4AudioEntry('ac-3')),
        });
        expect(issues).toEqual(['unsupported-audio']);
        expect(decoders).toHaveLength(0);

        const rejecting = setup({ rejectConfig: true });
        rejecting.pipeline.push(initChunk());
        expect(rejecting.issues).toEqual(['unsupported-audio']);
    });

    it('reports a decoder that fails and stops feeding it', () => {
        const { pipeline, issues, decoders, samples } = setup();
        pipeline.push(initChunk());
        decoders[0].init.error(new DOMException('broken', 'EncodingError'));
        pipeline.push(audioChunk(0, 1));
        pipeline.flush();
        expect(issues).toEqual(['decode-error']);
        expect(decoders[0].state).toBe('closed');
        expect(samples()).toBe(0);
    });

    it('gives nothing after close', () => {
        const { pipeline, frames, decoders } = setup();
        pipeline.push(initChunk());
        pipeline.push(audioChunk(0, 0.1));
        pipeline.close();
        pipeline.flush();
        pipeline.push(audioChunk(0.1, 1));
        expect(frames).toEqual([]);
        expect(decoders[0].state).toBe('closed');
    });
});

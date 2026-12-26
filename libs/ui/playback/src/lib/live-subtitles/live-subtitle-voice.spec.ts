import type { LiveSubtitleVoiceClip } from '@iptvnator/playback/util';
import {
    LIVE_SUBTITLE_DUCK_LEVEL,
    LiveSubtitleVoice,
    videoVoiceOutput,
} from './live-subtitle-voice';
import { FakeAudioContext, FakeVideo } from './live-subtitles.spec-helpers';
import {
    isVideoDucked,
    readVideoVolume,
} from '../player-controls/web-video-controls.media-helpers';

function clip(start: number, seconds: number): LiveSubtitleVoiceClip {
    return {
        start,
        end: start + seconds,
        sampleRate: 100,
        pcm: new Int16Array(seconds * 100).fill(16384),
    };
}

function setup(volume = 0.8) {
    const context = new FakeAudioContext();
    const levels: number[] = [];
    const output = { volume, duck: (level: number) => void levels.push(level) };
    const voice = new LiveSubtitleVoice(output, context.asContext());
    return { context, levels, output, voice };
}

describe('LiveSubtitleVoice', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('speaks a line when the picture reaches it, over the lowered programme, at its volume', () => {
        const { context, levels, voice } = setup(0.8);
        expect(levels).toEqual([1]);
        voice.add(clip(10, 2), 5);

        voice.update(9.9, true);
        expect(context.sources).toHaveLength(0);

        voice.update(10, true);
        expect(context.sources).toHaveLength(1);
        expect(context.sources[0].seconds).toBe(2);
        expect(context.gain.value).toBe(0.8);
        expect(levels).toEqual([1, LIVE_SUBTITLE_DUCK_LEVEL]);
        expect(voice.active).toBe(true);
    });

    it('brings the programme back a moment after the last word', () => {
        const { context, levels, voice } = setup();
        voice.add(clip(10, 2), 5);
        voice.update(10, true);

        context.sources[0].finish();
        voice.update(12, true);
        expect(levels).toEqual([1, LIVE_SUBTITLE_DUCK_LEVEL]);

        vi.advanceTimersByTime(400);
        voice.update(12.4, true);
        expect(levels).toEqual([1, LIVE_SUBTITLE_DUCK_LEVEL, 1]);
        expect(voice.active).toBe(false);
    });

    it('gives the programme back when the sound device never reports the end of a line', () => {
        const { context, levels, voice } = setup();
        voice.add(clip(10, 2), 5);
        voice.update(10, true);

        vi.advanceTimersByTime(2900);
        voice.update(12.9, true);
        expect(levels).toEqual([1, LIVE_SUBTITLE_DUCK_LEVEL]);

        vi.advanceTimersByTime(200);
        voice.update(13.1, true);
        expect(context.sources[0].stopped).toBe(true);
        expect(levels).toEqual([1, LIVE_SUBTITLE_DUCK_LEVEL, 1]);
        expect(voice.active).toBe(false);
    });

    it('keeps the programme low between two lines that follow each other', () => {
        const { context, levels, voice } = setup();
        voice.add(clip(10, 2), 5);
        voice.add(clip(12, 2), 5);
        voice.update(10, true);

        context.sources[0].finish();
        voice.update(12, true);

        expect(context.sources).toHaveLength(2);
        expect(levels.filter((level) => level === 1)).toHaveLength(1);
    });

    it('speaks one line at a time: the next waits for the one that runs', () => {
        const { context, voice } = setup();
        voice.add(clip(10, 4), 5);
        voice.add(clip(11, 2), 5);
        voice.update(10, true);

        voice.update(11, true);
        expect(context.sources).toHaveLength(1);

        context.sources[0].finish();
        voice.update(14, true);
        expect(context.sources).toHaveLength(2);
    });

    it('pauses a line with the picture and goes on from the same word', () => {
        const { context, voice } = setup();
        voice.add(clip(10, 4), 5);
        voice.update(10, true);
        context.currentTime = 1.5;

        voice.update(11.5, false);
        expect(context.sources[0].stopped).toBe(true);
        expect(voice.active).toBe(true);

        context.currentTime = 30;
        voice.update(11.5, true);
        expect(context.sources).toHaveLength(2);
        expect(context.sources[1].offset).toBe(1.5);
    });

    it('stops the line on a seek and speaks what belongs to the new place', () => {
        const { context, levels, voice } = setup();
        voice.add(clip(10, 4), 5);
        voice.add(clip(60, 2), 5);
        voice.update(10, true);

        voice.interrupt(60);
        expect(context.sources[0].stopped).toBe(true);
        expect(levels[levels.length - 1]).toBe(1);

        voice.update(60, true);
        expect(context.sources).toHaveLength(2);
        expect(context.sources[1].seconds).toBe(2);
    });

    it('is silent after stop and gives the programme its sound back', () => {
        const { context, levels, voice } = setup();
        voice.add(clip(10, 4), 5);
        voice.update(10, true);

        voice.stop();
        expect(context.sources[0].stopped).toBe(true);
        expect(levels[levels.length - 1]).toBe(1);

        voice.add(clip(20, 1), 15);
        voice.update(20, true);
        expect(context.sources).toHaveLength(1);
    });

    it('wakes a context the browser suspended', () => {
        const { context, voice } = setup();
        context.state = 'suspended';
        voice.update(0, true);
        expect(context.state).toBe('running');
    });
});

describe('videoVoiceOutput', () => {
    it('lowers the element without changing the volume the viewer set', () => {
        const video = new FakeVideo();
        video.volume = 0.5;
        const output = videoVoiceOutput(video.asVideo());

        output.duck(0.2);
        expect(video.volume).toBeCloseTo(0.1);
        expect(output.volume).toBe(0.5);
        expect(readVideoVolume(video.asVideo())).toBe(0.5);
        expect(isVideoDucked(video.asVideo())).toBe(true);

        output.duck(1);
        expect(video.volume).toBe(0.5);
        expect(isVideoDucked(video.asVideo())).toBe(false);
    });

    it('is silent for a muted player', () => {
        const video = new FakeVideo();
        video.muted = true;
        expect(videoVoiceOutput(video.asVideo()).volume).toBe(0);
    });
});

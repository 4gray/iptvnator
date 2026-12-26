import { ElementRef, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type {
    EmbeddedMpvSession,
    EmbeddedMpvSupport,
} from '@iptvnator/shared/interfaces';
import type { LiveSubtitleFeed } from '../live-subtitles/live-subtitle-feed';
import { LIVE_SUBTITLE_TRACK_ID } from '../live-subtitles/live-subtitle-track';
import { LiveSubtitlesService } from '../live-subtitles/live-subtitles.service';
import { EmbeddedMpvLiveSubtitles } from './embedded-mpv-live-subtitles';

function setup(audioAhead = true) {
    const host = document.createElement('div');
    host.innerHTML = '<div><canvas data-embedded-mpv-frame></canvas></div>';
    document.body.appendChild(host);
    const stop = vi.fn();
    const feeds: LiveSubtitleFeed[] = [];
    const port = {
        available: () => true,
        trackLabel: () => 'Live translation',
        describe: () => 'notice',
        start: (feed: LiveSubtitleFeed) => {
            feeds.push(feed);
            return { stop };
        },
        keepAcrossReload: () => undefined,
        takeKept: () => false,
    };
    TestBed.configureTestingModule({
        providers: [
            { provide: ElementRef, useValue: new ElementRef(host) },
            { provide: LiveSubtitlesService, useValue: port },
        ],
    });
    const session = signal({
        id: 'one',
        selectedAudioTrackId: 1,
    } as EmbeddedMpvSession);
    const support = signal({
        capabilities: { audioAhead },
    } as EmbeddedMpvSupport);
    const picked: number[] = [];
    const subtitles = TestBed.runInInjectionContext(
        () =>
            new EmbeddedMpvLiveSubtitles({
                controller: { session, support },
                isLive: () => true,
                selectEngineTrack: (id) => picked.push(id),
            })
    );
    TestBed.tick();
    const overlay = () => host.querySelector('[data-test-id="live-subtitles"]');
    return { subtitles, session, picked, feeds, stop, overlay };
}

describe('EmbeddedMpvLiveSubtitles', () => {
    afterEach(() => {
        TestBed.resetTestingModule();
        document.body.replaceChildren();
    });

    it('offers the entry and draws over the canvas when it is picked', () => {
        const { subtitles, picked, feeds, overlay, stop } = setup();
        expect(subtitles.tracks()).toEqual([
            expect.objectContaining({
                id: LIVE_SUBTITLE_TRACK_ID,
                selected: false,
            }),
        ]);
        subtitles.select(LIVE_SUBTITLE_TRACK_ID);
        expect(picked).toEqual([-1]);
        expect(feeds).toHaveLength(1);
        expect(overlay()).not.toBeNull();
        expect(subtitles.tracks()[0].selected).toBe(true);

        subtitles.select(3);
        expect(picked).toEqual([-1, 3]);
        expect(stop).toHaveBeenCalledTimes(1);
        expect(overlay()).toBeNull();
        expect(subtitles.tracks()[0].selected).toBe(false);
    });

    it('starts the sound over when the audio track changes', () => {
        const { subtitles, session, feeds } = setup();
        subtitles.select(LIVE_SUBTITLE_TRACK_ID);
        const restart = vi
            .spyOn(feeds[0], 'restart')
            .mockImplementation(() => undefined);
        session.update((value) => ({ ...value, positionSeconds: 5 }));
        TestBed.tick();
        expect(restart).not.toHaveBeenCalled();
        session.update((value) => ({ ...value, selectedAudioTrackId: 2 }));
        TestBed.tick();
        expect(restart).toHaveBeenCalledTimes(1);
    });

    it('ends with the session it was started for', () => {
        const { subtitles, session, stop, overlay } = setup();
        subtitles.select(LIVE_SUBTITLE_TRACK_ID);
        session.update((value) => ({ ...value, id: 'two' }));
        TestBed.tick();
        expect(stop).toHaveBeenCalledTimes(1);
        expect(overlay()).toBeNull();
        expect(subtitles.tracks()[0].selected).toBe(false);
    });

    it('stays out of an engine that cannot read ahead', () => {
        const { subtitles, picked } = setup(false);
        expect(subtitles.tracks()).toEqual([]);
        subtitles.select(2);
        expect(picked).toEqual([2]);
    });
});

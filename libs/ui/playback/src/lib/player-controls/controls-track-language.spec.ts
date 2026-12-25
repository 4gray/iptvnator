import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SettingsStore } from '@iptvnator/services';
import {
    ControlsTrackLanguage,
    injectControlsTrackLanguage,
    type TrackLanguageMemory,
    type TrackLanguagePreference,
} from './controls-track-language';
import { createEmptyControlsState } from './player-controls-defaults';
import type { SeriesTrackChoice } from './series-track-choice';
import type {
    PlayerController,
    PlayerControlsCommands,
    PlayerControlsState,
    PlayerTrack,
} from './player-controls.model';

describe('ControlsTrackLanguage', () => {
    let state: PlayerControlsState;
    let preference: TrackLanguagePreference;
    let remembered: TrackLanguageMemory[];
    let series: SeriesTrackChoice;
    let setAudioTrack: ReturnType<typeof vi.fn>;
    let setSubtitleTrack: ReturnType<typeof vi.fn>;
    let tracker: ControlsTrackLanguage;

    const track = (id: number, language?: string, selected = false) =>
        ({ id, label: `Track ${id}`, selected, language }) as PlayerTrack;
    const episode = (): Partial<PlayerControlsState> => ({
        audioTracks: [track(1, 'eng', true), track(2, 'ger')],
        subtitleTracks: [track(1, 'eng'), track(2, 'rus')],
    });
    const load = (patch: Partial<PlayerControlsState>) => {
        state = { ...state, ...patch };
        tracker.sync();
    };

    beforeEach(() => {
        state = createEmptyControlsState();
        preference = { audio: '', subtitle: '', remember: true };
        remembered = [];
        series = {};
        setAudioTrack = vi.fn();
        setSubtitleTrack = vi.fn();
        tracker = new ControlsTrackLanguage({
            state: () => state,
            commands: () =>
                ({
                    setAudioTrack,
                    setSubtitleTrack,
                }) as unknown as PlayerControlsCommands,
            preference: () => preference,
            remember: (memory) => remembered.push(memory),
            seriesChoice: () => series,
            rememberForSeries: (choice) => {
                series = { ...series, ...choice };
            },
        });
    });

    describe('in a series', () => {
        const nextEpisode = (patch: Partial<PlayerControlsState>) => {
            load({ audioTracks: [], subtitleTracks: [] });
            load(patch);
        };

        it('keeps the second track of a language for the next episode', () => {
            const subtitleTracks = [track(1, 'eng'), track(2, 'eng')];
            load({ subtitleTracks });

            tracker.subtitlePicked(2);
            preference = { ...preference, subtitle: 'en' };
            nextEpisode({ subtitleTracks });

            expect(setSubtitleTrack).toHaveBeenCalledExactlyOnceWith(2);
        });

        it('keeps a track without a language', () => {
            const audioTracks = [track(1, undefined, true), track(2)];
            load({ audioTracks });

            tracker.audioPicked(2);
            nextEpisode({ audioTracks });

            expect(remembered).toEqual([]);
            expect(setAudioTrack).toHaveBeenCalledExactlyOnceWith(2);
        });

        it('turns off default subtitles again after they were turned off', () => {
            load(episode());

            tracker.subtitlePicked(-1);
            nextEpisode({ subtitleTracks: [track(1, 'eng', true)] });

            expect(setSubtitleTrack).toHaveBeenCalledExactlyOnceWith(-1);
        });

        it('puts the pick before the preferred language', () => {
            load(episode());
            tracker.audioPicked(2);
            preference = { ...preference, audio: 'en' };

            nextEpisode(episode());

            expect(setAudioTrack).toHaveBeenCalledExactlyOnceWith(2);
        });

        it('falls back to the preferred language without a matching track', () => {
            load(episode());
            tracker.audioPicked(2);
            preference = { ...preference, audio: 'fr' };

            nextEpisode({
                audioTracks: [track(1, 'eng', true), track(2, 'fra')],
            });

            expect(setAudioTrack).toHaveBeenCalledExactlyOnceWith(2);
        });

        it('neither stores nor applies a pick with the memory off', () => {
            series = {
                audio: { language: 'de', title: '', index: 0, total: 2 },
            };
            preference = { ...preference, remember: false };

            load(episode());
            tracker.subtitlePicked(2);

            expect(setAudioTrack).not.toHaveBeenCalled();
            expect(series.subtitle).toBeUndefined();
        });
    });

    it('leaves the tracks alone without a preference', () => {
        load(episode());

        expect(setAudioTrack).not.toHaveBeenCalled();
        expect(setSubtitleTrack).not.toHaveBeenCalled();
    });

    it('selects the preferred audio and subtitle languages once per list', () => {
        preference = { audio: 'de', subtitle: 'ru', remember: true };

        load(episode());
        tracker.sync();

        expect(setAudioTrack).toHaveBeenCalledExactlyOnceWith(2);
        expect(setSubtitleTrack).toHaveBeenCalledExactlyOnceWith(2);
    });

    it('applies again when the next episode brings another list', () => {
        preference = { audio: 'de', subtitle: '', remember: true };
        load(episode());

        load({ audioTracks: [], subtitleTracks: [] });
        load({ audioTracks: [track(5, 'en', true), track(6, 'deu')] });

        expect(setAudioTrack).toHaveBeenLastCalledWith(6);
        expect(setAudioTrack).toHaveBeenCalledTimes(2);
    });

    it('remembers a picked audio language and stops overriding the list', () => {
        preference = { audio: 'de', subtitle: '', remember: true };
        state = { ...state, ...episode() };

        tracker.audioPicked(1);
        tracker.sync();

        expect(remembered).toEqual([{ playerAudioLanguage: 'en' }]);
        expect(setAudioTrack).not.toHaveBeenCalled();
    });

    it('remembers the subtitle language and forgets it when turned off', () => {
        state = { ...state, ...episode() };

        tracker.subtitlePicked(2);
        tracker.subtitlePicked(-1);

        expect(remembered).toEqual([
            { playerSubtitleLanguage: 'ru' },
            { playerSubtitleLanguage: '' },
        ]);
    });

    it('remembers nothing when the setting is off or the track has no language', () => {
        state = {
            ...state,
            audioTracks: [track(1, undefined, true), track(2, 'ger')],
            subtitleTracks: [track(1)],
        };
        tracker.audioPicked(1);
        tracker.subtitlePicked(1);
        preference = { audio: '', subtitle: '', remember: false };
        tracker.audioPicked(2);
        tracker.subtitlePicked(-1);

        expect(remembered).toEqual([]);
    });

    it('keeps a loaded subtitle file selected when it joins the list', () => {
        preference = { audio: '', subtitle: 'ru', remember: true };
        load(episode());
        setSubtitleTrack.mockClear();

        tracker.subtitleFileOpened();
        load({
            subtitleTracks: [
                track(1, 'eng'),
                track(2, 'rus'),
                track(3, undefined, true),
            ],
        });

        expect(setSubtitleTrack).not.toHaveBeenCalled();
        expect(remembered).toEqual([]);
    });

    it('keeps subtitles of a live stream out of it', () => {
        preference = { audio: 'de', subtitle: 'ru', remember: true };

        load({ ...episode(), isLive: true });
        tracker.subtitlePicked(2);

        expect(setAudioTrack).toHaveBeenCalledWith(2);
        expect(setSubtitleTrack).not.toHaveBeenCalled();
        expect(remembered).toEqual([]);
    });
});

describe('injectControlsTrackLanguage', () => {
    const initialReadComplete = signal(true);
    const storageFailure = signal<'load' | 'save' | null>(null);
    const updateSettings = vi.fn(() => Promise.resolve());
    const pick = () => {
        const state = signal<PlayerControlsState>({
            ...createEmptyControlsState(),
            audioTracks: [
                { id: 1, label: 'English', selected: true, language: 'eng' },
                { id: 2, label: 'German', selected: false, language: 'ger' },
            ],
        });
        const controller = {
            state,
            commands: { setAudioTrack: vi.fn(), setSubtitleTrack: vi.fn() },
        } as unknown as PlayerController;
        TestBed.runInInjectionContext(() =>
            injectControlsTrackLanguage(() => controller)
        ).audioPicked(2);
    };

    beforeEach(() => {
        initialReadComplete.set(true);
        storageFailure.set(null);
        updateSettings.mockClear();
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: SettingsStore,
                    useValue: {
                        initialReadComplete,
                        storageFailure,
                        updateSettings,
                    },
                },
            ],
        });
    });

    it('saves a picked language once the settings are loaded', () => {
        pick();

        expect(updateSettings).toHaveBeenCalledWith({
            playerAudioLanguage: 'de',
        });
    });

    it('saves nothing before the settings are read or after a failed read', () => {
        initialReadComplete.set(false);
        pick();
        initialReadComplete.set(true);
        storageFailure.set('load');
        pick();

        expect(updateSettings).not.toHaveBeenCalled();
    });

    it('swallows a failed save, which the store already reports', async () => {
        updateSettings.mockReturnValueOnce(Promise.reject(new Error('full')));

        expect(pick).not.toThrow();
        await Promise.resolve();
    });
});

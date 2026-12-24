import {
    ControlsTrackLanguage,
    type TrackLanguageMemory,
    type TrackLanguagePreference,
} from './controls-track-language';
import { createEmptyControlsState } from './player-controls-defaults';
import type {
    PlayerControlsCommands,
    PlayerControlsState,
    PlayerTrack,
} from './player-controls.model';

describe('ControlsTrackLanguage', () => {
    let state: PlayerControlsState;
    let preference: TrackLanguagePreference;
    let remembered: TrackLanguageMemory[];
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

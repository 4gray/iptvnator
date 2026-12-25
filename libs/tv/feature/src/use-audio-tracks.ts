import { useEffect, useState } from 'preact/hooks';
import {
    activeAudioTrack,
    audioLanguage,
    audioTrackName,
    preferredAudioTrack,
    selectAudioTrack,
    type TvAudioTrackList,
} from '@iptvnator/tv/util';

const LANGUAGE_KEY = 'iptvnator-tv-audio-language';
const tracksOf = (video: HTMLVideoElement | null) =>
    (video as unknown as { audioTracks?: TvAudioTrackList } | null)
        ?.audioTracks;

function storedLanguage() {
    try {
        return window.localStorage.getItem(LANGUAGE_KEY);
    } catch {
        return null;
    }
}

/** Lists the stream's own audio tracks and reapplies the last chosen language. */
export function useAudioTracks(element: HTMLVideoElement | null) {
    const [state, setState] = useState({ count: 0, name: '', code: '' });
    const refresh = () => {
        const tracks = tracksOf(element);
        const active = tracks ? activeAudioTrack(tracks) : -1;
        setState({
            count: tracks?.length ?? 0,
            name:
                tracks && active >= 0
                    ? audioTrackName(tracks[active], active)
                    : '',
            code:
                tracks && active >= 0
                    ? audioLanguage(tracks[active].language).toUpperCase()
                    : '',
        });
    };
    useEffect(() => {
        if (!element) return;
        const loaded = () => {
            const tracks = tracksOf(element);
            if (tracks && tracks.length > 1) {
                const index = preferredAudioTrack(tracks, storedLanguage());
                if (index >= 0 && index !== activeAudioTrack(tracks))
                    selectAudioTrack(tracks, index);
            }
            refresh();
        };
        loaded();
        element.addEventListener('loadeddata', loaded);
        element.addEventListener('emptied', refresh);
        return () => {
            element.removeEventListener('loadeddata', loaded);
            element.removeEventListener('emptied', refresh);
        };
    }, [element]);
    const next = () => {
        const tracks = tracksOf(element);
        if (!tracks || tracks.length < 2) return;
        const index = (activeAudioTrack(tracks) + 1) % tracks.length;
        selectAudioTrack(tracks, index);
        try {
            window.localStorage.setItem(
                LANGUAGE_KEY,
                audioLanguage(tracks[index].language)
            );
        } catch {
            // The choice still applies to this stream.
        }
        refresh();
    };
    return { ...state, next };
}

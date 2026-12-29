/** Native media tracks only. No provider metadata guesses or external subtitle fetches. */
type AudioTrack = {
    enabled: boolean;
    label?: string;
    language?: string;
    kind?: string;
};
type AudioList = EventTarget & ArrayLike<AudioTrack>;
type NativeVideo = HTMLVideoElement & { audioTracks?: AudioList };
export type TrackOption = {
    label: string;
    selected: boolean;
    choose: () => boolean;
};
const label = (
    track: { label?: string; language?: string },
    fallback: string
) =>
    [track.label, track.language]
        .filter(
            (part): part is string => typeof part === 'string' && !!part.trim()
        )
        .map((part) =>
            part
                .split('')
                .filter((char) => {
                    const code = char.charCodeAt(0);
                    return code > 31 && code !== 127;
                })
                .join('')
                .trim()
                .slice(0, 80)
        )
        .filter(Boolean)
        .join(' · ') || fallback;
function selectableAudio(video: HTMLVideoElement) {
    const tracks = (video as NativeVideo).audioTracks;
    return tracks
        ? (Array.prototype.slice.call(tracks, 0, 64) as AudioTrack[])
        : [];
}
function selectableText(video: HTMLVideoElement) {
    const tracks = video.textTracks;
    return tracks
        ? (Array.prototype.slice
              .call(tracks, 0, 64)
              .filter(
                  (t: TextTrack) =>
                      t.kind === 'subtitles' || t.kind === 'captions'
              ) as TextTrack[])
        : [];
}
export function nativeTrackLists(video: HTMLVideoElement): EventTarget[] {
    return [(video as NativeVideo).audioTracks, video.textTracks].filter(
        (list): list is AudioList | TextTrackList =>
            !!list && typeof list.addEventListener === 'function'
    );
}
/** Native decoders may throw or silently ignore a write to an unsupported track. */
function selectTrack<T extends object, K extends keyof T>(
    tracks: T[],
    selected: T | undefined,
    key: K,
    on: T[K],
    off: T[K]
) {
    const previous = tracks.map((track) => track[key]);
    try {
        if (selected && selected[key] !== on) selected[key] = on;
        if (!selected || selected[key] === on) {
            for (const track of tracks)
                if (track !== selected && track[key] !== off) track[key] = off;
            if (
                tracks.every(
                    (track) => track[key] === (track === selected ? on : off)
                )
            )
                return true;
        }
    } catch {
        // Restore the prior choice if only part of the change succeeded.
    }
    tracks.forEach((track, i) => {
        try {
            if (track[key] !== previous[i]) track[key] = previous[i];
        } catch {
            // One read-only track must not prevent restoring the others.
        }
    });
    return false;
}

export function nativeTrackOptions(
    video: HTMLVideoElement,
    owns: () => boolean
) {
    const audio = selectableAudio(video),
        text = selectableText(video);
    const changeAudio = (selected: AudioTrack) => {
        const current = selectableAudio(video);
        if (!owns() || !current.includes(selected)) return false;
        return selectTrack(current, selected, 'enabled', true, false);
    };
    const changeText = (selected?: TextTrack) => {
        const current = selectableText(video);
        if (!owns() || (selected && !current.includes(selected))) return false;
        return selectTrack(current, selected, 'mode', 'showing', 'disabled');
    };
    return {
        audio:
            audio.length > 1
                ? audio.map((track, index): TrackOption => ({
                      label: label(track, `Audio ${index + 1}`),
                      selected: track.enabled,
                      choose: () => changeAudio(track),
                  }))
                : [],
        subtitles: text.length
            ? [
                  {
                      label: 'Off',
                      selected: !text.some((track) => track.mode === 'showing'),
                      choose: () => changeText(),
                  },
                  ...text.map((track, index): TrackOption => ({
                      label: label(track, `Subtitle ${index + 1}`),
                      selected: track.mode === 'showing',
                      choose: () => changeText(track),
                  })),
              ]
            : [],
    };
}

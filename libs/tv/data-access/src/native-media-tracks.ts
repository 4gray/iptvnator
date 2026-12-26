import {
    nativeSourceMatches,
    nativeSourcePlaying,
} from './native-player-source';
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
export function nativeTrackOptions(
    video: HTMLVideoElement,
    owns: () => boolean
) {
    const audio = selectableAudio(video),
        text = selectableText(video);
    const changeAudio = (selected: AudioTrack) => {
        const current = selectableAudio(video);
        if (!owns() || !current.includes(selected)) return false;
        try {
            selected.enabled = true;
            for (const track of current)
                if (track !== selected) track.enabled = false;
            return selected.enabled;
        } catch {
            return false;
        }
    };
    const changeText = (selected?: TextTrack) => {
        const current = selectableText(video);
        if (!owns() || (selected && !current.includes(selected))) return false;
        try {
            for (const track of current)
                track.mode = track === selected ? 'showing' : 'disabled';
            return !selected || selected.mode === 'showing';
        } catch {
            return false;
        }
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

/** Some native decoders lose the selection on a seek/resume. This is not an
 * audio-output detector: repair only the exact formerly enabled native object,
 * once after explicit playback intent, without touching mute/volume/subtitles. */
export class NativeResumeAudio {
    private preferred?: { source: string; track: AudioTrack };
    private pendingUntil = 0;
    remember(video: HTMLVideoElement) {
        if (
            !nativeSourceMatches(video) ||
            video.readyState < 1 ||
            video.seeking
        )
            return;
        try {
            const tracks = resumeTracks(video);
            if (!tracks) return;
            const selected = tracks.filter((track) => track.enabled);
            if (selected.length === 1)
                this.preferred = {
                    source: video.currentSrc,
                    track: selected[0],
                };
            else if (
                selected.length > 1 ||
                this.preferred?.source !== video.currentSrc
            )
                this.preferred = undefined;
        } catch {
            // The platform may not implement the optional AudioTrackList API.
        }
    }
    arm(video: HTMLVideoElement) {
        this.remember(video);
        this.pendingUntil =
            this.preferred?.source === video.currentSrc ? Date.now() + 5000 : 0;
    }
    settle(video: HTMLVideoElement, restoring: boolean) {
        if (!this.pendingUntil) return false;
        if (
            Date.now() >= this.pendingUntil ||
            video.muted ||
            video.volume === 0 ||
            this.preferred?.source !== video.currentSrc
        ) {
            this.cancel();
            return false;
        }
        if (restoring || video.seeking || !nativeSourcePlaying(video))
            return false;
        try {
            const tracks = resumeTracks(video);
            if (!tracks) return false;
            if (tracks.some((track) => track.enabled)) {
                // A later native/user language choice supersedes the previous one.
                this.remember(video);
                return false;
            }
            const preferred = this.preferred?.track;
            // Never infer language by index or label and never retry failed writes.
            this.cancel();
            if (!preferred || !tracks.includes(preferred)) return false;
            preferred.enabled = true;
            return preferred.enabled;
        } catch {
            this.cancel();
            return false;
        }
    }
    cancel() {
        this.pendingUntil = 0;
    }
    reset() {
        this.cancel();
        this.preferred = undefined;
    }
}
function resumeTracks(video: HTMLVideoElement) {
    const native = (video as NativeVideo).audioTracks;
    if (!native || !native.length || native.length > 64) return undefined;
    const tracks = selectableAudio(video);
    return tracks.length === native.length &&
        tracks.every((track) => typeof track?.enabled === 'boolean')
        ? tracks
        : undefined;
}

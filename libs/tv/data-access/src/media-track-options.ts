import type { MediaTracks } from './media-tracks';
import type { TrackOption } from './native-media-tracks';

/**
 * The tracks LG's media service lists, as track chooser rows. Undefined until
 * the TV answered, so the chooser keeps the element's own lists elsewhere. The
 * TV answers a choice later; a refusal shows through `tracks.refused`.
 */
export function mediaTrackOptions(tracks: MediaTracks) {
    if (!tracks.listed) return undefined;
    return {
        audio:
            tracks.audio.length > 1
                ? tracks.audio.map((track): TrackOption => ({
                      label: track.label,
                      selected: tracks.audioTrack === track.index,
                      choose: () => {
                          tracks.selectAudio(track.index);
                          return true;
                      },
                  }))
                : [],
        subtitles: tracks.subtitles.length
            ? [undefined, ...tracks.subtitles].map((track): TrackOption => ({
                  label: track?.label ?? 'Off',
                  selected: tracks.subtitle === track?.index,
                  choose: () => {
                      tracks.selectSubtitle(track?.index);
                      return true;
                  },
              }))
            : [],
    };
}

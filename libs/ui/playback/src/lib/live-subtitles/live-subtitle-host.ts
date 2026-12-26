import { InjectionToken } from '@angular/core';

/** What live subtitles may ask of the view that owns the playback. */
export interface LiveSubtitleHost {
    /**
     * Loads the media again so that its sound may be read (a plain file is
     * loaded without CORS first). `true` when playback restarts.
     */
    reloadReadable(): boolean;
}

/** Provided by the player view; absent where a player stands alone. */
export const LIVE_SUBTITLE_HOST = new InjectionToken<LiveSubtitleHost>(
    'LIVE_SUBTITLE_HOST'
);

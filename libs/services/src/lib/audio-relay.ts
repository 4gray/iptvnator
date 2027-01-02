import { InjectionToken } from '@angular/core';

/**
 * The server's audio conversion relay (`/stream/audio`), for a web player
 * whose browser cannot decode a stream's sound. Provided only where a server
 * can run it: the browser and self-hosted web version.
 */
export interface AudioRelay {
    /** Whether the server has FFmpeg and conversion switched on. */
    isAvailable(): Promise<boolean>;
    /** The address that plays `streamUrl` with converted sound. */
    open(streamUrl: string): Promise<string>;
}

export const AUDIO_RELAY = new InjectionToken<AudioRelay | null>(
    'Server audio conversion relay',
    { providedIn: 'root', factory: () => null }
);

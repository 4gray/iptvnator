import { app } from 'electron';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EMBEDDED_MPV_AUTOSYNC_SCRIPT } from './embedded-mpv-autosync.lua';

let scriptPath: string | null | undefined;

/**
 * Writes the subtitle auto-sync script once per app run and returns the
 * `scripts=` option (libmpv refuses the `-append` form before init) that loads it, or null when it cannot be written
 * (sessions then simply run without it).
 */
export function embeddedMpvAutosyncOption(): string | null {
    if (scriptPath === undefined) {
        try {
            const directory = join(app.getPath('userData'), 'mpv-scripts');
            mkdirSync(directory, { recursive: true });
            const file = join(directory, 'iptvnator-subtitle-autosync.lua');
            writeFileSync(file, EMBEDDED_MPV_AUTOSYNC_SCRIPT, 'utf8');
            scriptPath = file.replace(/\\/g, '/');
        } catch (error) {
            console.warn('[Embedded MPV] could not write the autosync script:', error);
            scriptPath = null;
        }
    }
    return scriptPath ? `scripts=${scriptPath}` : null;
}

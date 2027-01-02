import type { LabDefinition } from './labs-settings';
import {
    STREAM_PASSPORT_PRIORITIES,
    type StreamPassportPriority,
} from './stream-passport.interface';

/** Backup stream lab options. */
export interface LiveBackupStreamLabOptions {
    /** Look for a copy that plays without being asked when a channel fails. */
    autoSwitch: boolean;
    /** What the search tries first; see the stream passport. */
    priority: StreamPassportPriority;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

/**
 * Backup stream: a live channel's copies in the user's other Xtream sources,
 * offered under the player and tried when the channel fails. The lookup runs
 * in the local catalog, so the desktop app only.
 */
export const LIVE_BACKUP_STREAM_LAB: LabDefinition<LiveBackupStreamLabOptions> =
    {
        id: 'liveBackupStream',
        icon: 'swap_horiz',
        titleKey: 'SETTINGS.LABS.LIVE_BACKUP_STREAM',
        descriptionKey: 'SETTINGS.LABS.LIVE_BACKUP_STREAM_DESCRIPTION',
        requirements: [
            {
                check: 'live-backup-runtime',
                level: 'required',
                labelKey: 'SETTINGS.LABS.REQUIREMENTS.SPORTS_RUNTIME',
                hintKey: 'SETTINGS.LABS.REQUIREMENTS.LIVE_BACKUP_RUNTIME_HINT',
            },
        ],
        searchKeywords: [
            'backup',
            'failover',
            'source',
            'copy',
            'live',
            'stream',
        ],
        defaultOptions: { autoSwitch: true, priority: 'stable' },
        normalizeOptions: (value) => {
            const options = isRecord(value) ? value : {};
            const priority = options['priority'] as StreamPassportPriority;
            return {
                autoSwitch: options['autoSwitch'] !== false,
                priority: STREAM_PASSPORT_PRIORITIES.includes(priority)
                    ? priority
                    : 'stable',
            };
        },
    };

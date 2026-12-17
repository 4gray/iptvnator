import {
    generateSyntheticEpg,
    type SyntheticEpgTemplate,
} from '@iptvnator/shared/marketing-fixtures';
import type { RawEpgProgram } from './data-generator';

export function buildSyntheticStalkerEpg(
    channelName: string,
    templates?: readonly SyntheticEpgTemplate[]
): RawEpgProgram[] {
    const now = Math.floor(Date.now() / 1000);
    return generateSyntheticEpg(
        channelName,
        now - 2 * 86_400,
        now + 7 * 86_400,
        templates
    ).map((programme) => ({
        id: programme.id,
        name: programme.title,
        start: new Date(programme.start * 1000).toISOString(),
        stop: new Date(programme.stop * 1000).toISOString(),
        start_timestamp: programme.start,
        stop_timestamp: programme.stop,
        descr: `${programme.title} on ${channelName}, part of the fictional IPTVnator demo schedule.`,
        category: programme.category,
    }));
}

import {
    generateSyntheticEpg,
    marketingProgramme,
    type SyntheticEpgProgramme,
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
    ).map((programme) =>
        toStalkerProgramme(
            programme,
            marketingProgramme(programme.title, channelName).description
        )
    );
}

export function toStalkerProgramme(
    programme: SyntheticEpgProgramme,
    description: string
): RawEpgProgram {
    return {
        id: programme.id,
        name: programme.title,
        start: new Date(programme.start * 1000).toISOString(),
        stop: new Date(programme.stop * 1000).toISOString(),
        start_timestamp: programme.start,
        stop_timestamp: programme.stop,
        descr: description,
        category: programme.category,
    };
}

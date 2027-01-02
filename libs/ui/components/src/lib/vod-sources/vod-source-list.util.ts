import {
    isVodSourceUnreachable,
    playlistDisplayLabel,
    type VodSourceDescriptor,
} from '@iptvnator/shared/interfaces';
import { groupVodSources } from './vod-source-groups.util';
import { vodSourceFacts } from './vod-source-facts.util';

export type VodSourceState = 'ok' | 'bad' | 'unknown';

/** One copy of the film as the list on its page shows it. */
export interface VodSourceListRow {
    source: VodSourceDescriptor;
    /** Credential-safe name of the playlist. */
    label: string;
    /** The playlist's name and state are shown on its first copy only. */
    leadsPlaylist: boolean;
    /** The provider's own title, when nothing else tells two copies apart. */
    title: string | null;
    state: VodSourceState;
    /** The copy Play uses, or the one on screen. */
    isCurrent: boolean;
}

export interface VodSourceListRows {
    available: VodSourceListRow[];
    /** Copies of playlists that are known not to answer. */
    unreachable: VodSourceListRow[];
}

/** What the page knows about the playlist, or better, about this copy. */
function stateOf(source: VodSourceDescriptor): VodSourceState {
    if (isVodSourceUnreachable(source)) {
        return 'bad';
    }
    return source.playlistStatus?.reachability === 'ok' ||
        source.probe.status === 'ok'
        ? 'ok'
        : 'unknown';
}

function signature(source: VodSourceDescriptor): string {
    return JSON.stringify(vodSourceFacts(source));
}

/**
 * The copies in reading order: the one in use first, copies of one playlist
 * next to each other, playlists that do not answer apart from the rest. The
 * copy in use never leaves the first place, whatever its playlist says.
 */
export function buildVodSourceListRows(
    sources: readonly VodSourceDescriptor[],
    currentId: string | null
): VodSourceListRows {
    const isCurrent = (source: VodSourceDescriptor) => source.id === currentId;
    const groups = groupVodSources([
        ...sources.filter(isCurrent),
        ...sources.filter((source) => !isCurrent(source)),
    ]);
    const rows: VodSourceListRows = { available: [], unreachable: [] };

    for (const group of groups) {
        const signatures = group.sources.map(signature);
        const target =
            group.unreachable && !group.sources.some(isCurrent)
                ? rows.unreachable
                : rows.available;
        group.sources.forEach((source, index) => {
            const twins = signatures.filter((s) => s === signatures[index]);
            target.push({
                source,
                label: playlistDisplayLabel(
                    source.playlistName,
                    source.playlistId
                ),
                leadsPlaylist: index === 0,
                title: twins.length > 1 ? source.rawTitle || null : null,
                state: stateOf(source),
                isCurrent: isCurrent(source),
            });
        });
    }

    return rows;
}

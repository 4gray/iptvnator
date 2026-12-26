import type {
    TmdbEnrichedCastMember,
    VodDetailsItem,
} from '@iptvnator/shared/interfaces';

/**
 * Router commands of the actor page for a cast/crew member, inside the
 * item's own portal workspace. Null when the member has no TMDB person id
 * (names parsed from provider text): there is no actor page to open.
 */
export function buildVodActorRoute(
    item: VodDetailsItem,
    member: TmdbEnrichedCastMember
): (string | number)[] | null {
    if (!member.tmdbPersonId) {
        return null;
    }
    const basePath =
        item.type === 'stalker' ? '/workspace/stalker' : '/workspace/xtreams';
    return [basePath, item.playlistId, 'actor', member.tmdbPersonId];
}

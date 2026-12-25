import {
    channelHiddenTest,
    getStalkerLiveRowGenre,
    isUnseenCategoryHidden,
    withoutHiddenChannels,
    type ChannelIdentity,
    type ChannelVisibilityState,
} from '@iptvnator/shared/interfaces';

type State = ChannelVisibilityState | undefined;

interface StalkerChannelRow {
    id?: string | number;
    name?: string;
    o_name?: string;
}

/** What channel visibility decisions need to know about a live channel. */
export function stalkerChannelIdentity(
    channel: StalkerChannelRow
): ChannelIdentity {
    return {
        key: String(channel.id ?? ''),
        name: channel.o_name || channel.name || '',
        category: getStalkerLiveRowGenre(channel) ?? '',
    };
}

export function visibleStalkerChannels<T extends StalkerChannelRow>(
    channels: T[],
    state: State
): T[] {
    return channelHiddenTest(state)
        ? withoutHiddenChannels(channels, state, stalkerChannelIdentity)
        : channels;
}

/** Without the genres a portal added while new categories stay hidden. */
export function visibleStalkerGenres<
    T extends { category_id?: string | number },
>(genres: T[], state: State): T[] {
    return state?.knownCategories
        ? genres.filter((genre) => {
              const id = String(genre.category_id ?? '');
              return (
                  // The store's own every-item genre.
                  id === '*' || !isUnseenCategoryHidden(state, id)
              );
          })
        : genres;
}

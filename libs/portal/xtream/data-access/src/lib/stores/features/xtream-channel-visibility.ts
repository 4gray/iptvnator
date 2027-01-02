import {
    channelHiddenTest,
    isUnseenCategoryHidden,
    type ChannelIdentity,
    type ChannelVisibilityState,
} from '@iptvnator/shared/interfaces';
import type {
    XtreamSelectionCategory,
    XtreamSelectionItem,
} from './with-selection.models';

interface XtreamCategoryRow {
    readonly id?: string | number;
    readonly category_id?: string | number;
    readonly xtream_id?: unknown;
}

interface XtreamChannelRow {
    readonly xtream_id?: string | number;
    readonly stream_id?: string | number;
    readonly category_id?: string | number;
    readonly title?: string;
    readonly name?: string;
}

type State = ChannelVisibilityState | undefined;

/** SQLite rows carry their own row id next to the provider's category id. */
function providerCategoryId(category: XtreamCategoryRow): string {
    return String(
        category.xtream_id ?? category.category_id ?? category.id ?? ''
    );
}

/**
 * Identifies the live streams of one source. A stream names its category by
 * the row id on SQLite and by the provider's id elsewhere; decisions use the
 * provider's, which a refresh keeps.
 */
export function createXtreamChannelIdentifier(
    categories: readonly XtreamCategoryRow[]
): (item: XtreamChannelRow) => ChannelIdentity {
    const providerIds = new Map(
        categories.map((category) => [
            String(category.category_id ?? category.id),
            providerCategoryId(category),
        ])
    );
    return (item) => {
        const category = String(item.category_id ?? '');
        return {
            key: String(item.xtream_id ?? item.stream_id ?? ''),
            name: String(item.title ?? item.name ?? ''),
            category: providerIds.get(category) ?? category,
        };
    };
}

export function visibleXtreamLiveStreams(
    streams: XtreamSelectionItem[],
    categories: readonly XtreamSelectionCategory[],
    state: State
): XtreamSelectionItem[] {
    const isHidden = channelHiddenTest(state);
    if (!isHidden) return streams;
    const identify = createXtreamChannelIdentifier(categories);
    const visible = streams.filter((stream) => !isHidden(identify(stream)));
    return visible.length === streams.length ? streams : visible;
}

/** Without the ones a refresh added while new categories stay hidden. */
export function visibleXtreamLiveCategories(
    categories: XtreamSelectionCategory[],
    state: State
): XtreamSelectionCategory[] {
    return state?.knownCategories
        ? categories.filter(
              (category) =>
                  !isUnseenCategoryHidden(state, providerCategoryId(category))
          )
        : categories;
}

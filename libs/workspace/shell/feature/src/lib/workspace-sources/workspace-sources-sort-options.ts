import { SortBy, SortOptions, SortOrder } from '@iptvnator/services/sort';

export interface SourceSortOption {
    by: SortBy;
    order: SortOrder;
    translationKey: string;
    /** A shorter label whose arrow shows the direction instead of words. */
    compact?: { labelKey: string; icon: string };
}

/** The Sources sort menu, in menu order. Custom order allows dragging. */
export const SOURCE_SORT_OPTIONS: readonly SourceSortOption[] = [
    {
        by: SortBy.DATE_ADDED,
        order: SortOrder.DESC,
        translationKey: 'HOME.SORT_OPTIONS.NEWEST',
        compact: {
            labelKey: 'HOME.SORT_OPTIONS.DATE_ADDED',
            icon: 'arrow_downward',
        },
    },
    {
        by: SortBy.DATE_ADDED,
        order: SortOrder.ASC,
        translationKey: 'HOME.SORT_OPTIONS.OLDEST',
        compact: {
            labelKey: 'HOME.SORT_OPTIONS.DATE_ADDED',
            icon: 'arrow_upward',
        },
    },
    {
        by: SortBy.UPDATED,
        order: SortOrder.DESC,
        translationKey: 'HOME.SORT_OPTIONS.UPDATED',
    },
    {
        by: SortBy.NAME,
        order: SortOrder.ASC,
        translationKey: 'HOME.SORT_OPTIONS.NAME_ASC',
    },
    {
        by: SortBy.NAME,
        order: SortOrder.DESC,
        translationKey: 'HOME.SORT_OPTIONS.NAME_DESC',
    },
    {
        by: SortBy.CHANNELS,
        order: SortOrder.DESC,
        translationKey: 'HOME.SORT_OPTIONS.CHANNELS',
    },
    {
        by: SortBy.CUSTOM,
        order: SortOrder.ASC,
        translationKey: 'HOME.SORT_OPTIONS.CUSTOM_ORDER',
    },
];

export function isSortOptionActive(
    option: SourceSortOption,
    current: SortOptions
): boolean {
    return option.by === current.by && option.order === current.order;
}

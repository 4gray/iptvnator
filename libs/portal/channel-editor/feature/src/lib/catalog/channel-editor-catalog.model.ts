import type { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import type {
    ChannelIdentity,
    ChannelVisibilityState,
} from '@iptvnator/shared/interfaces';

export interface EditorCategory {
    /** The key channel visibility decisions use for this category. */
    readonly key: string;
    readonly name: string;
    /** Hidden as a whole, by the category dialog or here. */
    readonly hidden: boolean;
}

export interface EditorChannel extends ChannelIdentity {
    readonly logo?: string;
    /** The provider added it within the last days. */
    readonly isNew: boolean;
    /** The guide id the provider sends with the channel. */
    readonly guideId?: string;
}

/** One source's live channels, hidden ones included, in provider order. */
export interface EditorCatalog {
    readonly sourceId: string;
    readonly sourceName: string;
    /** Source-wide changes need an explicit Save in the linked selection editor. */
    readonly categoriesManagedRemotely?: boolean;
    readonly categories: readonly EditorCategory[];
    /**
     * Every category the source has, also the ones the parental lock keeps
     * off this list: "hide new categories" must not take those for new.
     */
    readonly allCategoryKeys: readonly string[];
    readonly channels: readonly EditorChannel[];
    readonly visibility: ChannelVisibilityState;
    /** The favorite the "Add to folder" action creates for a channel. */
    toFavorite(channel: EditorChannel): UnifiedCollectionItem | null;
    /** The key a manual guide mapping of the channel is stored under. */
    guideMappingKey(channel: EditorChannel): string | null;
    setCategoriesHidden(
        keys: readonly string[],
        hidden: boolean
    ): Promise<void>;
}

/** The portal answered, but cannot list all of its channels at once. */
export class ChannelListUnsupportedError extends Error {}

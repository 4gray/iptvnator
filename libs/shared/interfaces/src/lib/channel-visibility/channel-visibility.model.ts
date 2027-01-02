/**
 * Which live channels of one source the user keeps in its lists.
 *
 * Stored in the source's own document (`Playlist.channelVisibility`) and
 * evaluated when a list is read, never written back into the catalog: a
 * refresh replaces the catalog and the same decisions apply to the new one.
 * See docs/architecture/channel-visibility.md.
 */

/** What a decision about one channel needs to know, in every source type. */
export interface ChannelIdentity {
    /** Unique within the source: see `m3uChannelIdentity` for M3U. */
    readonly key: string;
    readonly name: string;
    /** M3U group title, Xtream category id or Stalker genre id. */
    readonly category: string;
    readonly tvgId?: string;
}

export interface ChannelVisibilityEntry {
    /** False keeps the channel visible although a rule or mode hides it. */
    hidden: boolean;
    /** When the decision was made, epoch milliseconds. */
    at: number;
    /** Re-match hints; only written where the key can change on refresh. */
    name?: string;
    category?: string;
    tvgId?: string;
    /** Set while a refreshed source no longer lists the channel. */
    goneAt?: number;
}

export interface ChannelVisibilityRule {
    id: string;
    /** See `compileChannelPattern` for the syntax. */
    pattern: string;
}

export interface ChannelVisibilityState {
    version: 1;
    /** Decisions by channel key. */
    entries: Record<string, ChannelVisibilityEntry>;
    /** Name patterns that hide every matching channel, new ones included. */
    rules: ChannelVisibilityRule[];
    /** Categories that show only the channels with a visible entry. */
    onlySelected: string[];
    /** Present while new categories stay hidden: the ones already seen. */
    knownCategories?: string[];
    /** Channels a refresh added, by key, with the time it saw them first. */
    added?: Record<string, number>;
    /**
     * Absent hides the headings a provider lists as channels
     * (`isSeparatorChannelName`); `shown` keeps them in the lists.
     */
    separators?: 'shown';
}

export function emptyChannelVisibility(): ChannelVisibilityState {
    return { version: 1, entries: {}, rules: [], onlySelected: [] };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const isStringList = (value: unknown): value is string[] =>
    Array.isArray(value) && value.every((item) => typeof item === 'string');

const isEntry = (value: unknown): value is ChannelVisibilityEntry =>
    isRecord(value) &&
    typeof value['hidden'] === 'boolean' &&
    typeof value['at'] === 'number' &&
    ['name', 'category', 'tvgId'].every((key) =>
        ['string', 'undefined'].includes(typeof value[key])
    ) &&
    ['number', 'undefined'].includes(typeof value['goneAt']);

const isRule = (value: unknown): value is ChannelVisibilityRule =>
    isRecord(value) &&
    typeof value['id'] === 'string' &&
    typeof value['pattern'] === 'string';

/** Guards a state read from a backup or a database row. */
export function isChannelVisibilityState(
    value: unknown
): value is ChannelVisibilityState {
    return (
        isRecord(value) &&
        value['version'] === 1 &&
        isRecord(value['entries']) &&
        Object.values(value['entries']).every(isEntry) &&
        Array.isArray(value['rules']) &&
        value['rules'].every(isRule) &&
        isStringList(value['onlySelected']) &&
        (value['knownCategories'] === undefined ||
            isStringList(value['knownCategories'])) &&
        (value['separators'] === undefined ||
            value['separators'] === 'shown') &&
        (value['added'] === undefined ||
            (isRecord(value['added']) &&
                Object.values(value['added']).every(
                    (at) => typeof at === 'number'
                )))
    );
}

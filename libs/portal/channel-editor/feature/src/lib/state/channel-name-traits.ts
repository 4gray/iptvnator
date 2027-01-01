import { stripCountryPrefix } from '@iptvnator/shared/m3u-utils';
import type { EditorChannel } from '../catalog/channel-editor-catalog.model';

export interface QuickSelection {
    readonly id: string;
    readonly labelKey: string;
    readonly matches: (channel: EditorChannel) => boolean;
}

/** "+2", "(+4h)": a copy of a channel on another time zone. */
const TIME_SHIFT = /(?:^|[\s([])\+\s?\d{1,2}\s?(?:h|ч)?(?=$|[\s)\]])/iu;
const STANDARD_DEFINITION = /(?<![\p{L}\d])SD(?![\p{L}\d])/u;
const BACKUP_OR_TEST =
    /(?<!\p{L})(?:backup|bkp|test|reserve|резерв|тест)(?!\p{L})/iu;
/** "##### NEWS #####": a heading a provider lists as a channel. */
const SEPARATOR = /^\s*([#=*\-_~─━═■●•▬|])\1{2,}/u;
const QUALITY =
    /(?<![\p{L}\d])(?:SD|HD|FHD|UHD|4K|8K|HEVC|H\.?265|RAW|50FPS|60FPS)(?![\p{L}\d])/giu;

/** What the "Select" menu offers to pick with one click. */
export const QUICK_SELECTIONS: readonly QuickSelection[] = [
    {
        id: 'timeshift',
        labelKey: 'CHANNEL_VISIBILITY.SELECT_TIMESHIFT',
        matches: ({ name }) => TIME_SHIFT.test(name),
    },
    {
        id: 'sd',
        labelKey: 'CHANNEL_VISIBILITY.SELECT_SD',
        matches: ({ name }) => STANDARD_DEFINITION.test(name),
    },
    {
        id: 'backup',
        labelKey: 'CHANNEL_VISIBILITY.SELECT_BACKUP',
        matches: ({ name }) => BACKUP_OR_TEST.test(name),
    },
    {
        id: 'separators',
        labelKey: 'CHANNEL_VISIBILITY.SELECT_SEPARATORS',
        matches: ({ name }) => SEPARATOR.test(name),
    },
    {
        id: 'no-guide',
        labelKey: 'CHANNEL_VISIBILITY.SELECT_NO_GUIDE',
        matches: ({ guideId }) => !guideId,
    },
    {
        id: 'new',
        labelKey: 'CHANNEL_VISIBILITY.SELECT_NEW',
        matches: ({ isNew }) => isNew,
    },
];

/** A name without its country prefix and picture quality, for reading. */
export function cleanChannelName(name: string): string {
    const clean = stripCountryPrefix(name)
        .replace(QUALITY, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    return clean || name;
}

/** The search that finds the other versions of a channel. */
export function similarNamesPattern(name: string): string {
    return (
        cleanChannelName(name)
            .replace(TIME_SHIFT, ' ')
            .replace(BACKUP_OR_TEST, ' ')
            // Pattern syntax must not leak in from a name.
            .replace(/[|*]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim() || name
    );
}

import {
    isVodSourceUnreachable,
    VodSourceDescriptor,
    VodSourceField,
    VodSourcePortalType,
} from '@iptvnator/shared/interfaces';
import { formatStreamQuality } from '@iptvnator/portal/shared/util';

/**
 * Presentation helpers for the VOD multi-source row.
 *
 * The whole feature rests on one rule: never present a guess as a fact. These
 * helpers are the single place that turns a `VodSourceDescriptor` into tags, so
 * the honesty rules cannot drift between the three surfaces that render rows
 * (details popover, in-player popover, playback error screen).
 */

type VodSourceTagTone = 'neutral' | 'ok' | 'warn' | 'bad';

export interface VodSourceRowTag {
    /** Stable identity for `@for` tracking; also the tag's semantic slot. */
    id: string;
    tone: VodSourceTagTone;
    /** A provider value, rendered verbatim — never translated. */
    text?: string;
    /** Translation key, used for app copy such as probe outcomes. */
    labelKey?: string;
    /** Values for the translated label. */
    labelParams?: Record<string, string>;
    /** Trailing detail such as `· 0.4s`. */
    suffix?: string;
    /** Material Symbol rendered before the label. */
    icon?: string;
    /** Renders an inline spinner instead of an icon. */
    spinner?: boolean;
}

const PORTAL_TYPE_LABELS: Record<VodSourcePortalType, string> = {
    xtream: 'Xtream',
    stalker: 'Stalker',
    m3u: 'M3U',
};

const VOD_SOURCE_TAG_KEYS = {
    probeOk: 'PORTALS.MULTI_SOURCE.PROBE_OK',
    probeFail: 'PORTALS.MULTI_SOURCE.PROBE_FAIL',
    probeChecking: 'PORTALS.MULTI_SOURCE.PROBE_CHECKING',
    probeUnknown: 'LIBRARY.COPY_NOT_CHECKED',
    matchByTitle: 'PORTALS.MULTI_SOURCE.MATCH_BY_TITLE',
    fromTitle: 'PORTALS.MULTI_SOURCE.FROM_TITLE',
} as const;

/**
 * `400` becomes `0.4s`. Returns `undefined` for anything that is not a usable
 * measurement, so the caller renders no latency rather than `NaNs`.
 */
function formatProbeLatency(latencyMs?: number): string | undefined {
    if (
        typeof latencyMs !== 'number' ||
        !Number.isFinite(latencyMs) ||
        latencyMs < 0
    ) {
        return undefined;
    }

    return `${(latencyMs / 1000).toFixed(1)}s`;
}

export type VodSourceMetadataSlot = 'quality' | 'codec' | 'container' | 'audio';
export const METADATA_SLOTS: readonly VodSourceMetadataSlot[] = [
    'quality',
    'codec',
    'container',
    'audio',
];

/** "4K" and "MKV" on screen; the stored value itself stays comparable. */
export function vodSourceFieldText(
    slot: VodSourceMetadataSlot,
    field: VodSourceField
): string {
    if (slot === 'quality') {
        return formatStreamQuality(field.value, null) ?? field.value;
    }

    return slot === 'container' ? field.value.toUpperCase() : field.value;
}

/**
 * `api` and `probe` values are facts and render as plain values. `parsed`
 * values are regex guesses, so they share one tag in the warn colour that says
 * where they come from. An absent field renders nothing at all: the row offers
 * the check instead.
 */
function metadataTags(
    source: VodSourceDescriptor,
    slots: readonly VodSourceMetadataSlot[]
): VodSourceRowTag[] {
    const tags: VodSourceRowTag[] = [];
    const guesses: string[] = [];

    for (const slot of slots) {
        const field = source[slot];
        if (!field) {
            continue;
        }
        if (field.provenance === 'parsed') {
            guesses.push(vodSourceFieldText(slot, field));
        } else {
            tags.push({
                id: slot,
                tone: 'neutral',
                text: vodSourceFieldText(slot, field),
            });
        }
    }

    if (guesses.length > 0) {
        tags.push({
            id: 'guess',
            tone: 'warn',
            labelKey: VOD_SOURCE_TAG_KEYS.fromTitle,
            labelParams: { value: guesses.join(' ') },
        });
    }

    return tags;
}

/**
 * `idle` and `unknown` both mean "not checked". Neither may ever be shown as
 * offline: the check chip keeps its slot, and a check that could not tell only
 * says so. A playlist that is known not to answer gives its reason instead.
 */
function probeTag(source: VodSourceDescriptor): VodSourceRowTag | null {
    const { status, latencyMs } = source.probe;

    if (status === 'probing') {
        return {
            id: 'probe',
            tone: 'neutral',
            labelKey: VOD_SOURCE_TAG_KEYS.probeChecking,
            spinner: true,
        };
    }

    if (status === 'ok') {
        const latency = formatProbeLatency(latencyMs);
        return {
            id: 'probe',
            tone: 'ok',
            icon: 'check',
            labelKey: VOD_SOURCE_TAG_KEYS.probeOk,
            suffix: latency ? `· ${latency}` : undefined,
        };
    }

    if (status === 'fail') {
        return {
            id: 'probe',
            tone: 'bad',
            icon: 'close',
            labelKey: VOD_SOURCE_TAG_KEYS.probeFail,
        };
    }

    // Not the copy's verdict but its playlist's, in the Sources page's words.
    if (isVodSourceUnreachable(source)) {
        const { reachability, reason } = source.playlistStatus ?? {};
        return {
            id: 'playlist',
            tone: 'bad',
            labelKey: `SOURCE_HEALTH.REASON.${
                reachability === 'expired' ? 'expired' : (reason ?? 'network')
            }`,
        };
    }

    return status === 'unknown'
        ? {
              id: 'probe',
              tone: 'neutral',
              labelKey: VOD_SOURCE_TAG_KEYS.probeUnknown,
          }
        : null;
}

/**
 * A fuzzy match is a guess about *which movie this is*, so it is flagged in
 * the same warn colour as guessed metadata, and shows the year when known
 * because that is what lets the user disambiguate.
 */
function matchTag(source: VodSourceDescriptor): VodSourceRowTag | null {
    if (source.matchConfidence !== 'fuzzy') {
        return null;
    }

    return {
        id: 'match',
        tone: 'warn',
        labelKey: VOD_SOURCE_TAG_KEYS.matchByTitle,
        suffix: source.year ? `· ${source.year}` : undefined,
    };
}

/** The provider family shown after a playlist's name. */
export function vodSourcePortalLabel(source: VodSourceDescriptor): string {
    return PORTAL_TYPE_LABELS[source.portalType] ?? source.portalType;
}

/** What is claimed about the copy itself: a doubtful match and its verdict. */
export function vodSourceClaimTags(
    source: VodSourceDescriptor
): VodSourceRowTag[] {
    return [matchTag(source), probeTag(source)].filter(
        (tag): tag is VodSourceRowTag => tag !== null
    );
}

/**
 * Fixed order: quality → codec → container → audio → guesses → probe.
 * The fuzzy-match flag sits just before the probe status so the trailing slot
 * stays the availability one across every row.
 */
export function buildVodSourceTags(
    source: VodSourceDescriptor
): VodSourceRowTag[] {
    return [
        ...metadataTags(source, METADATA_SLOTS),
        ...vodSourceClaimTags(source),
    ];
}

/**
 * Tags for one copy inside an expanded "N versions" group.
 *
 * The parent row already states the primary copy's metadata, so a child row
 * repeating it would bury the one thing the user opened the group to learn:
 * what makes this copy different. Only fields that DIFFER from the primary
 * are kept, plus the fuzzy-match warning and the probe verdict, which are
 * per-copy claims and never redundant. The primary copy itself keeps its
 * quality, so the versions can be compared down one column.
 */
export function buildVodSourceCopyTags(
    source: VodSourceDescriptor,
    primary: VodSourceDescriptor
): VodSourceRowTag[] {
    const slots =
        source.id === primary.id
            ? METADATA_SLOTS.filter((slot) => slot === 'quality')
            : METADATA_SLOTS.filter(
                  (slot) => source[slot]?.value !== primary[slot]?.value
              );

    return [...metadataTags(source, slots), ...vodSourceClaimTags(source)];
}

/**
 * The check chip is offered whenever something is unknown — either the stream
 * was never probed, or a metadata field is missing. It is deliberately a single
 * chip rather than one per gap: the user asks once, and the check fills in what
 * it can. While a probe is in flight the chip stands down for the spinner tag.
 */
export function sourceNeedsCheck(source: VodSourceDescriptor): boolean {
    const status = source.probe.status;

    if (status === 'probing') {
        return false;
    }

    const isUnchecked = isVodSourceUnchecked(source);
    const hasMissingMetadata =
        !source.quality || !source.codec || !source.container || !source.audio;

    return isUnchecked || hasMissingMetadata;
}

/** No verdict yet, or a check that could not tell. */
export function isVodSourceUnchecked(source: VodSourceDescriptor): boolean {
    const status = source.probe.status;
    return status === 'idle' || status === 'unknown';
}

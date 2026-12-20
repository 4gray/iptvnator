import type { ParsedPlaylistItem } from '@iptvnator/shared/interfaces';

export interface M3uHeaderCatchup {
    type?: string;
    source?: string;
    days?: string;
    timeshift?: string;
    tvgRec?: string;
}

const SOURCE_COMPATIBLE_TYPES = new Set(['', 'append', 'default']);

function extractHeaderAttr(raw: string, attr: string): string | undefined {
    const match = raw.match(
        new RegExp(
            `(?:^|[\\s,])${attr}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s,]+))`,
            'i'
        )
    );
    const value = (match?.[2] ?? match?.[3] ?? match?.[4])?.trim();
    return value || undefined;
}

function hasText(value: string | undefined): boolean {
    return Boolean(value && value.trim());
}

function firstText(...values: Array<string | undefined>): string | undefined {
    return values.find(hasText);
}

/**
 * Extracts playlist-level catch-up defaults declared on `#EXTM3U`
 * (`catchup`, `catchup-type`, `catchup-source`, `catchup-days`, `timeshift`,
 * `tvg-rec`). Returns `undefined` when the header declares none.
 */
export function extractM3uHeaderCatchup(
    raw: string | undefined
): M3uHeaderCatchup | undefined {
    if (!raw) {
        return undefined;
    }
    const type =
        extractHeaderAttr(raw, 'catchup') ??
        extractHeaderAttr(raw, 'catchup-type');
    const source = extractHeaderAttr(raw, 'catchup-source');
    const days = extractHeaderAttr(raw, 'catchup-days');
    const timeshift = extractHeaderAttr(raw, 'timeshift');
    const tvgRec = extractHeaderAttr(raw, 'tvg-rec');
    if (!firstText(type, source, days, timeshift, tvgRec)) {
        return undefined;
    }
    return { type, source, days, timeshift, tvgRec };
}

function resolveInheritedSource(
    ownSource: string | undefined,
    ownType: string,
    header: M3uHeaderCatchup
): string | undefined {
    if (hasText(ownSource) || !hasText(header.source)) {
        return ownSource;
    }
    const headerType = (header.type ?? '').trim().toLowerCase();
    const compatible =
        SOURCE_COMPATIBLE_TYPES.has(ownType) || ownType === headerType;
    return compatible ? header.source : ownSource;
}

function resolveInheritedDays(
    item: ParsedPlaylistItem,
    header: M3uHeaderCatchup
): string | undefined {
    const ownDays = item.catchup?.days;
    if (firstText(ownDays, item.timeshift, item.tvg?.rec)) {
        return ownDays;
    }
    return firstText(header.days, header.timeshift, header.tvgRec);
}

/**
 * Merges `#EXTM3U` header catch-up defaults into a parsed item without
 * overwriting channel-level declarations. Channels with `catchup="none"`
 * opt out of header inheritance, and channels that switch to a different
 * stream-only mode (e.g. `shift`) do not inherit an unrelated header template.
 */
export function applyM3uHeaderCatchup<T extends ParsedPlaylistItem>(
    item: T,
    header: M3uHeaderCatchup | undefined
): T {
    if (!header) {
        return item;
    }
    const own = item.catchup ?? {};
    const ownType = (own.type ?? '').trim().toLowerCase();
    if (ownType === 'none') {
        return item;
    }

    const nextType = firstText(own.type, header.type) ?? own.type;
    const nextSource = resolveInheritedSource(own.source, ownType, header);
    const nextDays = resolveInheritedDays(item, header);

    if (
        nextType === own.type &&
        nextSource === own.source &&
        nextDays === own.days
    ) {
        return item;
    }

    const merged: NonNullable<ParsedPlaylistItem['catchup']> = { ...own };
    if (nextType !== undefined) merged.type = nextType;
    if (nextSource !== undefined) merged.source = nextSource;
    if (nextDays !== undefined) merged.days = nextDays;
    return { ...item, catchup: merged };
}

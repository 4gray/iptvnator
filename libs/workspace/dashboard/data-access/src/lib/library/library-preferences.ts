import type {
    LibraryKind,
    LibraryQuality,
    LibrarySort,
} from '@iptvnator/shared/interfaces';

const STORAGE_KEY = 'iptvnator.library';
const KINDS: readonly LibraryKind[] = ['movie', 'series'];
const SORTS: readonly LibrarySort[] = ['new', 'title', 'year', 'rating'];
const QUALITIES: readonly LibraryQuality[] = ['4K', 'FHD', 'HD', 'SD'];

/** What the Library remembers between visits, on this device. */
export interface LibraryPreferences {
    readonly kind: LibraryKind;
    readonly sort: LibrarySort;
    /** "My languages": the language filter the viewer left on. */
    readonly languages: readonly string[];
    readonly quality: LibraryQuality | null;
    /** Sources the viewer switched by hand: playlist id → takes part. */
    readonly sources: Readonly<Record<string, boolean>>;
}

export const DEFAULT_LIBRARY_PREFERENCES: LibraryPreferences = {
    kind: 'movie',
    sort: 'new',
    languages: [],
    quality: null,
    sources: {},
};

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Anything unknown falls back to the default, so an old value never breaks. */
export function normalizeLibraryPreferences(
    value: unknown
): LibraryPreferences {
    const input = isRecord(value) ? value : {};
    const sources: Record<string, boolean> = {};
    if (isRecord(input['sources'])) {
        for (const [id, on] of Object.entries(input['sources'])) {
            if (typeof on === 'boolean') sources[id] = on;
        }
    }
    return {
        kind: KINDS.find((kind) => kind === input['kind']) ?? 'movie',
        sort: SORTS.find((sort) => sort === input['sort']) ?? 'new',
        languages: Array.isArray(input['languages'])
            ? input['languages'].filter(
                  (code): code is string =>
                      typeof code === 'string' && /^[a-z]{2,8}$/.test(code)
              )
            : [],
        quality:
            QUALITIES.find((quality) => quality === input['quality']) ?? null,
        sources,
    };
}

export function readLibraryPreferences(): LibraryPreferences {
    try {
        return normalizeLibraryPreferences(
            JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
        );
    } catch {
        return DEFAULT_LIBRARY_PREFERENCES;
    }
}

export function writeLibraryPreferences(value: LibraryPreferences): void {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    } catch {
        // Private mode or a full store: the choice lasts for this visit.
    }
}

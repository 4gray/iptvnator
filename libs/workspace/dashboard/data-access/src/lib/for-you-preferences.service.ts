import { Injectable, computed, signal } from '@angular/core';
import { activePersonalScope } from '@iptvnator/services/profiles';
import { normalizeTitleKeys } from '@iptvnator/shared/interfaces';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('ForYou');
const STORAGE_PREFIX = 'iptvnator.for-you.v1';
/** Oldest entries fall off, so the stored lists cannot grow without bound. */
const MAX_ENTRIES = 300;

/** A watched title or a recommendation the viewer switched off, by key. */
export interface ForYouEntry {
    readonly key: string;
    /** Display title at the time it was switched off, for the restore list. */
    readonly title: string;
}

interface StoredForYou {
    readonly muted: readonly ForYouEntry[];
    readonly dismissed: readonly ForYouEntry[];
}

const EMPTY: StoredForYou = { muted: [], dismissed: [] };

function parseEntries(value: unknown): ForYouEntry[] {
    if (!Array.isArray(value)) {
        return [];
    }
    return value
        .filter(
            (entry): entry is ForYouEntry =>
                typeof entry?.key === 'string' &&
                entry.key !== '' &&
                typeof entry?.title === 'string'
        )
        .map(({ key, title }) => ({ key, title }))
        .slice(-MAX_ENTRIES);
}

function without(
    entries: readonly ForYouEntry[],
    key: string
): readonly ForYouEntry[] {
    return entries.filter((entry) => entry.key !== key);
}

/**
 * The key a muted watched title is stored under. Built from the type and
 * the normalized title only: the TMDB lookup key of a row changes once a
 * detail view records its TMDB id, and the mute must outlive that.
 */
export function forYouSeedKey(item: { type: string; title: string }): string {
    return `${item.type}:${normalizeTitleKeys(item.title).exact || item.title}`;
}

/**
 * A saved mute keeps the title it was made from, so its key is rebuilt from
 * that title on every read: a mute saved under an older title rule still
 * matches the row after the rule changes.
 */
function rekeyMuted(entries: readonly ForYouEntry[]): ForYouEntry[] {
    const byKey = new Map<string, ForYouEntry>();
    for (const entry of entries) {
        const type = entry.key.slice(0, entry.key.indexOf(':'));
        const key =
            type === 'movie' || type === 'series'
                ? forYouSeedKey({ type, title: entry.title })
                : entry.key;
        byKey.set(key, { key, title: entry.title });
    }
    return [...byKey.values()];
}

/** The key a dismissed recommendation is stored under. */
export function forYouCardKey(card: {
    mediaType: 'movie' | 'tv';
    tmdbId: number;
}): string {
    return `${card.mediaType}:${card.tmdbId}`;
}

/**
 * What the viewer told the recommendations: watched titles that must not
 * count ("muted", keyed by `forYouSeedKey`) and recommendations
 * they are not interested in ("dismissed", keyed by `forYouCardKey`). Kept
 * in this device's local storage, one document per profile; the dashboard
 * rail and the For you page both read it.
 */
@Injectable({ providedIn: 'root' })
export class ForYouPreferencesService {
    private scope = activePersonalScope();
    private readonly stored = signal<StoredForYou>(this.read());

    readonly muted = computed(() => this.stored().muted);
    readonly dismissed = computed(() => this.stored().dismissed);
    readonly mutedKeys = computed(
        () => new Set(this.muted().map((entry) => entry.key))
    );
    readonly dismissedKeys = computed(
        () => new Set(this.dismissed().map((entry) => entry.key))
    );
    /** Changes whenever either list does: a part of the rails' load keys. */
    readonly signature = computed(() =>
        JSON.stringify([[...this.mutedKeys()], [...this.dismissedKeys()]])
    );

    constructor() {
        if (typeof window !== 'undefined') {
            window.addEventListener('iptvnator-profile-switched', () =>
                this.reload()
            );
        }
    }

    /** Re-reads the active profile's document, e.g. after a profile switch. */
    reload(): void {
        this.scope = activePersonalScope();
        this.stored.set(this.read());
    }

    setMuted(entry: ForYouEntry, muted: boolean): void {
        const rest = without(this.muted(), entry.key);
        this.write({
            ...this.stored(),
            muted: muted ? [...rest, entry].slice(-MAX_ENTRIES) : rest,
        });
    }

    /** Switches every given title off at once. */
    muteAll(entries: readonly ForYouEntry[]): void {
        const keys = new Set(entries.map((entry) => entry.key));
        this.write({
            ...this.stored(),
            muted: [
                ...this.muted().filter((entry) => !keys.has(entry.key)),
                ...entries,
            ].slice(-MAX_ENTRIES),
        });
    }

    /** Counts every switched-off title again. */
    unmuteAll(): void {
        this.write({ ...this.stored(), muted: [] });
    }

    dismiss(entry: ForYouEntry): void {
        this.write({
            ...this.stored(),
            dismissed: [...without(this.dismissed(), entry.key), entry].slice(
                -MAX_ENTRIES
            ),
        });
    }

    restore(key: string): void {
        this.write({
            ...this.stored(),
            dismissed: without(this.dismissed(), key),
        });
    }

    restoreAll(): void {
        this.write({ ...this.stored(), dismissed: [] });
    }

    private storageKey(): string {
        return `${STORAGE_PREFIX}.${this.scope}`;
    }

    private read(): StoredForYou {
        try {
            const raw = localStorage.getItem(this.storageKey());
            if (!raw) {
                return EMPTY;
            }
            const parsed = JSON.parse(raw) as Partial<StoredForYou> | null;
            return {
                muted: rekeyMuted(parseEntries(parsed?.muted)),
                dismissed: parseEntries(parsed?.dismissed),
            };
        } catch (error) {
            logger.warn('Stored For you preferences could not be read', error);
            return EMPTY;
        }
    }

    private write(next: StoredForYou): void {
        // The profile can change without this service being told first.
        if (this.scope !== activePersonalScope()) {
            this.reload();
            return;
        }
        this.stored.set(next);
        try {
            localStorage.setItem(this.storageKey(), JSON.stringify(next));
        } catch (error) {
            logger.warn('For you preferences could not be saved', error);
        }
    }
}

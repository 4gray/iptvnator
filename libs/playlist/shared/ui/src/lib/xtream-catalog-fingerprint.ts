import type { DatabaseService } from '@iptvnator/services';
import {
    xtreamCatalogFingerprintKey,
    type XtreamContentType,
} from '@iptvnator/shared/interfaces';

/**
 * Kill switch: `off` replaces the saved catalog on every refresh, also when
 * the source returned the same answer. Registered, remove by 0.29.
 */
const SKIP_UNCHANGED_KILL_SWITCH = 'iptvnator.xtreamRefreshSkipUnchanged';

/** Bump when the rows written from one provider answer change. */
// v2: movie and series rows store the provider's genre (#2560).
// v3: movie rows store the provider's TMDB id.
const FINGERPRINT_VERSION = 'v3';

export interface XtreamCatalogAnswer {
    type: XtreamContentType;
    categories: unknown[];
    content: unknown[];
}

type FingerprintDatabase = Pick<
    DatabaseService,
    | 'getXtreamImportStatus'
    | 'hasXtreamContent'
    | 'readAppState'
    | 'setAppState'
>;

function skipsUnchanged(): boolean {
    try {
        return localStorage.getItem(SKIP_UNCHANGED_KILL_SWITCH) !== 'off';
    } catch {
        return true;
    }
}

/** SHA-256 of the answer as the provider sent it; `null` without WebCrypto. */
async function fingerprint(
    answer: XtreamCatalogAnswer
): Promise<string | null> {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle || typeof TextEncoder === 'undefined') return null;
    const bytes = new TextEncoder().encode(
        JSON.stringify([answer.categories, answer.content])
    );
    const digest = new Uint8Array(await subtle.digest('SHA-256', bytes));
    let hex = '';
    for (const byte of digest) hex += byte.toString(16).padStart(2, '0');
    return `${FINGERPRINT_VERSION}:${hex}`;
}

/**
 * Remembers what a refresh downloaded so the next one can tell that the
 * source returned the same catalog and leave the saved rows alone.
 */
export class XtreamCatalogFingerprints {
    private readonly computed = new Map<XtreamContentType, string>();

    constructor(
        private readonly database: FingerprintDatabase,
        private readonly playlistId: string
    ) {}

    /**
     * True only when every answer equals the one its saved catalog was
     * written from. Anything uncertain (no stored value, an unfinished
     * import, missing rows, a failed read) counts as changed.
     */
    async isUnchanged(answers: XtreamCatalogAnswer[]): Promise<boolean> {
        if (!skipsUnchanged()) return false;
        try {
            let unchanged = answers.length > 0;
            for (const answer of answers) {
                const value = await fingerprint(answer);
                if (!value) return false;
                this.computed.set(answer.type, value);
                unchanged &&= await this.matchesSaved(answer, value);
            }
            return unchanged;
        } catch {
            this.computed.clear();
            return false;
        }
    }

    /** After a finished replacement: the saved rows match these answers. */
    async store(): Promise<void> {
        for (const [type, value] of this.computed)
            await this.database.setAppState(
                xtreamCatalogFingerprintKey(this.playlistId, type),
                value
            );
    }

    private async matchesSaved(
        answer: XtreamCatalogAnswer,
        value: string
    ): Promise<boolean> {
        const { database, playlistId } = this;
        const stored = await database.readAppState(
            xtreamCatalogFingerprintKey(playlistId, answer.type)
        );
        return (
            stored?.value === value &&
            (await database.getXtreamImportStatus(playlistId, answer.type)) ===
                'completed' &&
            (!answer.content.length ||
                (await database.hasXtreamContent(playlistId, answer.type)))
        );
    }
}

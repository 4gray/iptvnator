import {
    XTREAM_ATTRIBUTION_PHASE as PHASE,
    XTREAM_PHASE_SEMANTIC_TYPE as SEMANTIC,
    type XtreamPhaseSemanticType,
} from './xtream-phase-inventory';
import type { XtreamTopologyPhaseSpan } from './xtream-phase-topology';

/**
 * The renderer stamps store phases, main and its workers stamp the rest. Their
 * clocks differ slightly (0.036 ms observed), so a store phase may appear to
 * precede the read it follows by less than this.
 */
const STORE_CLOCK_SKEW_TOLERANCE_MS = 1;

/** In catalog order: the section the source opens on (VOD) comes first. */
const SECTIONS = [
    {
        categories: SEMANTIC.VOD_CATEGORIES,
        content: SEMANTIC.VOD_CONTENT,
        storePhase: PHASE.STORE_PUBLISH_VOD,
    },
    {
        categories: SEMANTIC.LIVE_CATEGORIES,
        content: SEMANTIC.LIVE_CONTENT,
        storePhase: PHASE.STORE_PUBLISH_LIVE,
    },
    {
        categories: SEMANTIC.SERIES_CATEGORIES,
        content: SEMANTIC.SERIES_CONTENT,
        storePhase: PHASE.STORE_PUBLISH_SERIES,
    },
] as const;

/**
 * The refresh downloads every section, then deletes and saves, and only then
 * opens the source, which reads the new catalog from SQLite once.
 */
export function assertXtreamInPlaceRefreshTopology(
    spans: readonly XtreamTopologyPhaseSpan[]
): void {
    const one = (
        phase: string,
        semanticType: XtreamPhaseSemanticType | null = null
    ): XtreamTopologyPhaseSpan => {
        const matches = spans.filter(
            (span) => span.phase === phase && span.semanticType === semanticType
        );
        const match = matches[0];
        if (matches.length !== 1 || !match) invalid();
        return match;
    };

    // Categories and content of a section are requested together.
    let downloadedEpochMs = Number.NEGATIVE_INFINITY;
    for (const { categories, content } of SECTIONS) {
        const requests = [categories, content].map((type) => ({
            network: one(PHASE.NETWORK_TOTAL, type),
            response: one(PHASE.RESPONSE_READY, type),
        }));
        for (const { network, response } of requests) {
            if (network.startEpochMs < downloadedEpochMs) invalid();
            ordered(network, response);
        }
        downloadedEpochMs = Math.max(
            ...requests.map(({ response }) => response.endEpochMs)
        );
    }

    const collect = one(PHASE.SQLITE_XTREAM_DELETE_COLLECT_USER_DATA);
    let saved = one(PHASE.SQLITE_XTREAM_DELETE_WRITE_TRANSACTIONS);
    if (collect.startEpochMs < downloadedEpochMs) invalid();
    ordered(collect, saved);
    for (const { categories, content } of SECTIONS) {
        const contentWrite = one(
            PHASE.SQLITE_CONTENT_WRITE_TRANSACTIONS,
            content
        );
        ordered(
            saved,
            one(PHASE.NORMALIZE_CATEGORIES, categories),
            one(PHASE.SQLITE_CATEGORIES_WRITE_TRANSACTIONS, categories),
            one(PHASE.SQLITE_CONTENT_CATEGORY_MAP_READ, content),
            one(PHASE.NORMALIZE_CONTENT, content),
            contentWrite
        );
        saved = contentWrite;
    }

    ordered(saved, one(PHASE.SQLITE_GENERIC_READ));
    ordered(saved, one(PHASE.SERIALIZE_PLAYLIST));
    const account = one(PHASE.RESPONSE_READY, SEMANTIC.ACCOUNT);
    ordered(saved, one(PHASE.NETWORK_TOTAL, SEMANTIC.ACCOUNT), account);
    let published = one(PHASE.STORE_PUBLISH_CATEGORIES);
    for (const { categories } of SECTIONS) {
        ordered(
            account,
            one(PHASE.SQLITE_CATEGORIES_READ, categories),
            published
        );
    }
    for (const { content, storePhase } of SECTIONS) {
        const store = one(storePhase, content);
        ordered(published, one(PHASE.SQLITE_CONTENT_READ, content), store);
        published = store;
    }
    const terminal = one(PHASE.STORE_IMPORT_TERMINAL);
    if (
        spans.some(
            (span) =>
                span !== terminal && span.endEpochMs > terminal.startEpochMs
        )
    ) {
        invalid();
    }
}

function ordered(...spans: readonly XtreamTopologyPhaseSpan[]): void {
    spans.reduce((previous, next) => {
        const overlapMs = previous.endEpochMs - next.startEpochMs;
        const crossesClocks = isStorePhase(previous) !== isStorePhase(next);
        if (
            overlapMs > 0 &&
            (!crossesClocks || overlapMs >= STORE_CLOCK_SKEW_TOLERANCE_MS)
        ) {
            invalid();
        }
        return next;
    });
}

function isStorePhase({ phase }: XtreamTopologyPhaseSpan): boolean {
    return phase.startsWith('store.');
}

function invalid(): never {
    throw new Error('invalid in-place refresh phase topology');
}

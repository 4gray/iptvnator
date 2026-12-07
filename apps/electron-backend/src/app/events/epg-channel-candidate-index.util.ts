import type { EpgChannelMetadata } from '@iptvnator/shared/interfaces';

export type EpgChannelCandidate = EpgChannelMetadata & { active?: number };

/**
 * Lookup tables over the EPG channel candidates of one batch. Built once per
 * candidate list, so resolving N requested channel keys costs
 * O(N + candidates) instead of scanning every candidate for every key — the
 * scan made a 90k-channel playlist block the main process for minutes.
 *
 * ID keys keep the first candidate. Name keys prefer active channels and
 * keep the first candidate when their activity matches.
 */
export interface EpgChannelCandidateIndex {
    readonly byId: ReadonlyMap<string, EpgChannelCandidate>;
    readonly byLowerId: ReadonlyMap<string, EpgChannelCandidate>;
    readonly byDisplayName: ReadonlyMap<string, EpgChannelCandidate>;
    readonly byLowerDisplayName: ReadonlyMap<string, EpgChannelCandidate>;
}

export function indexEpgChannelCandidates(
    candidates: readonly EpgChannelCandidate[]
): EpgChannelCandidateIndex {
    const byId = new Map<string, EpgChannelCandidate>();
    const byLowerId = new Map<string, EpgChannelCandidate>();
    const byDisplayName = new Map<string, EpgChannelCandidate>();
    const byLowerDisplayName = new Map<string, EpgChannelCandidate>();

    for (const candidate of candidates) {
        const { id, displayName } = candidate;
        const lowerDisplayName = displayName.toLowerCase();
        keepFirst(byId, id, candidate);
        keepFirst(byLowerId, id.toLowerCase(), candidate);
        byDisplayName.set(
            displayName,
            preferActive(byDisplayName.get(displayName), candidate)
        );
        byLowerDisplayName.set(
            lowerDisplayName,
            preferActive(byLowerDisplayName.get(lowerDisplayName), candidate)
        );
    }

    return { byId, byLowerId, byDisplayName, byLowerDisplayName };
}

/**
 * IDs retain precedence over display names. Name matches prefer active
 * channels, then exact spelling. Folding uses full-Unicode `toLowerCase()`.
 */
export function resolveEpgChannelCandidate(
    index: EpgChannelCandidateIndex,
    channelId: string
): EpgChannelCandidate | null {
    const lowerChannelId = channelId.toLowerCase();
    const exactName = index.byDisplayName.get(channelId);
    const foldedName = index.byLowerDisplayName.get(lowerChannelId);
    return (
        index.byId.get(channelId) ??
        index.byLowerId.get(lowerChannelId) ??
        (foldedName ? preferActive(exactName, foldedName) : exactName) ??
        null
    );
}

function preferActive(
    preferred: EpgChannelCandidate | undefined,
    fallback: EpgChannelCandidate
): EpgChannelCandidate {
    if (!preferred || (preferred.active === 0 && fallback.active !== 0))
        return fallback;
    return preferred;
}

function keepFirst(
    map: Map<string, EpgChannelCandidate>,
    key: string,
    candidate: EpgChannelCandidate
): void {
    if (!map.has(key)) {
        map.set(key, candidate);
    }
}

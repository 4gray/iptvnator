import { tvStorageKey } from '@iptvnator/tv/util';
import { tvLog } from './tv-log';

type ResumePhase =
    | 'prepare-start'
    | 'prepare-ineligible'
    | 'eligibility-count'
    | 'eligibility-failed'
    | 'selection-receipt'
    | 'selection-no-receipt'
    | 'claim-wait-metadata'
    | 'claim-miss'
    | 'claim-page'
    | 'source-verified'
    | 'transport-page'
    | 'transport-failed'
    | 'artwork-ready'
    | 'selected-fallback'
    | 'preview-published'
    | 'first-row-ready';

/** Opt-in diagnostics: only fixed phase labels and bounded non-identifying counts. */
export function resumePrefetchTrace(
    phase: ResumePhase,
    count?: number,
    artwork?: number
) {
    try {
        if (!resumePrefetchTracing()) return;
        const numeric = (n?: number) =>
            Number.isSafeInteger(n) && n! >= 0 ? String(n) : '-';
        tvLog().info(
            'resume-prefetch',
            `${phase} count=${numeric(count)} art=${numeric(artwork)}`
        );
    } catch {
        /* no persistent or available diagnostic storage */
    }
}

export function resumePrefetchTracing() {
    try {
        return (
            typeof window !== 'undefined' &&
            window.localStorage.getItem(
                tvStorageKey('iptvnator.tv.traceResumePrefetch')
            ) === '1'
        );
    } catch {
        return false;
    }
}

import type { SourceSignalKind } from '@iptvnator/portal/shared/ui';
import type { XtreamContentInitBlockReason } from '@iptvnator/portal/xtream/data-access';

/**
 * Which broken picture a blocked Xtream source shows. A cancelled import and
 * a catalog over the self-hosted server's limit are not the source failing,
 * so they keep the plain state view (null).
 */
export function xtreamBlockSignal(
    reason: XtreamContentInitBlockReason | 'error' | null
): SourceSignalKind | null {
    switch (reason) {
        case 'unavailable':
            return 'no-signal';
        case 'expired':
            return 'off-air';
        case 'inactive':
            return 'scrambled';
        case 'error':
            return 'interference';
        default:
            return null;
    }
}

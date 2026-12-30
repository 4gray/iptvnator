import { capturePersonalScopeGuard } from '@iptvnator/services/profiles/active-scope';
import {
    sourceConnection,
    sourceVerificationEpoch,
} from '@iptvnator/services/source-sync/connection';

export function captureCategoryOwnerGuard(signal?: AbortSignal): () => void {
    const requireScope = capturePersonalScopeGuard();
    const connection = sourceConnection();
    const epoch = sourceVerificationEpoch();
    return () => {
        signal?.throwIfAborted();
        requireScope();
        if (
            connection !== sourceConnection() ||
            epoch !== sourceVerificationEpoch()
        )
            throw new Error('Linked category source changed');
    };
}

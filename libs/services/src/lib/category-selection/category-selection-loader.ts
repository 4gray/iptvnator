import {
    sourceConnection,
    sourceVerificationEpoch,
} from '../source-sync/source-connection';

/** Gate the async chunk on a verified source connection, and never fall back to
 * standalone browsing when that connection changes while the runtime loads. */
export async function loadCategorySelectionRuntime() {
    const connection = sourceConnection();
    if (!connection) return undefined;
    const epoch = sourceVerificationEpoch();
    const runtime = await import('./category-selection-runtime');
    if (
        connection !== sourceConnection() ||
        epoch !== sourceVerificationEpoch()
    ) {
        throw new Error('Category selection owner changed');
    }
    return runtime;
}

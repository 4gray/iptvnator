/**
 * Kill switch for the large-batch EPG fast paths (mapping probe, empty-table
 * short-circuit, and single-scan candidate lookup). Set to `1` to restore the
 * previous chunked IN queries. Remove within two releases once proven in prod.
 */
export const EPG_BATCH_FAST_PATH_DISABLE_ENV =
    'IPTVNATOR_DISABLE_EPG_BATCH_FAST_PATH';

export function isEpgBatchFastPathEnabled(): boolean {
    return process.env[EPG_BATCH_FAST_PATH_DISABLE_ENV] !== '1';
}

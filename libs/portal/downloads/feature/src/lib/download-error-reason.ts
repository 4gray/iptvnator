/**
 * Translation key for a failed transfer's stored `errorMessage`.
 *
 * The backend persists the failure's own text (a system error, a file path,
 * an HTTP status), which is neither translated nor safe to show. Rows show a
 * reason instead; the raw text stays searchable through the view model.
 */
export type DownloadErrorReason =
    | 'NETWORK'
    | 'RESTART'
    | 'STORAGE'
    | 'SOURCE'
    | 'GENERIC';

const NETWORK_PATTERN =
    /DOWNLOAD_NETWORK_INTERRUPTED|E(?:CONNRESET|CONNREFUSED|CONNABORTED|TIMEDOUT|HOSTUNREACH|NETUNREACH|NOTFOUND|AI_AGAIN|PIPE)\b|ERR_HTTP2_STREAM|ERR_STREAM_PREMATURE_CLOSE|socket hang up|timeout/i;
const RESTART_PATTERN = /application restart/i;
// Not "free-space": the archive messages name it next to size limits and
// interrupted streams, so it does not point at the disk.
const STORAGE_PATTERN = /\bE(?:NOSPC|ACCES|PERM|ROFS|DQUOT)\b|disk space/i;
const SOURCE_PATTERN = /status code \d{3}|Unsupported download media type/i;

export function downloadErrorReason(
    errorMessage: string | undefined | null
): DownloadErrorReason | null {
    const message = errorMessage?.trim();
    if (!message) return null;
    if (RESTART_PATTERN.test(message)) return 'RESTART';
    if (NETWORK_PATTERN.test(message)) return 'NETWORK';
    if (STORAGE_PATTERN.test(message)) return 'STORAGE';
    if (SOURCE_PATTERN.test(message)) return 'SOURCE';
    return 'GENERIC';
}

export function downloadErrorReasonKey(
    errorMessage: string | undefined | null
): string | null {
    const reason = downloadErrorReason(errorMessage);
    return reason ? `DOWNLOADS.ERROR_REASON.${reason}` : null;
}

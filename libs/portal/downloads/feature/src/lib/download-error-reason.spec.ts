import {
    downloadErrorReason,
    downloadErrorReasonKey,
} from './download-error-reason';

describe('downloadErrorReason', () => {
    it.each([
        [
            'DOWNLOAD_NETWORK_INTERRUPTED (ECONNRESET): Retry to continue from the saved partial file',
            'NETWORK',
        ],
        ['connect ETIMEDOUT 192.0.2.10:80', 'NETWORK'],
        ['Download interrupted by application restart', 'RESTART'],
        [
            "ENOSPC: no space left on device, write '/fictional/Movies/a.mkv'",
            'STORAGE',
        ],
        ["EACCES: permission denied, open '/fictional/a.part'", 'STORAGE'],
        ['Archive download exceeds the size or free-space limit', 'GENERIC'],
        [
            'Archive download failed: the stream was interrupted, expired, exceeded the size or free-space limit, or is not a complete TS response. Retry starts from the beginning.',
            'GENERIC',
        ],
        ['Not enough disk space for this download', 'STORAGE'],
        ['Request failed with status code 403', 'SOURCE'],
        ['Unsupported download media type', 'SOURCE'],
        ['Archive partial changed before promotion', 'GENERIC'],
    ])('maps %p to %p', (message, reason) => {
        expect(downloadErrorReason(message)).toBe(reason);
    });

    it('returns no reason for an empty message', () => {
        expect(downloadErrorReason(undefined)).toBeNull();
        expect(downloadErrorReason('   ')).toBeNull();
        expect(downloadErrorReasonKey(null)).toBeNull();
    });

    it('builds the translation key', () => {
        expect(downloadErrorReasonKey('socket hang up')).toBe(
            'DOWNLOADS.ERROR_REASON.NETWORK'
        );
    });
});

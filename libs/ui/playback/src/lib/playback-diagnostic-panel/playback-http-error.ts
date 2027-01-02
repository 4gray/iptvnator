/** Localized explanations for confirmed stream responses only. */
export function playbackHttpErrorKey(
    status: number | undefined
): string | undefined {
    if (
        status === undefined ||
        !Number.isInteger(status) ||
        status < 400 ||
        status > 599
    ) {
        return undefined;
    }
    switch (status) {
        case 401:
        case 403:
            return 'PLAYBACK_DIAGNOSTICS.HTTP_DENIED';
        case 404:
        case 410:
            return 'PLAYBACK_DIAGNOSTICS.HTTP_NOT_FOUND';
        case 429:
            return 'PLAYBACK_DIAGNOSTICS.HTTP_RATE_LIMIT';
        case 511:
            return 'PLAYBACK_DIAGNOSTICS.HTTP_NETWORK_AUTH';
        default:
            return status >= 500
                ? 'PLAYBACK_DIAGNOSTICS.HTTP_SERVER'
                : 'PLAYBACK_DIAGNOSTICS.HTTP_REJECTED';
    }
}

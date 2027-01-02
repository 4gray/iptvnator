export class LibraryError extends Error {
    constructor(
        message: string,
        readonly status?: number
    ) {
        super(message);
    }
}
/** Only a positively classified transport failure may retain verified
 * category preferences. Identity, authorization and invalid replies never do. */
export class LibraryTransportError extends LibraryError {}
class InvalidCatalogueError extends LibraryError {}
export function isTransientLibraryError(error: unknown): boolean {
    return (
        error instanceof LibraryTransportError ||
        (error instanceof LibraryError &&
            !(error instanceof InvalidCatalogueError) &&
            [502, 503, 504].includes(error.status ?? 0))
    );
}
export async function libraryResponseError(path: string, response: Response) {
    const { status } = response;
    // The catalogue route uses 502 for both an outage and an invalid index.
    // Never propagate provider diagnostics or change other endpoints' errors.
    if (status === 502 && /^\/playlists\/[^/?]+\/catalog\?/.test(path)) {
        const body: { code?: unknown } | undefined = await response
            .json()
            .catch(() => undefined);
        if (body?.code === 'invalid_catalogue')
            return new InvalidCatalogueError(
                'The server returned an invalid catalogue.',
                status
            );
    }
    return new LibraryError(
        status === 401
            ? 'Server access denied. Check the library access token.'
            : status === 412
              ? 'This source already exists. Refresh the library before trying again.'
              : 'The server library request failed. Your saved library is unchanged.',
        status
    );
}

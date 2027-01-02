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
export function isTransientLibraryError(error: unknown): boolean {
    return (
        error instanceof LibraryTransportError ||
        (error instanceof LibraryError &&
            [502, 503, 504].includes(error.status ?? 0))
    );
}
export function libraryErrorForStatus(status: number) {
    return new LibraryError(
        status === 401
            ? 'Server access denied. Check the library access token.'
            : status === 412
              ? 'This source already exists. Refresh the library before trying again.'
              : 'The server library request failed. Your saved library is unchanged.',
        status
    );
}

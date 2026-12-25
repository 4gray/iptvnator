export class LibraryError extends Error {
    constructor(
        message: string,
        readonly status?: number
    ) {
        super(message);
    }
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

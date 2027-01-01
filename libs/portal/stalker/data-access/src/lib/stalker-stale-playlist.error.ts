export class StalkerStalePlaylistError extends Error {
    constructor() {
        super('Stale Stalker playlist configuration');
    }
}

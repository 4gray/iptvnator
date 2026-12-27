export class EpgImportCancelledError extends Error {
    constructor() {
        super('EPG import cancelled');
        this.name = 'EpgImportCancelledError';
    }
}

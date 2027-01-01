import { DatabaseWorkerClient } from './database-worker-client';

/**
 * A second read-only worker for short guide lookups ("now playing"), so they
 * never queue behind a programme search scanning the whole guide.
 */
export const epgReadWorkerClient = new DatabaseWorkerClient(
    undefined,
    'epg-search'
);

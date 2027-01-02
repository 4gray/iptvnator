import type { Source } from '@iptvnator/tv/util';
import { LibraryError } from './library-error';
import { sameLibrarySource } from './library-sources';

/** Validate upload identity before any server write. */
export function findLibraryUploadMatch(sources: Source[], source: Source) {
    // Existing server data wins; never overwrite a library, favorites or history.
    const match = sources.find(
        (s) =>
            sameLibrarySource(s, source) ||
            (s.libraryId === source.id &&
                source.m3uItems !== undefined &&
                JSON.stringify(s.m3uItems) === JSON.stringify(source.m3uItems))
    );
    if (!match && sources.some((s) => s.libraryId === source.id))
        throw new LibraryError(
            'A different server source already uses this ID. No source was overwritten.'
        );
    return match;
}

import type BetterSqlite3 from 'better-sqlite3';
import type { LibraryRequest } from '@iptvnator/shared/interfaces';
import { LibraryIndexBuilder } from './library-index.build';
import {
    countLibraryTitles,
    getLibraryCopies,
    getLibraryFacets,
} from './library-index.facets';
import { getLibraryPage } from './library-index.read';
import { dropLibraryIndex } from './library-index.schema';

/** One builder per worker: it carries the source being written. */
let builder = new LibraryIndexBuilder();

/** `DB_LIBRARY`: every request of the Library lab. */
export function libraryOperation(
    sqlite: BetterSqlite3.Database,
    request: LibraryRequest
): unknown {
    switch (request?.action) {
        case 'sync':
            return builder.step(
                sqlite,
                Math.max(0, Number(request.cursor) || 0)
            );
        case 'page':
            return getLibraryPage(
                sqlite,
                request.filter,
                request.sort,
                request.limit,
                request.cursor
            );
        case 'count':
            return countLibraryTitles(sqlite, request.filter);
        case 'facets':
            return getLibraryFacets(sqlite, request.filter);
        case 'copies':
            return getLibraryCopies(sqlite, request.key, request.filter);
        case 'drop':
            builder = new LibraryIndexBuilder();
            dropLibraryIndex(sqlite);
            return true;
        default:
            return null;
    }
}

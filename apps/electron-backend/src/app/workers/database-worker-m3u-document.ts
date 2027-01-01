/**
 * The database worker's operations on one M3U playlist document that do
 * not carry its channels. Kept out of `executeRequest`, which only shrinks.
 */
import {
    getM3uDocumentMeta,
    saveM3uDocumentMeta,
} from '../database/operations/m3u-document-meta.operations';
import { mutateM3uFavorites } from '../database/operations/m3u-favorites.operations';
import { touchM3uHistory } from '../database/operations/m3u-history.operations';

const M3U_DOCUMENT_OPERATIONS = {
    DB_MUTATE_M3U_FAVORITES: (
        db: Parameters<typeof mutateM3uFavorites>[0],
        payload: { playlistId: string; mutation: unknown }
    ) => mutateM3uFavorites(db, payload.playlistId, payload.mutation),
    DB_TOUCH_M3U_HISTORY: (
        db: Parameters<typeof touchM3uHistory>[0],
        payload: { playlistId: string; item: unknown }
    ) => touchM3uHistory(db, payload.playlistId, payload.item),
    DB_GET_M3U_DOCUMENT_META: (
        db: Parameters<typeof getM3uDocumentMeta>[0],
        payload: { playlistId: string }
    ) => getM3uDocumentMeta(db, payload.playlistId),
    DB_SAVE_M3U_DOCUMENT_META: (
        db: Parameters<typeof saveM3uDocumentMeta>[0],
        payload: { playlist: Record<string, unknown> }
    ) => saveM3uDocumentMeta(db, payload.playlist),
};

export type M3uDocumentOperation = keyof typeof M3U_DOCUMENT_OPERATIONS;

export function isM3uDocumentOperation(
    operation: string
): operation is M3uDocumentOperation {
    return Object.prototype.hasOwnProperty.call(
        M3U_DOCUMENT_OPERATIONS,
        operation
    );
}

export function executeM3uDocumentOperation(
    db: Parameters<typeof mutateM3uFavorites>[0],
    operation: M3uDocumentOperation,
    payload: unknown
): unknown {
    return M3U_DOCUMENT_OPERATIONS[operation](db, payload as never);
}

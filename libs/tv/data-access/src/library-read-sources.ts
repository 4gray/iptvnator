import type { Playlist } from '@iptvnator/shared/interfaces';
import type { Source } from '@iptvnator/tv/util';
import { LibraryError } from './library-error';
import { librarySource } from './library-sources';

export async function readLibrarySources(
    documents: unknown,
    instanceId: string,
    remoteBrowsing: boolean,
    loadDocument: (id: string) => Promise<Playlist>
) {
    if (!Array.isArray(documents))
        throw new LibraryError(
            'Invalid server library response. Saved sources are unchanged.'
        );
    const ids = new Set<string>();
    const sources: Source[] = [];
    for (let document of documents as Playlist[]) {
        if (
            !document ||
            typeof document._id !== 'string' ||
            ids.has(document._id)
        )
            throw new LibraryError(
                'Invalid source identities in the server library.'
            );
        ids.add(document._id);
        // File/pasted M3Us need their stored payload; URL M3Us use the provider parser.
        if (!document.serverUrl && !document.macAddress && !document.url)
            document = await loadDocument(document._id);
        try {
            const source = librarySource(document, instanceId);
            sources.push(
                remoteBrowsing && source.provider === 'xtream'
                    ? { ...source, searchBrowsing: 'server' }
                    : source
            );
        } catch {
            throw new LibraryError(
                'A server source is incomplete or unsupported. Saved sources are unchanged.'
            );
        }
    }
    return sources;
}

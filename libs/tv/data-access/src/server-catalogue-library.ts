import { librarySource } from './library-sources';
import {
    XTREAM_CATALOGUE_CAPABILITY,
    type XtreamCatalogueQuery,
    type Playlist,
} from '@iptvnator/shared/interfaces';
import { ServerLibrary } from './library';

export class ServerCatalogueLibrary extends ServerLibrary {
    supportsCatalogue(signal: AbortSignal) {
        return this.supports(XTREAM_CATALOGUE_CAPABILITY, signal);
    }
    async catalogueSource(sourceId: string, signal: AbortSignal) {
        let etag: string | null = null;
        const document = await this.profileRequest(
            '/playlists/' + encodeURIComponent(sourceId),
            signal,
            {
                readEtag: (value) => {
                    etag = value;
                },
            }
        );
        if (!etag || !/^"[\x21\x23-\x7e]{1,510}"$/.test(etag))
            throw new Error('Server catalogue source revision unavailable.');
        return {
            source: librarySource(document as Playlist, this.expectedInstance),
            etag,
        };
    }
    catalogue(
        sourceId: string,
        query: XtreamCatalogueQuery,
        etag: string,
        signal: AbortSignal
    ) {
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries(query)) {
            if (key !== 'refresh' || value)
                params.set(
                    key,
                    key === 'refresh'
                        ? '1'
                        : key === 'ids'
                          ? JSON.stringify(value)
                          : String(value)
                );
        }
        return this.profileRequest(
            '/playlists/' + encodeURIComponent(sourceId) + '/catalog?' + params,
            signal,
            { headers: { 'If-Match': etag } },
            false,
            310000
        );
    }
}

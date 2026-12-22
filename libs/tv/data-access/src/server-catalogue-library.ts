import {
    XTREAM_CATALOGUE_CAPABILITY,
    type XtreamCatalogueQuery,
} from '@iptvnator/shared/interfaces';
import { ServerLibrary } from './library';

export class ServerCatalogueLibrary extends ServerLibrary {
    supportsCatalogue(signal: AbortSignal) {
        return this.supportsCapability(XTREAM_CATALOGUE_CAPABILITY, signal);
    }
    catalogue(
        sourceId: string,
        query: XtreamCatalogueQuery,
        signal: AbortSignal
    ) {
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries(query)) {
            if (key !== 'refresh' || value)
                params.set(key, key === 'refresh' ? '1' : String(value));
        }
        return this.profileRequest(
            '/playlists/' + encodeURIComponent(sourceId) + '/catalog?' + params,
            signal,
            {},
            false,
            310000
        );
    }
}

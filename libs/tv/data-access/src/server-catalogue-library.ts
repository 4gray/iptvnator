import { librarySource } from './library-sources';
import {
    XTREAM_CATALOGUE_CAPABILITY,
    CATEGORY_SELECTION_CATALOGUE_CAPABILITY,
    XTREAM_CATALOGUE_WARM_ARTWORK_CAPABILITY,
    type XtreamCatalogueQuery,
    type Playlist,
} from '@iptvnator/shared/interfaces';
import { tvLibraryReadOptimizations } from './library-read-optimizations';
import { ServerLibrary } from './library';

const LINKED_PROVIDER_META_CAPABILITY = 'xtream-linked-provider-meta-v1';
export class ServerCatalogueLibrary extends ServerLibrary {
    private readonly optimized = tvLibraryReadOptimizations();

    // The native service rechecks identity and capabilities before every read.
    // Browser and Tizen must inspect the public instance even on a cache hit.
    canReuseNativeMetadata() {
        return this.optimized && this.canUseNativeTransport();
    }

    supportsProviderMetadata(signal: AbortSignal) {
        return this.supports(LINKED_PROVIDER_META_CAPABILITY, signal);
    }

    async providerMetadata(
        sourceId: string,
        action: string,
        mediaId: string | undefined,
        etag: string,
        signal: AbortSignal
    ) {
        // Chromium 53 only accepts a query string, not a record initializer.
        const query = new URLSearchParams();
        query.set('action', action);
        if (mediaId !== undefined) query.set('mediaId', mediaId);
        const result = (await this.profileRequest(
            '/playlists/' +
                encodeURIComponent(sourceId) +
                '/provider-meta?' +
                query,
            signal,
            { headers: { 'If-Match': etag } },
            false,
            35000
        )) as { action?: unknown; payload?: unknown };
        if (!result || result.action !== action || !('payload' in result))
            throw new Error('Invalid provider metadata response.');
        return result.payload;
    }

    async catalogueAuthority(signal: AbortSignal) {
        this.requireProfileRequest(signal);
        const info = await this.inspect(signal, true);
        this.requireProfileRequest(signal);
        const capabilities: string[] = Array.isArray(info.capabilities)
            ? info.capabilities
            : [];
        return {
            catalogue: capabilities.includes(XTREAM_CATALOGUE_CAPABILITY),
            metadata:
                this.optimized &&
                capabilities.includes(LINKED_PROVIDER_META_CAPABILITY),
            fenced:
                this.optimized &&
                this.canUseNativeTransport() &&
                capabilities.includes('xtream-catalogue-fenced-v1'),
            categorySelection: capabilities.includes(
                CATEGORY_SELECTION_CATALOGUE_CAPABILITY
            ),
        };
    }
    supportsWarmArtwork(signal: AbortSignal) {
        return (
            this.optimized &&
            this.supports(XTREAM_CATALOGUE_WARM_ARTWORK_CAPABILITY, signal)
        );
    }
    supportsCatalogue(signal: AbortSignal) {
        return this.supports(XTREAM_CATALOGUE_CAPABILITY, signal);
    }
    supportsCategorySelectionCatalogue(signal: AbortSignal) {
        return this.supports(CATEGORY_SELECTION_CATALOGUE_CAPABILITY, signal);
    }
    async catalogueSource(
        sourceId: string,
        signal: AbortSignal,
        coalesceRead = false
    ) {
        let etag: string | null = null;
        const document = await this.profileRequest(
            '/playlists/' + encodeURIComponent(sourceId),
            signal,
            {
                coalesceRead,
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
        signal: AbortSignal,
        requireCatalogueFence = false
    ) {
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries(query)) {
            if (key !== 'refresh' || value)
                params.set(
                    key,
                    key === 'refresh' || key === 'cacheOnly'
                        ? '1'
                        : key === 'ids'
                          ? JSON.stringify(value)
                          : String(value)
                );
        }
        return this.profileRequest(
            '/playlists/' + encodeURIComponent(sourceId) + '/catalog?' + params,
            signal,
            { headers: { 'If-Match': etag }, requireCatalogueFence },
            false,
            310000
        );
    }
}

import type { LibrarySettings, Source } from '@iptvnator/tv/util';
import {
    ProviderUnavailableError,
    type ProviderGateway,
    type ProviderRoute,
} from './gateway';
import { ServerCatalogueLibrary } from './server-catalogue-library';
import {
    verifyAccount,
    verifyCatalogueSource,
} from './server-catalog-provider';
import { ProviderTransport } from './transport';
import { nativeLinkedProviderMeta } from './native-linked-provider';
import { needsNativePairing } from './native-pairing';
import { hasLunaBus } from './luna';

const unavailable = () =>
    new ProviderUnavailableError(
        'The linked server source has changed or is unavailable. Reconnect the library or choose Use this TV in Settings.',
        false
    );

function checkCancellation(signal: AbortSignal) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
}

function matchesSelectedSource(source: Source, selected: Source) {
    return (
        source.provider === 'xtream' &&
        source.id === selected.id &&
        source.libraryId === selected.libraryId &&
        source.url === selected.url &&
        source.username === selected.username &&
        source.password === selected.password &&
        source.userAgent === selected.userAgent &&
        source.referrer === selected.referrer &&
        source.origin === selected.origin
    );
}

function matchesCredentials(
    source: Source,
    params: Record<string, string | number>
) {
    return (
        params.username === (source.username?.trim() ?? '') &&
        params.password === (source.password?.trim() ?? '') &&
        !('targetId' in params) &&
        !('userAgent' in params)
    );
}

function metadataOperation(params: Record<string, string | number>) {
    const action = String(params.action ?? '');
    const keys: Record<string, string> = {
        get_series_info: 'series_id',
        get_vod_info: 'vod_id',
        get_short_epg: 'stream_id',
    };
    const key = keys[action];
    const categories = [
        'get_live_categories',
        'get_vod_categories',
        'get_series_categories',
    ];
    if (!key && !categories.includes(action)) return undefined;
    const allowed = [
        'username',
        'password',
        'action',
        ...(key ? [key] : []),
        ...(action === 'get_short_epg' ? ['limit'] : []),
    ];
    if (Object.keys(params).some((k) => !allowed.includes(k))) return undefined;
    const mediaId = key ? String(params[key] ?? '') : undefined;
    if (
        mediaId !== undefined &&
        (!/^\d{1,15}$/.test(mediaId) || Number(mediaId) <= 0)
    )
        return undefined;
    if (action === 'get_short_epg' && Number(params.limit) !== 12)
        return undefined;
    return { action, mediaId };
}

/** Reuse the authenticated provider gateway only for the selected linked account. */
export class PairedProviderGateway implements ProviderGateway {
    private library?: ServerCatalogueLibrary;
    private transport?: ProviderTransport;
    private fencedRevision?: string;
    constructor(
        private readonly source: Source,
        private readonly settings?: LibrarySettings
    ) {
        if (settings) {
            this.library = new ServerCatalogueLibrary(
                settings.url,
                settings.token,
                settings.instanceId,
                settings.access
            );
            this.transport = new ProviderTransport(
                this.library.url,
                settings.token
            );
        }
    }
    async request(
        source: Source,
        route: ProviderRoute,
        params: Record<string, string | number>,
        signal: AbortSignal,
        endpoint = source.url
    ) {
        checkCancellation(signal);
        if (
            !this.library ||
            !this.transport ||
            route !== 'xtream' ||
            !this.source.libraryId ||
            !matchesSelectedSource(source, this.source) ||
            endpoint !== this.source.url ||
            !matchesCredentials(source, params)
        )
            throw unavailable();
        const metadata = metadataOperation(params);
        if (
            metadata &&
            this.fencedRevision &&
            this.library.canReuseNativeMetadata()
        )
            return this.fencedMetadata(this.library, metadata, signal);
        const authority = await this.library.catalogueAuthority(signal);
        if (!authority.catalogue) throw unavailable();
        if (metadata && authority.metadata)
            return this.fencedMetadata(this.library, metadata, signal);
        this.fencedRevision = undefined;
        const revision = await verifyAccount(this.library, this.source, signal);
        const payload = await this.legacyMetadata(
            revision,
            route,
            params,
            signal
        );
        checkCancellation(signal);
        if (
            revision !==
            (await verifyCatalogueSource(this.library, this.source, signal))
        )
            throw unavailable();
        return payload;
    }
    private legacyMetadata(
        revision: string,
        route: ProviderRoute,
        params: Record<string, string | number>,
        signal: AbortSignal
    ) {
        if (
            this.settings &&
            (needsNativePairing() || (this.settings.access && hasLunaBus()))
        )
            return nativeLinkedProviderMeta(
                this.settings,
                this.source,
                revision,
                params,
                signal
            );
        return this.transport!.request(
            this.source,
            route,
            params,
            signal,
            this.source.url
        );
    }
    private async fencedMetadata(
        library: ServerCatalogueLibrary,
        metadata: { action: string; mediaId?: string },
        signal: AbortSignal
    ) {
        const etag =
            this.fencedRevision ??
            (await verifyAccount(
                library,
                this.source,
                signal,
                library.canReuseNativeMetadata()
            ));
        try {
            const payload = await library.providerMetadata(
                this.source.libraryId!,
                metadata.action,
                metadata.mediaId,
                etag,
                signal
            );
            checkCancellation(signal);
            this.fencedRevision = etag;
            return payload;
        } catch (error) {
            this.fencedRevision = undefined;
            throw error;
        }
    }
    clear() {
        this.fencedRevision = undefined;
        this.transport?.clear();
    }
}

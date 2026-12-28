import type { LibrarySettings, Source } from '@iptvnator/tv/util';
import {
    ProviderUnavailableError,
    type ProviderGateway,
    type ProviderRoute,
} from './gateway';
import { ServerCatalogueLibrary } from './server-catalogue-library';
import { verifyCatalogueSource } from './server-catalog-provider';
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

/** Reuse the authenticated provider gateway only for the selected linked account. */
export class PairedProviderGateway implements ProviderGateway {
    private library?: ServerCatalogueLibrary;
    private transport?: ProviderTransport;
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
            !matchesSelectedSource(source, this.source) ||
            endpoint !== this.source.url ||
            params.username !== (source.username?.trim() ?? '') ||
            params.password !== (source.password?.trim() ?? '') ||
            'targetId' in params ||
            'userAgent' in params
        )
            throw unavailable();
        const revision = await verifyCatalogueSource(
            this.library,
            this.source,
            signal
        );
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
    clear() {
        this.transport?.clear();
    }
}

import type { LibrarySettings, Source } from '@iptvnator/tv/util';
import {
    ProviderUnavailableError,
    type ProviderGateway,
    type ProviderRoute,
} from './gateway';
import { ServerCatalogueLibrary } from './server-catalogue-library';
import { verifyCatalogueSource } from './server-catalog-provider';
import { ProviderTransport } from './transport';

const unavailable = () =>
    new ProviderUnavailableError(
        'The linked server source has changed or is unavailable. Reconnect the library or choose Use this TV in Settings.',
        false
    );

/** Reuse the authenticated provider gateway only for the selected linked account. */
export class PairedProviderGateway implements ProviderGateway {
    private library?: ServerCatalogueLibrary;
    private transport?: ProviderTransport;
    constructor(
        private readonly source: Source,
        settings?: LibrarySettings
    ) {
        if (settings) {
            this.library = new ServerCatalogueLibrary(
                settings.url,
                settings.token,
                settings.instanceId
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
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        if (
            !this.library ||
            !this.transport ||
            route !== 'xtream' ||
            source.provider !== 'xtream' ||
            source.id !== this.source.id ||
            source.libraryId !== this.source.libraryId ||
            source.url !== this.source.url ||
            endpoint !== this.source.url ||
            source.username !== this.source.username ||
            source.password !== this.source.password ||
            source.userAgent !== this.source.userAgent ||
            source.referrer !== this.source.referrer ||
            source.origin !== this.source.origin ||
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
        const payload = await this.transport.request(
            this.source,
            route,
            params,
            signal,
            this.source.url
        );
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        if (
            revision !==
            (await verifyCatalogueSource(this.library, this.source, signal))
        )
            throw unavailable();
        return payload;
    }
    clear() {
        this.transport?.clear();
    }
}

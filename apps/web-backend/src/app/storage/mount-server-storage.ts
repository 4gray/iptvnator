import type { IncomingMessage } from 'node:http';
import type { Express, Request, RequestHandler } from 'express';
import {
    isHostedWorkerRequest,
    type HostedIngressState,
} from '../hosted-ingress';
import { DevicePairingStore } from './device-pairing-store';
import { createDevicePairingRouter } from './device-pairing-router';
import {
    createAccessGuard,
    matchesAccessToken,
    readBearerToken,
} from './access-guard';
import { createInstanceRouter } from './instance-router';
import { createPlaylistsRouter } from './playlists-router';
import type { ServerStorage } from './server-storage';
import {
    StorageRequestError,
    storageErrorHandler,
} from './storage-route-errors';
import { createUserStateRouter } from './user-state-router';
import { createSourcesRouter } from './sources-router';
import { createHistoryRouter } from './history-router';
import { createFavoriteRouter } from './favorites-router';
import { createActivityRouter } from './activity-router';
import {
    cloudflareDeviceError,
    cloudflareDeviceState,
} from './cloudflare-device-access';
import { createProfilesRouter } from './profiles-router';
import { createCategorySelectionRouter } from './category-selection-router';
import { ServerCategorySelection } from './category-selection-service';
import { createCatalogueRouter } from './catalogue-router';
import {
    createLinkedProviderMetaRouter,
    type StoredMetaFetcher,
} from './linked-provider-meta-router';
import type { StoredCatalogueFetcher } from './catalogue-fetch';
import { createTmdbTransferRouter } from '../tmdb-transfer/tmdb-transfer-router';

const DEFAULT_MAX_DOCUMENT_BYTES = 64 * 1024 * 1024;

interface ServerStorageMountOptions {
    readonly corsMiddleware: RequestHandler;
    readonly storage: ServerStorage | null;
    readonly accessToken: string | null;
    readonly maxDocumentBytes: number;
    readonly catalogueFetcher?: StoredCatalogueFetcher;
    readonly linkedMetaFetcher?: StoredMetaFetcher;
    readonly devicePairingEnabled?: boolean;
    readonly hostedIngress?: HostedIngressState;
    readonly cloudflareAccess?: import('../cloudflare-access').CloudflareAccessCheck;
    readonly hostedMode?: 'lan' | 'https' | 'proxy' | 'cloudflare';
}

type ServerStorageConfig = Omit<
    ServerStorageMountOptions,
    | 'corsMiddleware'
    | 'storage'
    | 'accessToken'
    | 'maxDocumentBytes'
    | 'catalogueFetcher'
    | 'linkedMetaFetcher'
> &
    Partial<
        Pick<
            ServerStorageMountOptions,
            'storage' | 'accessToken' | 'maxDocumentBytes'
        >
    >;

export function mountConfiguredServerStorage(
    app: Express,
    config: ServerStorageConfig,
    corsMiddleware: RequestHandler,
    catalogueFetcher: StoredCatalogueFetcher,
    linkedMetaFetcher: StoredMetaFetcher
) {
    mountServerStorage(app, {
        corsMiddleware,
        storage: config.storage ?? null,
        accessToken: config.accessToken ?? null,
        devicePairingEnabled: config.devicePairingEnabled,
        hostedIngress: config.hostedIngress,
        cloudflareAccess: config.cloudflareAccess,
        hostedMode: config.hostedMode,
        maxDocumentBytes: config.maxDocumentBytes ?? DEFAULT_MAX_DOCUMENT_BYTES,
        catalogueFetcher: config.storage ? catalogueFetcher : undefined,
        linkedMetaFetcher:
            config.storage && config.accessToken
                ? linkedMetaFetcher
                : undefined,
    });
}

/**
 * Mounts `/v1` and the optional token guard. Call it before the provider
 * proxy routes are registered so the guard also covers them. With a token
 * the CORS headers apply to every route, so a cross-origin 401 stays
 * readable for the PWA in development.
 */
function mountServerStorage(
    app: Express,
    options: ServerStorageMountOptions
): void {
    app.use('/v1', options.corsMiddleware);
    const pairing =
        options.devicePairingEnabled && options.storage && options.accessToken
            ? new DevicePairingStore(options.storage.database.sqlite)
            : null;
    const cloudflare =
        options.hostedMode === 'cloudflare'
            ? options.cloudflareAccess
            : undefined;
    const resumePrefetch = supportsPairedScopedReads(
        options,
        pairing,
        cloudflare
    );
    const catalogueFenced = !!options.catalogueFetcher && resumePrefetch;
    mountPairingAuthorization(app, options, pairing, cloudflare);

    app.use(
        '/v1',
        createInstanceRouter({
            storage: options.storage,
            catalogue: !!options.catalogueFetcher,
            categorySelection: !!options.accessToken,
            catalogueFenced,
            resumePrefetch,
            linkedMeta: !!options.linkedMetaFetcher && !!options.accessToken,
            accessTokenRequired: !!options.accessToken,
            cloudflareAccess: options.cloudflareAccess,
            cloudflareDeviceRegistration: !!cloudflare && !!pairing,
            browserPairing:
                !!pairing &&
                (options.hostedMode === 'lan' ||
                    options.hostedMode === 'https'),
            workerOnlyStatus: !!options.hostedMode,
        })
    );
    if (options.storage) {
        if (options.hostedMode) {
            const instance = options.storage.database.instanceId;
            app.use('/v1', (req, _res, next) => {
                const expected = req.get('x-iptvnator-instance-id');
                if (expected && expected !== instance)
                    throw new StorageRequestError(
                        409,
                        'instance_changed',
                        'The server identity changed. Reconnect before editing the library.'
                    );
                next();
            });
        }
        app.use(
            '/v1',
            createTmdbTransferRouter(options.storage.database.instanceId)
        );
        app.use('/v1', createProfilesRouter(options.storage));
        app.use(
            '/v1',
            createActivityRouter(
                options.storage,
                optionalPairedAuthorization(
                    resumePrefetch,
                    options,
                    pairing,
                    cloudflare
                )
            )
        );
        app.use('/v1', createFavoriteRouter(options.storage));
        app.use('/v1', createHistoryRouter(options.storage));
        const selection = options.accessToken
            ? new ServerCategorySelection(options.storage)
            : undefined;
        if (selection)
            app.use(
                '/v1',
                createCategorySelectionRouter(options.storage, selection)
            );
        if (options.catalogueFetcher)
            app.use(
                '/v1',
                createCatalogueRouter(
                    options.storage,
                    options.catalogueFetcher,
                    selection,
                    optionalPairedAuthorization(
                        catalogueFenced,
                        options,
                        pairing,
                        cloudflare
                    )
                )
            );
        mountLinkedMetadata(app, options, pairing, cloudflare);
        app.use(
            '/v1',
            createSourcesRouter(options.storage, options.maxDocumentBytes)
        );
        app.use(
            '/v1',
            createPlaylistsRouter(options.storage, options.maxDocumentBytes)
        );
        app.use('/v1', createUserStateRouter(options.storage));
    }
    app.use('/v1', storageErrorHandler());
}

function supportsPairedScopedReads(
    options: ServerStorageMountOptions,
    pairing: DevicePairingStore | null,
    cloudflare: ServerStorageMountOptions['cloudflareAccess']
) {
    return (
        !!options.accessToken &&
        (!options.hostedMode || !!pairing) &&
        (options.hostedMode !== 'cloudflare' || !!cloudflare)
    );
}

function optionalPairedAuthorization(
    enabled: boolean,
    options: ServerStorageMountOptions,
    pairing: DevicePairingStore | null,
    cloudflare: ServerStorageMountOptions['cloudflareAccess']
) {
    return enabled
        ? pairedAuthorization(options, pairing, cloudflare)
        : undefined;
}

function mountPairingAuthorization(
    app: Express,
    options: ServerStorageMountOptions,
    pairing: DevicePairingStore | null,
    cloudflare: ServerStorageMountOptions['cloudflareAccess']
): void {
    const enrolledRequests = new WeakSet<IncomingMessage>();
    if (pairing && options.accessToken && options.storage) {
        app.use(
            '/v1',
            createDevicePairingRouter(
                pairing,
                options.accessToken,
                options.storage.database.instanceId,
                options.hostedIngress,
                !!options.hostedMode,
                cloudflare
            )
        );
    }
    if (cloudflare && pairing) {
        app.use(async (req, res, next) => {
            if (
                isHostedWorkerRequest(req) ||
                req.method === 'OPTIONS' ||
                req.path === '/v1/instance'
            ) {
                next();
                return;
            }
            if (!(await cloudflare(req))) {
                res.sendStatus(403);
                return;
            }
            const state = cloudflareDeviceState(req, pairing);
            if (state !== 'active') {
                cloudflareDeviceError(res, state);
                return;
            }
            enrolledRequests.add(req);
            next();
        });
    }
    if (options.accessToken) {
        app.use(options.corsMiddleware);
        app.use(
            createAccessGuard(
                options.accessToken,
                pairing ? (token) => pairing.accepts(token) : undefined,
                cloudflare && pairing
                    ? async (req) => enrolledRequests.has(req)
                    : options.cloudflareAccess,
                options.hostedMode
            )
        );
    }
}

function mountLinkedMetadata(
    app: Express,
    options: ServerStorageMountOptions,
    pairing: DevicePairingStore | null,
    cloudflare: ServerStorageMountOptions['cloudflareAccess']
) {
    if (!options.linkedMetaFetcher || !options.storage || !options.accessToken)
        return;
    app.use(
        '/v1',
        createLinkedProviderMetaRouter(
            options.storage,
            options.linkedMetaFetcher,
            pairedAuthorization(options, pairing, cloudflare)!
        )
    );
}

function pairedAuthorization(
    options: ServerStorageMountOptions,
    pairing: DevicePairingStore | null,
    cloudflare: ServerStorageMountOptions['cloudflareAccess']
) {
    const accessToken = options.accessToken;
    if (!accessToken) return;
    return async (req: Request) => {
        if (isHostedWorkerRequest(req)) return true;
        if (cloudflare && pairing)
            return (
                (await cloudflare(req)) &&
                cloudflareDeviceState(req, pairing) === 'active'
            );
        const authorization = req.get('authorization');
        const token = readBearerToken(authorization);
        if (
            token &&
            (pairing?.accepts(token) ||
                (!options.hostedMode &&
                    matchesAccessToken(authorization, accessToken)))
        )
            return true;
        // The legacy listener also accepts a verified Access identity without
        // a device bearer. Explicit hosted Access still requires enrollment above.
        return !options.hostedMode && !!(await options.cloudflareAccess?.(req));
    };
}

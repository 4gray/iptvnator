import { app, protocol, session } from 'electron';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
    DOWNLOAD_ARTWORK_CONTENT_TYPES,
    DOWNLOAD_ARTWORK_DIRECTORY,
    DOWNLOAD_ARTWORK_HOST,
    DOWNLOAD_ARTWORK_MAX_IMAGE_BYTES,
    DOWNLOAD_ARTWORK_SCHEME,
    DownloadArtworkStore,
} from './download-artwork-store';

let defaultStore: DownloadArtworkStore | null = null;

export function getDownloadArtworkStore(): DownloadArtworkStore {
    defaultStore ??= new DownloadArtworkStore(() =>
        join(app.getPath('userData'), DOWNLOAD_ARTWORK_DIRECTORY)
    );
    return defaultStore;
}

/**
 * Must run synchronously before `app` is ready. `standard` gives the scheme
 * a host/path URL shape; `secure` keeps it usable from secure contexts. No
 * fetch/CORS/streaming/CSP-bypass privilege is granted: the renderer can
 * only use these URLs as image sources allowed by its `img-src` policy.
 */
export function registerDownloadArtworkScheme(
    protocolApi: Pick<typeof protocol, 'registerSchemesAsPrivileged'> = protocol
): void {
    protocolApi.registerSchemesAsPrivileged([
        {
            scheme: DOWNLOAD_ARTWORK_SCHEME,
            privileges: { secure: true, standard: true },
        },
    ]);
}

function notFound(): Response {
    return new Response(null, { status: 404 });
}

/**
 * Serves `iptvnator-artwork://image/<sha256>` and nothing else. The request
 * never names a path: the key must be 64 lowercase hex characters present in
 * the store index, and the file name is rebuilt from that key plus the
 * indexed extension, so traversal, query strings and arbitrary file reads are
 * impossible. Symlinks and oversized files are refused at serve time too.
 */
export function createDownloadArtworkHandler(
    store: DownloadArtworkStore
): (request: Request) => Promise<Response> {
    return async (request) => {
        if (request.method !== 'GET' && request.method !== 'HEAD') {
            return new Response(null, { status: 405 });
        }
        let url: URL;
        try {
            url = new URL(request.url);
        } catch {
            return notFound();
        }
        const key = /^\/([0-9a-f]{64})$/.exec(url.pathname)?.[1];
        if (
            url.protocol !== `${DOWNLOAD_ARTWORK_SCHEME}:` ||
            url.hostname !== DOWNLOAD_ARTWORK_HOST ||
            url.port !== '' ||
            url.username !== '' ||
            url.search !== '' ||
            !key
        ) {
            return notFound();
        }
        try {
            await store.load();
            const located = store.filePath(key);
            if (!located) return notFound();
            const stats = await lstat(located.path).catch((error: unknown) => {
                const code = (error as NodeJS.ErrnoException)?.code;
                if (code === 'ENOENT' || code === 'ENOTDIR') store.forget(key);
                throw error;
            });
            if (
                !stats.isFile() ||
                stats.isSymbolicLink() ||
                stats.size > DOWNLOAD_ARTWORK_MAX_IMAGE_BYTES
            ) {
                return notFound();
            }
            const body =
                request.method === 'HEAD'
                    ? null
                    : new Uint8Array(await readFile(located.path));
            return new Response(body, {
                headers: {
                    'Cache-Control': 'no-cache',
                    'Content-Security-Policy': "default-src 'none'",
                    'Content-Type':
                        DOWNLOAD_ARTWORK_CONTENT_TYPES[located.entry.extension],
                    'X-Content-Type-Options': 'nosniff',
                },
                status: 200,
            });
        } catch {
            return notFound();
        }
    };
}

export function handleDownloadArtworkProtocol(
    target: Pick<Electron.Protocol, 'handle'> = session.defaultSession.protocol
): void {
    target.handle(
        DOWNLOAD_ARTWORK_SCHEME,
        createDownloadArtworkHandler(getDownloadArtworkStore())
    );
}

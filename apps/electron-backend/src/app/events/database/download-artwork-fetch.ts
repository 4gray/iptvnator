import {
    DOWNLOAD_ARTWORK_MAX_IMAGE_BYTES,
    type DownloadArtworkExtension,
} from '../../services/download-artwork-store';
import { requestWithValidatedRedirects } from '../../util/validated-axios';
import {
    isPrivateNetworkUrlAccessAllowed,
    type RemoteUrlPolicy,
} from '../url-safety';

const ARTWORK_REQUEST_TIMEOUT_MS = 15_000;

export interface FetchedDownloadArtwork {
    readonly bytes: Buffer;
    readonly extension: DownloadArtworkExtension;
}

export type DownloadArtworkRequest = typeof requestWithValidatedRedirects;

function startsWith(
    bytes: Uint8Array,
    signature: readonly number[],
    offset = 0
): boolean {
    return signature.every((value, index) => bytes[offset + index] === value);
}

function ascii(bytes: Uint8Array, start: number, end: number): string {
    return String.fromCharCode(...bytes.subarray(start, end));
}

/**
 * Identifies the raster formats the cache accepts from their magic bytes.
 * The response Content-Type is never trusted, and SVG (scriptable markup) is
 * deliberately not accepted.
 */
export function sniffDownloadArtworkExtension(
    bytes: Uint8Array
): DownloadArtworkExtension | undefined {
    if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpg';
    if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
        return 'png';
    }
    if (ascii(bytes, 0, 6) === 'GIF87a' || ascii(bytes, 0, 6) === 'GIF89a') {
        return 'gif';
    }
    if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') {
        return 'webp';
    }
    if (
        ascii(bytes, 4, 8) === 'ftyp' &&
        ['avif', 'avis'].includes(ascii(bytes, 8, 12))
    ) {
        return 'avif';
    }
    if (ascii(bytes, 0, 2) === 'BM' && bytes.byteLength > 26) return 'bmp';
    return undefined;
}

/**
 * Public hosts only, through the validated redirect helper. Artwork on the
 * stream's own host may sit on a LAN provider, so that one host keeps the
 * provider's private-network allowance; cross-origin redirects from it must
 * still resolve publicly. `IPTVNATOR_ALLOW_PRIVATE_NETWORK_URLS` widens this
 * like every other strict main-process request.
 */
export function downloadArtworkRequestPolicy(
    url: string,
    streamUrl: string
): RemoteUrlPolicy {
    let sameHost: boolean;
    try {
        sameHost = new URL(url).hostname === new URL(streamUrl).hostname;
    } catch {
        sameHost = false;
    }
    return sameHost || isPrivateNetworkUrlAccessAllowed()
        ? {
              allowPrivateNetworkRedirects: false,
              allowPrivateNetworks: true,
              pinAllowedPrivateNetworkHosts: true,
          }
        : {};
}

/**
 * Downloads one image without provider credentials or stored playback
 * headers. Rejects non-2xx answers, non-image Content-Types, bodies over the
 * per-image ceiling and anything whose bytes are not a supported raster image.
 */
export async function fetchDownloadArtwork(
    url: string,
    streamUrl: string,
    request: DownloadArtworkRequest = requestWithValidatedRedirects
): Promise<FetchedDownloadArtwork> {
    const response = await request<ArrayBuffer>(
        url,
        {
            headers: { Accept: 'image/*' },
            maxBodyLength: DOWNLOAD_ARTWORK_MAX_IMAGE_BYTES,
            maxContentLength: DOWNLOAD_ARTWORK_MAX_IMAGE_BYTES,
            method: 'GET',
            responseType: 'arraybuffer',
            timeout: ARTWORK_REQUEST_TIMEOUT_MS,
        },
        downloadArtworkRequestPolicy(url, streamUrl)
    );
    const contentType = String(response.headers?.['content-type'] ?? '');
    if (contentType && !/^image\//i.test(contentType.trim())) {
        throw new Error('Artwork response is not an image');
    }
    const bytes = Buffer.from(response.data);
    if (
        bytes.byteLength === 0 ||
        bytes.byteLength > DOWNLOAD_ARTWORK_MAX_IMAGE_BYTES
    ) {
        throw new Error('Artwork response has an unsupported size');
    }
    const extension = sniffDownloadArtworkExtension(bytes);
    if (!extension) {
        throw new Error('Artwork response is not a supported image');
    }
    return { bytes, extension };
}

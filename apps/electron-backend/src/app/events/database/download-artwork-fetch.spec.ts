import {
    downloadArtworkRequestPolicy,
    fetchDownloadArtwork,
    sniffDownloadArtworkExtension,
    type DownloadArtworkRequest,
} from './download-artwork-fetch';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);

function requestReturning(
    data: Buffer,
    contentType = 'image/jpeg'
): jest.MockedFunction<DownloadArtworkRequest> {
    return jest.fn(async () => ({
        config: {},
        data: data.buffer.slice(
            data.byteOffset,
            data.byteOffset + data.byteLength
        ),
        finalUrl: 'https://images.example.test/poster.jpg',
        headers: { 'content-type': contentType },
        status: 200,
        statusText: 'OK',
    })) as unknown as jest.MockedFunction<DownloadArtworkRequest>;
}

describe('download artwork fetch', () => {
    afterEach(() => {
        delete process.env['IPTVNATOR_ALLOW_PRIVATE_NETWORK_URLS'];
    });

    it.each([
        ['jpg', [0xff, 0xd8, 0xff, 0xdb]],
        ['png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
        ['gif', [...Buffer.from('GIF89a')]],
        ['webp', [...Buffer.from('RIFF\0\0\0\0WEBP')]],
        ['avif', [0, 0, 0, 0x1c, ...Buffer.from('ftypavif')]],
    ])('recognizes %s by magic bytes', (extension, bytes) => {
        expect(sniffDownloadArtworkExtension(Uint8Array.from(bytes))).toBe(
            extension
        );
    });

    it('rejects SVG and HTML even when labelled as an image', async () => {
        const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');
        expect(sniffDownloadArtworkExtension(svg)).toBeUndefined();
        await expect(
            fetchDownloadArtwork(
                'https://images.example.test/poster.jpg',
                'https://media.example.test/movie.mp4',
                requestReturning(svg, 'image/svg+xml')
            )
        ).rejects.toThrow('not a supported image');
    });

    it('rejects a non-image content type', async () => {
        await expect(
            fetchDownloadArtwork(
                'https://images.example.test/poster.jpg',
                'https://media.example.test/movie.mp4',
                requestReturning(JPEG, 'text/html')
            )
        ).rejects.toThrow('not an image');
    });

    it('requests with size, timeout and no provider headers', async () => {
        const request = requestReturning(JPEG);
        const result = await fetchDownloadArtwork(
            'https://images.example.test/poster.jpg',
            'https://media.example.test/movie.mp4',
            request
        );

        expect(result.extension).toBe('jpg');
        const [, config, policy] = request.mock.calls[0];
        expect(config).toEqual(
            expect.objectContaining({
                headers: { Accept: 'image/*' },
                maxContentLength: 5 * 1024 * 1024,
                responseType: 'arraybuffer',
                timeout: 15_000,
            })
        );
        expect(policy).toEqual({});
    });

    it('keeps the private-network allowance only for the stream host', () => {
        expect(
            downloadArtworkRequestPolicy(
                'http://192.0.2.10:8080/images/poster.jpg',
                'http://192.0.2.10:8080/movie/1.mp4'
            )
        ).toEqual({
            allowPrivateNetworkRedirects: false,
            allowPrivateNetworks: true,
            pinAllowedPrivateNetworkHosts: true,
        });
        expect(
            downloadArtworkRequestPolicy(
                'http://192.0.2.20/poster.jpg',
                'http://192.0.2.10/movie/1.mp4'
            )
        ).toEqual({});
    });
});

import {
    mkdtempSync,
    unlinkSync,
    readdirSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

jest.mock('electron', () => ({
    app: { getPath: jest.fn(() => '/unused') },
    protocol: { registerSchemesAsPrivileged: jest.fn() },
    session: {},
}));

import {
    createDownloadArtworkHandler,
    registerDownloadArtworkScheme,
} from './download-artwork-protocol';
import {
    DownloadArtworkStore,
    downloadArtworkKey,
    downloadArtworkLocalUrl,
} from './download-artwork-store';

const PNG = Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1,
]);

describe('download artwork store and protocol', () => {
    let directory: string;
    let store: DownloadArtworkStore;
    let handler: (request: Request) => Promise<Response>;
    const key = downloadArtworkKey('https://images.example.test/poster.jpg');

    beforeEach(() => {
        directory = mkdtempSync(join(tmpdir(), 'artwork-'));
        store = new DownloadArtworkStore(() => directory);
        handler = createDownloadArtworkHandler(store);
    });

    afterEach(() => rmSync(directory, { force: true, recursive: true }));

    it('registers a standard secure scheme without fetch, CORS or CSP bypass', () => {
        const registerSchemesAsPrivileged = jest.fn();
        registerDownloadArtworkScheme({ registerSchemesAsPrivileged });
        expect(registerSchemesAsPrivileged).toHaveBeenCalledWith([
            {
                privileges: { secure: true, standard: true },
                scheme: 'iptvnator-artwork',
            },
        ]);
    });

    it('serves an indexed file with a fixed content type and nosniff', async () => {
        await store.write(key, 'png', PNG);

        const response = await handler(
            new Request(downloadArtworkLocalUrl(key))
        );

        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toBe('image/png');
        expect(response.headers.get('x-content-type-options')).toBe('nosniff');
        expect(new Uint8Array(await response.arrayBuffer())).toEqual(PNG);
        expect(readdirSync(directory)).toEqual([`${key}.png`]);
    });

    it.each([
        ['an unknown key', `iptvnator-artwork://image/${'a'.repeat(64)}`],
        ['a traversal path', 'iptvnator-artwork://image/../../etc/passwd'],
        ['an encoded traversal', 'iptvnator-artwork://image/%2e%2e%2fsecret'],
        ['another host', `iptvnator-artwork://files/${'a'.repeat(64)}`],
        ['a query string', `iptvnator-artwork://image/${'a'.repeat(64)}?x=1`],
        ['an uppercase key', `iptvnator-artwork://image/${'A'.repeat(64)}`],
    ])('answers 404 for %s', async (_label, url) => {
        await store.write(key, 'png', PNG);
        expect((await handler(new Request(url))).status).toBe(404);
    });

    it('refuses non-GET methods', async () => {
        await store.write(key, 'png', PNG);
        const response = await handler(
            new Request(downloadArtworkLocalUrl(key), {
                method: 'POST',
                body: 'x',
            })
        );
        expect(response.status).toBe(405);
    });

    it('never indexes or serves symlinks and drops stale temporary files', async () => {
        const outside = join(directory, '..', `outside-${Date.now()}.png`);
        writeFileSync(outside, PNG);
        symlinkSync(outside, join(directory, `${key}.png`));
        writeFileSync(join(directory, `${key}.123.abc.tmp`), 'partial');
        writeFileSync(join(directory, 'notes.txt'), 'ignored');
        try {
            const response = await handler(
                new Request(downloadArtworkLocalUrl(key))
            );
            expect(response.status).toBe(404);
            expect(store.has(key)).toBe(false);
            expect(readdirSync(directory).sort()).toEqual(
                [`${key}.png`, 'notes.txt'].sort()
            );
        } finally {
            rmSync(outside, { force: true });
        }
    });

    it('answers 404 after a cached file was removed', async () => {
        await store.write(key, 'png', PNG);
        await store.remove(key);
        expect(readdirSync(directory)).toEqual([]);
        expect(
            (await handler(new Request(downloadArtworkLocalUrl(key)))).status
        ).toBe(404);
    });

    it('forgets an entry whose file was deleted behind the app', async () => {
        await store.write(key, 'png', PNG);
        unlinkSync(join(directory, `${key}.png`));

        const response = await handler(
            new Request(downloadArtworkLocalUrl(key))
        );

        expect(response.status).toBe(404);
        expect(store.has(key)).toBe(false);
    });

    it('replaces a file whose format changed and tracks total bytes', async () => {
        await store.write(key, 'png', PNG);
        await store.write(key, 'jpg', Uint8Array.from([0xff, 0xd8, 0xff]));
        expect(readdirSync(directory)).toEqual([`${key}.jpg`]);
        expect(store.totalBytes()).toBe(3);

        const reloaded = new DownloadArtworkStore(() => directory);
        await reloaded.load();
        expect(reloaded.keys()).toEqual([key]);
    });
});

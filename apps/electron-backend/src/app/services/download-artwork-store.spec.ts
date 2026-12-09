import {
    chmodSync,
    mkdtempSync,
    readdirSync,
    rmSync,
    unlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    DownloadArtworkStore,
    downloadArtworkKey,
    isDownloadArtworkKey,
} from './download-artwork-store';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff]);

describe('DownloadArtworkStore', () => {
    let directory: string;
    let store: DownloadArtworkStore;
    const key = downloadArtworkKey('https://images.example.test/poster.jpg');

    beforeEach(() => {
        directory = mkdtempSync(join(tmpdir(), 'artwork-store-'));
        store = new DownloadArtworkStore(() => directory);
    });

    afterEach(() => rmSync(directory, { force: true, recursive: true }));

    it('keys artwork by a lowercase sha256 of the URL', () => {
        expect(isDownloadArtworkKey(key)).toBe(true);
        expect(isDownloadArtworkKey('../poster')).toBe(false);
    });

    it('replaces a file whose format changed and tracks total bytes', async () => {
        await store.write(key, 'png', PNG);
        await store.write(key, 'jpg', JPEG);
        expect(readdirSync(directory)).toEqual([`${key}.jpg`]);
        expect(store.totalBytes()).toBe(JPEG.byteLength);

        const reloaded = new DownloadArtworkStore(() => directory);
        await reloaded.load();
        expect(reloaded.keys()).toEqual([key]);
    });

    it('rejects writes for malformed keys', async () => {
        await expect(store.write('../escape', 'png', PNG)).rejects.toThrow(
            'Invalid artwork key'
        );
        expect(readdirSync(directory)).toEqual([]);
    });

    it('drops index entries whose file disappeared', async () => {
        await store.write(key, 'png', PNG);
        unlinkSync(join(directory, `${key}.png`));

        expect(await store.revalidate()).toBe(1);
        expect(store.has(key)).toBe(false);
        expect(await store.revalidate()).toBe(0);
    });

    const canProveLockedDeletion =
        process.platform !== 'win32' && process.getuid?.() !== 0;

    (canProveLockedDeletion ? it : it.skip)(
        'keeps counting a file it could not delete and retries later',
        async () => {
            jest.spyOn(console, 'warn').mockImplementation(() => undefined);
            await store.write(key, 'png', PNG);
            chmodSync(directory, 0o500);
            try {
                expect(await store.remove(key)).toBe(false);
                expect(store.has(key)).toBe(true);
                expect(store.totalBytes()).toBe(PNG.byteLength);
            } finally {
                chmodSync(directory, 0o700);
                jest.restoreAllMocks();
            }

            expect(await store.remove(key)).toBe(true);
            expect(store.has(key)).toBe(false);
            expect(readdirSync(directory)).toEqual([]);
        }
    );
});

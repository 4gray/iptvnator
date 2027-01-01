import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { Readable } from 'stream';
import { pathToFileURL } from 'url';
import { gzipSync } from 'zlib';

const requestWithValidatedRedirects = jest.fn();

jest.mock('../util/validated-axios', () => ({
    requestWithValidatedRedirects: (...args: unknown[]) =>
        requestWithValidatedRedirects(...args),
}));
jest.mock('../util/secure-https', () => ({
    createPlaylistAgentFactory: () => ({}),
}));
jest.mock('../events/url-safety', () => ({
    isPrivateNetworkUrlAccessAllowed: () => false,
}));
jest.mock('../util/epg-logger', () => ({
    epgLogger: { log: jest.fn(), error: jest.fn(), warn: jest.fn() },
}));

import { XTREAM_CLIENT_USER_AGENT } from '@iptvnator/shared/interfaces';
import { openEpgSourceStream } from './epg-source-stream';

const LOCAL = { allowLocalFile: true };

const xmltv =
    '<?xml version="1.0" encoding="utf-8"?><tv><channel id="c1">' +
    '<display-name>One</display-name></channel></tv>';

async function readAll(stream: Readable): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
        chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks).toString('utf-8');
}

describe('openEpgSourceStream', () => {
    let dir: string;

    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), 'iptvnator-epg-source-'));
        requestWithValidatedRedirects.mockReset();
    });

    afterEach(() => {
        rmSync(dir, { recursive: true, force: true });
    });

    it('reads a plain XML file from an absolute path', async () => {
        const file = join(dir, 'guide.xml');
        writeFileSync(file, xmltv);

        await expect(
            readAll(await openEpgSourceStream(file, LOCAL))
        ).resolves.toBe(xmltv);
        expect(requestWithValidatedRedirects).not.toHaveBeenCalled();
    });

    it('gunzips a .xml.gz file', async () => {
        const file = join(dir, 'guide.xml.gz');
        writeFileSync(file, gzipSync(xmltv));

        await expect(
            readAll(await openEpgSourceStream(file, LOCAL))
        ).resolves.toBe(xmltv);
    });

    it('detects gzip by signature when the extension is missing', async () => {
        const file = join(dir, 'guide');
        writeFileSync(file, gzipSync(xmltv));

        await expect(
            readAll(await openEpgSourceStream(file, LOCAL))
        ).resolves.toBe(xmltv);
    });

    it('accepts a file: URL with percent-encoded characters', async () => {
        const file = join(dir, 'guide v2.xml');
        writeFileSync(file, xmltv);

        await expect(
            readAll(await openEpgSourceStream(pathToFileURL(file).href, LOCAL))
        ).resolves.toBe(xmltv);
    });

    it('tolerates surrounding whitespace in the stored value', async () => {
        const file = join(dir, 'guide.xml');
        writeFileSync(file, xmltv);

        await expect(
            readAll(await openEpgSourceStream(`  ${file}  `, LOCAL))
        ).resolves.toBe(xmltv);
    });

    it('reports a missing file with its path instead of an ENOENT code', async () => {
        const file = join(dir, 'missing.xml');

        await expect(openEpgSourceStream(file, LOCAL)).rejects.toThrow(
            `EPG file not found: ${file}`
        );
    });

    it('refuses a directory', async () => {
        const folder = join(dir, 'epg');
        mkdirSync(folder);

        await expect(openEpgSourceStream(folder, LOCAL)).rejects.toThrow(
            `EPG source is not a file: ${folder}`
        );
    });

    it('fails a truncated gzip file instead of parsing it as XML', async () => {
        const file = join(dir, 'guide.xml.gz');
        writeFileSync(file, gzipSync(xmltv).subarray(0, 20));

        await expect(
            readAll(await openEpgSourceStream(file, LOCAL))
        ).rejects.toThrow();
    });

    it('rechecks shared channels after the preceding publication before accepting a 304', async () => {
        const url = 'https://epg.example.org/guide.xml';
        const validation = {
            canReuse: jest.fn(() => false),
            receive: jest.fn(),
        };
        requestWithValidatedRedirects
            .mockResolvedValueOnce({
                status: 304,
                data: Readable.from([]),
                finalUrl: url,
                headers: {},
            })
            .mockResolvedValueOnce({
                config: { url },
                status: 200,
                data: Readable.from([xmltv]),
                finalUrl: url,
                headers: {},
            });
        let release!: () => void;
        const wait = new Promise<void>((resolve) => {
            release = resolve;
        });
        const opening = openEpgSourceStream(
            url,
            {},
            validation as unknown as import('@iptvnator/shared/epg-store').EpgRevalidation,
            undefined,
            () => wait
        );
        await new Promise((resolve) => setImmediate(resolve));
        expect(validation.canReuse).not.toHaveBeenCalled();
        release();
        const stream = await opening;
        expect(validation.canReuse).toHaveBeenCalledTimes(1);
        expect(requestWithValidatedRedirects).toHaveBeenCalledTimes(2);
        expect(await readAll(stream!)).toBe(xmltv);
    });

    it('routes remote links through the validated HTTP client', async () => {
        requestWithValidatedRedirects.mockResolvedValue({
            config: { url: 'https://epg.example.org/guide.xml' },
            data: Readable.from([Buffer.from(xmltv)]),
            headers: {},
            status: 200,
        });

        const stream = await openEpgSourceStream(
            'https://epg.example.org/guide.xml',
            { trustedPrivateNetworkEpgUrls: [] }
        );

        await expect(readAll(stream)).resolves.toBe(xmltv);
        expect(requestWithValidatedRedirects).toHaveBeenCalledWith(
            'https://epg.example.org/guide.xml',
            expect.objectContaining({ responseType: 'stream' }),
            { allowPrivateNetworks: false }
        );
    });

    it.each([
        'https://provider.example/xmltv.php?username=user&password=pass',
        'https://epg.example.org/guide.xml.gz',
    ])('identifies as an IPTV player when it downloads %s', async (url) => {
        requestWithValidatedRedirects.mockResolvedValue({
            config: { url },
            data: Readable.from([Buffer.from(xmltv)]),
            headers: {},
            status: 200,
        });

        await readAll(await openEpgSourceStream(url));

        expect(requestWithValidatedRedirects).toHaveBeenCalledWith(
            url,
            expect.objectContaining({
                headers: { 'User-Agent': XTREAM_CLIENT_USER_AGENT },
            }),
            expect.anything()
        );
    });

    it('refuses a local file the main process did not authorize', async () => {
        const file = join(dir, 'guide.xml');
        writeFileSync(file, xmltv);

        await expect(openEpgSourceStream(file)).rejects.toThrow(
            'Local EPG file was not authorized'
        );
        await expect(
            openEpgSourceStream(file, {
                allowLocalFile: 'yes' as unknown as boolean,
            })
        ).rejects.toThrow('Local EPG file was not authorized');
        expect(requestWithValidatedRedirects).not.toHaveBeenCalled();
    });

    it('never reads a relative path from disk', async () => {
        await expect(openEpgSourceStream('guide.xml')).rejects.toThrow();
        expect(requestWithValidatedRedirects).toHaveBeenCalledTimes(1);
    });
});

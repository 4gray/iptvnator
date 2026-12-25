import { Readable } from 'stream';
import type { ParsedChannel, ParsedProgram } from '@iptvnator/shared/epg-parser';

const postMessage = jest.fn();
const insertChannels = jest.fn();
const insertPrograms = jest.fn();
const closeDatabase = jest.fn();
const commitImport = jest.fn();
const revalidation = jest.fn();
const countProgrammes = jest.fn(() => storedPrograms().length);
const openEpgSourceStream = jest.fn();
let grant: (reply: { type: string }) => void;
let handleMessage: (message: {
    type: string;
    url: string;
    deferPublication?: boolean;
}) => Promise<void>;

jest.mock('worker_threads', () => ({
    workerData: {},
    parentPort: {
        once: (_event: string, listener: typeof grant) => {
            grant = listener;
        },
        on: (_event: string, listener: typeof handleMessage) => {
            handleMessage = listener;
        },
        postMessage: (...args: unknown[]) => postMessage(...args),
    },
}));
jest.mock('./worker-runtime-paths', () => ({
    getWorkerDataNativeModuleSearchPaths: () => [],
    getNativeModuleSearchPaths: () => [],
    registerNativeModuleSearchPaths: jest.fn(),
    loadNativeModuleFromSearchPaths: () => jest.fn(),
}));
jest.mock('./epg-database', () => ({
    EpgDatabase: jest.fn().mockImplementation(() => ({
        revalidation,
        createImport: () => ({
            insertChannels,
            insertPrograms,
            countProgrammes,
            commit: commitImport,
        }),
        close: closeDatabase,
    })),
}));
jest.mock('./epg-source-stream', () => ({
    openEpgSourceStream: (...args: unknown[]) => openEpgSourceStream(...args),
}));
jest.mock('../util/network-defaults', () => ({
    applyElectronNetworkDefaults: jest.fn(),
}));
jest.mock('../util/epg-logger', () => ({
    epgLogger: { log: jest.fn(), error: jest.fn() },
}));

import './epg-parser.worker';

const sourceUrl = 'https://example.com/guide.xml';
const channelId = 'café-東京-📺';
const channelName = 'Новости café 東京 📺';
const title = 'Été 日本 🎬';
const description = 'Программа café 東京 📻';
const channelAlias = 'Synthetic Alternate Name';
const xml = `<?xml version="1.0" encoding="UTF-8"?><tv>
<channel id="${channelId}"><display-name>${channelName}</display-name><display-name lang="es">${channelAlias}</display-name></channel>
<programme start="20261015080000 +0000" stop="20261015090000 +0000" channel="${channelId}"><title>${title}</title><desc>${description}</desc></programme>
</tv>`;

function storedChannels(): ParsedChannel[] {
    return insertChannels.mock.calls.flatMap(([channels]) => channels);
}

function storedPrograms(): ParsedProgram[] {
    return insertPrograms.mock.calls.flatMap(([programs]) => programs);
}

describe('EPG worker UTF-8 input', () => {
    beforeEach(() => jest.clearAllMocks());

    it.each([1, 2, 3, 7])(
        'preserves XMLTV identifiers and text with %i-byte chunks',
        async (chunkSize) => {
            const bytes = Buffer.from(xml);
            const chunks: Buffer[] = [];
            for (let offset = 0; offset < bytes.length; offset += chunkSize) {
                chunks.push(bytes.subarray(offset, offset + chunkSize));
            }
            openEpgSourceStream.mockResolvedValue(Readable.from(chunks));

            await handleMessage({ type: 'FETCH_EPG', url: sourceUrl });

            expect(storedChannels()).toEqual([
                expect.objectContaining({
                    id: channelId,
                    displayName: [
                        { lang: '', value: channelName },
                        { lang: 'es', value: channelAlias },
                    ],
                }),
            ]);
            expect(storedPrograms()).toEqual([
                expect.objectContaining({
                    channel: channelId,
                    title: [{ lang: '', value: title }],
                    desc: [{ lang: '', value: description }],
                }),
            ]);
            expect(postMessage).toHaveBeenCalledWith({
                type: 'EPG_COMPLETE',
                url: sourceUrl,
                stats: { totalChannels: 1, totalPrograms: 1 },
            });
            expect(commitImport).toHaveBeenCalledTimes(1);
            expect(closeDatabase).toHaveBeenCalledTimes(1);
        }
    );

    it('reports a stream failure while a UTF-8 character is incomplete', async () => {
        openEpgSourceStream.mockResolvedValue(
            Readable.from(
                (async function* () {
                    yield Buffer.from('<tv><channel id="');
                    yield Buffer.from([0xf0, 0x9f]);
                    throw new Error('interrupted source');
                })()
            )
        );

        await handleMessage({ type: 'FETCH_EPG', url: sourceUrl });

        expect(postMessage).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'EPG_ERROR',
                error: 'interrupted source',
            })
        );
        expect(postMessage).not.toHaveBeenCalledWith(
            expect.objectContaining({ type: 'EPG_COMPLETE' })
        );
        expect(commitImport).not.toHaveBeenCalled();
        expect(insertChannels).not.toHaveBeenCalled();
        expect(closeDatabase).toHaveBeenCalled();
    });

    afterEach(() => jest.restoreAllMocks());

    it.each([
        [1, true, '0', false],
        [99_999, true, '0', false],
        [100_000, true, '0', true],
        [100_000, false, '0', false],
        [100_000, true, '1', false],
    ] as const)(
        'limits overlap to large remote cache imports (%i, remote %s, disabled %s)',
        async (total, remote, disabled, eligible) => {
            jest.replaceProperty(process, 'env', {
                ...process.env,
                IPTVNATOR_DISABLE_EPG_FAST_IMPORT: disabled,
            });
            openEpgSourceStream.mockResolvedValue(
                Readable.from([Buffer.from(xml)])
            );
            countProgrammes.mockReturnValueOnce(total);
            revalidation.mockReturnValueOnce(
                remote ? { save: jest.fn() } : undefined
            );
            await handleMessage({ type: 'FETCH_EPG', url: sourceUrl });
            const event = postMessage.mock.calls.find(
                ([m]) => m.type === 'EPG_COMMIT_START'
            )?.[0];
            expect(event.stats.totalPrograms).toBe(total);
            expect(!!event.canPrepareNext).toBe(eligible);
        }
    );

    it('stages simple XML but waits for writer permission before committing', async () => {
        openEpgSourceStream.mockResolvedValue(
            Readable.from([Buffer.from(xml)])
        );
        const pending = handleMessage({
            type: 'FETCH_EPG',
            url: sourceUrl,
            deferPublication: true,
        });
        await new Promise((resolve) => setImmediate(resolve));
        expect(storedPrograms()).toHaveLength(1);
        expect(postMessage).toHaveBeenCalledWith({
            type: 'EPG_WAIT_FOR_WRITER',
        });
        expect(commitImport).not.toHaveBeenCalled();
        grant({ type: 'EPG_WRITER_READY' });
        await pending;
        expect(commitImport).toHaveBeenCalledTimes(1);
    });

    it('posts EPG_COMMIT_PROGRESS heartbeats during staged commit', async () => {
        openEpgSourceStream.mockResolvedValue(
            Readable.from([Buffer.from(xml)])
        );
        commitImport.mockImplementationOnce(
            (onCommitProgress?: (committedPrograms: number) => void) => {
                onCommitProgress?.(10_000);
                onCommitProgress?.(20_000);
            }
        );

        await handleMessage({ type: 'FETCH_EPG', url: sourceUrl });

        expect(postMessage).toHaveBeenCalledWith({
            type: 'EPG_COMMIT_START',
            stats: { totalChannels: 1, totalPrograms: 1 },
        });
        expect(postMessage).toHaveBeenCalledWith({
            type: 'EPG_COMMIT_PROGRESS',
            committedPrograms: 10_000,
            stats: { totalChannels: 1, totalPrograms: 1 },
        });
        expect(postMessage).toHaveBeenCalledWith({
            type: 'EPG_COMMIT_PROGRESS',
            committedPrograms: 20_000,
            stats: { totalChannels: 1, totalPrograms: 1 },
        });
    });
});

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Playlist } from '@iptvnator/shared/interfaces';
import type {
    PlaylistRefreshWorkerIncomingMessage,
    PlaylistRefreshWorkerMessage,
} from './playlist-refresh.worker.types';
import { createParentPortHarness } from './worker-performance-cancellation.test-helpers';

const M3U = `#EXTM3U x-tvg-url="https://guide.example.test/epg.xml"
#EXTINF:-1 tvg-id="one" group-title="News",Aurora 体育 🎬
https://streams.example.test/one.m3u8
#EXTINF:-1,Éclair
https://streams.example.test/two.m3u8
`;

describe('playlist refresh worker result', () => {
    let directory: string;
    let filePath: string;

    beforeEach(async () => {
        directory = await mkdtemp(join(tmpdir(), 'iptvnator-refresh-worker-'));
        filePath = join(directory, 'list.m3u');
        await writeFile(filePath, M3U);
    });

    afterEach(async () => {
        jest.restoreAllMocks();
        jest.dontMock('worker_threads');
        jest.resetModules();
        await rm(directory, { force: true, recursive: true });
    });

    async function refresh(textResult?: true) {
        const port = createParentPortHarness<
            PlaylistRefreshWorkerIncomingMessage,
            PlaylistRefreshWorkerMessage
        >();
        jest.resetModules();
        jest.doMock('worker_threads', () => ({
            parentPort: port.parentPort,
        }));
        await import('./playlist-refresh.worker');
        await port.getMessageHandler()({
            type: 'request',
            payload: {
                filePath,
                operationId: 'refresh-1',
                playlistId: 'list',
                title: 'List',
                ...(textResult ? { textResult } : {}),
            },
        });
        const response = port.postMessage.mock.calls
            .map(([message]) => message)
            .find((message) => message.type === 'response');
        if (response?.type !== 'response') throw new Error('no response');
        expect(response.success).toBe(true);
        return response.result;
    }

    /** Ids and dates are made anew by every refresh. */
    function comparable(result: unknown) {
        const playlist = result as Playlist & {
            playlist: { items: { id: string }[] };
        };
        return {
            ...playlist,
            _id: '',
            importDate: '',
            lastUsage: '',
            playlist: {
                ...playlist.playlist,
                items: playlist.playlist.items.map((item) => ({
                    ...item,
                    id: '',
                })),
            },
        };
    }

    it('answers with the same playlist as text only when asked to', async () => {
        const asObject = await refresh();
        const asText = (await refresh(true)) as { document: string };

        expect(asObject).toMatchObject({ count: 2, filePath });
        expect(Object.keys(asText)).toEqual(['document']);
        expect(comparable(JSON.parse(asText.document))).toStrictEqual(
            comparable(asObject)
        );
    });

    it('answers with the object when it cannot be turned into text', async () => {
        jest.spyOn(JSON, 'stringify').mockImplementation(() => {
            throw new RangeError('Invalid string length');
        });

        expect(await refresh(true)).toMatchObject({ count: 2, filePath });
    });
});

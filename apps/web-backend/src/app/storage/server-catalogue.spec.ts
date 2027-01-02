import { ServerCatalogue } from './server-catalogue';
import { withTempStorage } from './server-storage.spec-helpers';
import { catalogueQuery } from './catalogue-query';
import { buildCatalogueIndex } from './catalogue-index';
import * as worker from './catalogue-worker';

const source = {
    _id: 'synthetic',
    title: 'Synthetic source',
    serverUrl: 'https://provider.invalid',
    username: 'synthetic',
    count: 0,
    importDate: '',
    lastUsage: '',
    autoRefresh: false,
};

describe('stored catalogue lifetime and ownership', () => {
    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    it('cold artwork never starts or joins full index work; warm exact IDs remain available', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            const titles = Array.from({ length: 5000 }, (_, i) => ({
                stream_id: i + 1,
                name: 'Synthetic ' + i,
                stream_icon: 'https://art.invalid/' + (i + 1) + '.jpg',
            }));
            const fetch = jest.fn(async (_source, _kind, part) => {
                await new Promise((resolve) => setTimeout(resolve, 120));
                return part === 'titles' ? titles : [];
            });
            jest.spyOn(worker, 'buildCatalogueInWorker').mockImplementation(
                async (rows, categories, input) =>
                    buildCatalogueIndex(
                        rows,
                        categories,
                        input.source,
                        input.kind,
                        input.key,
                        input.revision
                    )
            );
            const catalogue = new ServerCatalogue(storage, fetch);
            const ids = JSON.stringify(
                Array.from({ length: 40 }, (_, i) => String(i + 1))
            );
            const query = catalogueQuery({ ids, cacheOnly: '1' });
            const tag = storage.revisions.etag(source._id);
            const began = performance.now();
            expect(await catalogue.page(source._id, query, tag)).toMatchObject({
                items: [],
                lookup: true,
                uncached: true,
                sourceEtag: tag,
            });
            const coldMs = performance.now() - began;
            expect(fetch).not.toHaveBeenCalled();
            const legacyStarted = performance.now();
            const pending = catalogue.page(
                source._id,
                catalogueQuery({ ids }),
                tag
            );
            expect(await catalogue.page(source._id, query, tag)).toMatchObject({
                uncached: true,
            });
            const legacy = await pending;
            const legacyMs = performance.now() - legacyStarted;
            expect(legacy.items).toHaveLength(40);
            expect(fetch).toHaveBeenCalledTimes(2);
            const warmStarted = performance.now();
            expect(await catalogue.page(source._id, query, tag)).toMatchObject({
                items: legacy.items,
                lookup: true,
                sourceEtag: tag,
            });
            const warmMs = performance.now() - warmStarted;
            expect(fetch).toHaveBeenCalledTimes(2);
            storage.playlists.upsert(
                { ...source, username: 'replacement' },
                { keepPayload: false }
            );
            storage.revisions.bump(source._id);
            await expect(
                catalogue.page(source._id, query, tag)
            ).rejects.toMatchObject({ status: 412 });
            expect(
                await catalogue.page(
                    source._id,
                    query,
                    storage.revisions.etag(source._id)
                )
            ).toMatchObject({ uncached: true, items: [] });
            expect(fetch).toHaveBeenCalledTimes(2);
            console.info(
                '40 exact IDs / 5000 synthetic titles, 120ms provider delay each:',
                { coldMs, legacyMs, warmMs }
            );
        }));

    it.each([
        { serverUrl: 'not-a-url' },
        { serverUrl: 'ftp://provider.invalid' },
        { serverUrl: 'https://synthetic@provider.invalid' },
    ])(
        'rejects malformed stored connection before provider work: %o',
        (invalid) =>
            withTempStorage(async (storage) => {
                storage.playlists.upsert(
                    { ...source, ...invalid },
                    { keepPayload: false }
                );
                const fetch = jest.fn();
                const catalogue = new ServerCatalogue(storage, fetch);
                await expect(
                    catalogue.page(
                        source._id,
                        catalogueQuery({}),
                        storage.revisions.etag(source._id)
                    )
                ).rejects.toMatchObject({
                    status: 400,
                    code: 'unsupported_catalogue',
                });
                expect(fetch).not.toHaveBeenCalled();
            })
    );

    it('bounds a hung download and never returns a cancelled cold build', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            jest.useFakeTimers();
            const fetch = jest.fn(
                (_source, _kind, _part, signal: AbortSignal) =>
                    new Promise<unknown>((_, reject) => {
                        signal.addEventListener(
                            'abort',
                            () => reject(signal.reason),
                            { once: true }
                        );
                    })
            );
            const catalogue = new ServerCatalogue(storage, fetch);
            const pending = catalogue.page(
                source._id,
                catalogueQuery({}),
                storage.revisions.etag(source._id)
            );
            const refused = expect(pending).rejects.toMatchObject({
                status: 502,
                code: 'catalogue_unavailable',
            });
            await jest.advanceTimersByTimeAsync(300000);
            await refused;
            expect(fetch).toHaveBeenCalledTimes(1);
            expect(fetch.mock.calls[0][3].aborted).toBe(true);
        }));

    it('closes an index returned from a stale worker after source replacement', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            let publish!: (
                index: ReturnType<typeof buildCatalogueIndex>
            ) => void;
            let entered!: () => void;
            const ready = new Promise<void>((resolve) => {
                entered = resolve;
            });
            const mockedWorker = jest
                .spyOn(worker, 'buildCatalogueInWorker')
                .mockImplementation(() => {
                    entered();
                    return new Promise((resolve) => {
                        publish = resolve;
                    });
                });
            const fetch = jest.fn(async () => []);
            const catalogue = new ServerCatalogue(storage, fetch);
            const pending = catalogue.page(
                source._id,
                catalogueQuery({}),
                storage.revisions.etag(source._id)
            );
            const refused = expect(pending).rejects.toMatchObject({
                status: 409,
                code: 'catalogue_source_changed',
            });
            await ready;
            const input = mockedWorker.mock.calls[0][2];
            const index = buildCatalogueIndex(
                [{ stream_id: 1, name: 'Synthetic old' }],
                [],
                input.source,
                input.kind,
                input.key,
                input.revision
            );
            try {
                storage.playlists.upsert(
                    { ...source, username: 'replacement' },
                    { keepPayload: false }
                );
                publish(index);
                await refused;
                expect(index.db.open).toBe(false);
            } finally {
                if (index.db.open) index.db.close();
            }
        }));
});

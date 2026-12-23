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

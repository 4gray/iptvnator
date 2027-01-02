import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createBrowsingProvider,
    isTransientLibraryError,
    LibraryError,
    ServerCatalogueLibrary,
} from '@iptvnator/tv/data-access';
import { fixture, library, source } from './server-catalog-fixture';

test('a malformed catalogue and a temporary outage both return 502 but only the outage can retain Home tiles', async (t) => {
    fixture(t);
    const fetchFixture = globalThis.fetch;
    let code = 'invalid_catalogue';
    globalThis.fetch = async (input, init) => {
        if (!new URL(String(input)).pathname.endsWith('/catalog'))
            return fetchFixture(input, init);
        return Response.json(
            { status: 502, code, message: 'Synthetic private detail' },
            { status: 502 }
        );
    };
    const signal = new AbortController().signal;
    const client = new ServerCatalogueLibrary(
        library.url,
        library.token,
        library.instanceId
    );
    await assert.rejects(
        client.catalogue(
            source.libraryId,
            {
                kind: 'movie',
                sort: 'recent',
                page: 0,
                limit: 40,
                q: '',
                category: '',
                refresh: false,
            },
            '"generation-1"',
            signal
        ),
        (error: unknown) =>
            error instanceof LibraryError &&
            error.status === 502 &&
            !isTransientLibraryError(error) &&
            !error.message.includes('Synthetic private detail')
    );
    const provider = createBrowsingProvider(
        source,
        {
            clear() {
                /* stateless */
            },
            async request() {
                throw new Error('Unexpected local catalogue request.');
            },
        },
        { library },
        async () => undefined
    );
    try {
        const page = () => provider.catalog('movie', '', 0, '', signal);
        await assert.rejects(
            page(),
            (error: unknown) =>
                error instanceof Error &&
                /Server browsing/.test(error.message) &&
                !isTransientLibraryError(error)
        );
        code = 'catalogue_unavailable';
        await assert.rejects(
            page(),
            (error: unknown) =>
                error instanceof LibraryError &&
                error.status === 502 &&
                isTransientLibraryError(error)
        );
    } finally {
        provider.dispose();
    }
});

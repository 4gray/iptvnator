import { webcrypto } from 'node:crypto';
import { TextEncoder as NodeTextEncoder } from 'node:util';
import {
    XtreamCatalogFingerprints,
    type XtreamCatalogAnswer,
} from './xtream-catalog-fingerprint';

const answer = (
    type: XtreamCatalogAnswer['type'],
    name = 'Sample channel'
): XtreamCatalogAnswer => ({
    type,
    categories: [{ category_id: '1', category_name: 'Sample group' }],
    content: [{ stream_id: 1, name }],
});

describe('XtreamCatalogFingerprints', () => {
    let state: Map<string, string>;
    let status: string;
    let hasContent: boolean;
    let database: ConstructorParameters<typeof XtreamCatalogFingerprints>[0];
    const globals = globalThis as unknown as Record<string, unknown>;
    const original = {
        crypto: Object.getOwnPropertyDescriptor(globalThis, 'crypto'),
        encoder: globals['TextEncoder'],
    };

    const fingerprints = () =>
        new XtreamCatalogFingerprints(database, 'playlist-1');
    /** A finished refresh that downloaded `answers`. */
    const refreshed = async (answers: XtreamCatalogAnswer[]) => {
        const run = fingerprints();
        expect(await run.isUnchanged(answers)).toBe(false);
        await run.store();
    };

    beforeEach(() => {
        localStorage.clear();
        Object.defineProperty(globalThis, 'crypto', {
            configurable: true,
            value: webcrypto,
        });
        globals['TextEncoder'] = NodeTextEncoder;
        state = new Map();
        status = 'completed';
        hasContent = true;
        database = {
            getXtreamImportStatus: jest.fn(async () => status),
            hasXtreamContent: jest.fn(async () => hasContent),
            readAppState: jest.fn(async (key: string) => ({
                value: state.get(key) ?? null,
            })),
            setAppState: jest.fn(async (key: string, value: string) => {
                state.set(key, value);
                return true;
            }),
        } as unknown as typeof database;
    });

    afterEach(() => {
        if (original.crypto)
            Object.defineProperty(globalThis, 'crypto', original.crypto);
        else delete globals['crypto'];
        globals['TextEncoder'] = original.encoder;
        localStorage.clear();
    });

    it('recognises the answer the saved catalog was written from', async () => {
        const answers = [answer('live'), answer('movie')];
        await refreshed(answers);

        expect([...state.keys()]).toEqual([
            'xtream-catalog-fingerprint:playlist-1:live',
            'xtream-catalog-fingerprint:playlist-1:movie',
        ]);
        expect(await fingerprints().isUnchanged(answers)).toBe(true);
    });

    it('sees a change in any section', async () => {
        await refreshed([answer('live'), answer('movie')]);

        expect(
            await fingerprints().isUnchanged([
                answer('live'),
                answer('movie', 'Renamed title'),
            ])
        ).toBe(false);
    });

    it('does not trust a fingerprint the database worker cleared', async () => {
        const answers = [answer('live')];
        await refreshed(answers);
        state.set('xtream-catalog-fingerprint:playlist-1:live', '');

        expect(await fingerprints().isUnchanged(answers)).toBe(false);
    });

    it('does not skip an unfinished import or a catalog without rows', async () => {
        const answers = [answer('live')];
        await refreshed(answers);

        status = 'importing';
        expect(await fingerprints().isUnchanged(answers)).toBe(false);
        status = 'completed';
        hasContent = false;
        expect(await fingerprints().isUnchanged(answers)).toBe(false);
    });

    it('treats a failed read as a change', async () => {
        const answers = [answer('live')];
        await refreshed(answers);
        (database.readAppState as jest.Mock).mockRejectedValue(
            new Error('closed')
        );

        const run = fingerprints();
        expect(await run.isUnchanged(answers)).toBe(false);
        await run.store();
        expect(database.setAppState).toHaveBeenCalledTimes(1);
    });

    it('always replaces behind the kill switch or without WebCrypto', async () => {
        const answers = [answer('live')];
        await refreshed(answers);

        localStorage.setItem('iptvnator.xtreamRefreshSkipUnchanged', 'off');
        expect(await fingerprints().isUnchanged(answers)).toBe(false);
        localStorage.clear();
        Object.defineProperty(globalThis, 'crypto', {
            configurable: true,
            value: {},
        });
        expect(await fingerprints().isUnchanged(answers)).toBe(false);
    });
});

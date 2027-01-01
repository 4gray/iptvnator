import Database from 'better-sqlite3';
import type {
    CatalogueWorkerCommand,
    CatalogueWorkerReply,
} from './catalogue-worker';

/** Exercise the real worker message handler and SQLite codec directly. The
 * router/packaging specs separately run an actual Worker thread; Jest cannot
 * collect its counters, and this fixture also checks the protocol boundaries. */
function workerFixture() {
    const messages: {
        reply: CatalogueWorkerReply;
        transfer?: ArrayBuffer[];
    }[] = [];
    let receive: ((command: CatalogueWorkerCommand) => void) | undefined;
    try {
        jest.isolateModules(() => {
            jest.doMock('node:worker_threads', () => ({
                workerData: {
                    source: {
                        kind: 'xtream',
                        id: 'synthetic',
                        title: 'Synthetic source',
                        username: 'synthetic-user',
                        password: 'synthetic-secret',
                    },
                    kind: 'movie',
                    key: 'synthetic-key',
                    revision: 1,
                    now: 1700000000000,
                },
                parentPort: {
                    on(event: string, callback: typeof receive) {
                        expect(event).toBe('message');
                        receive = callback;
                    },
                    postMessage(
                        reply: CatalogueWorkerReply,
                        transfer?: ArrayBuffer[]
                    ) {
                        messages.push({ reply, transfer });
                    },
                },
            }));
            jest.requireActual('./catalogue-index.worker');
        });
    } finally {
        jest.dontMock('node:worker_threads');
    }
    return {
        messages,
        send(command: CatalogueWorkerCommand) {
            if (!receive) throw new Error('Worker handler was not registered');
            receive(command);
        },
    };
}

describe('catalogue index worker message protocol', () => {
    it('acknowledges each bounded batch then transfers a valid credential-free SQLite index', () => {
        const worker = workerFixture();
        worker.send({
            part: 'titles',
            rows: [
                {
                    stream_id: 7,
                    name: 'Synthetic title',
                    stream_icon:
                        'https://provider.invalid/synthetic-secret/art',
                },
            ],
        });
        worker.send({
            part: 'titles',
            rows: [{ stream_id: 8, name: 'Synthetic second title' }],
        });
        worker.send({
            part: 'categories',
            rows: [{ category_id: '1', category_name: 'Synthetic category' }],
        });
        expect(worker.messages).toEqual([
            { reply: { type: 'ready' }, transfer: undefined },
            { reply: { type: 'ready' }, transfer: undefined },
            { reply: { type: 'ready' }, transfer: undefined },
        ]);
        worker.send({ part: 'build' });
        const built = worker.messages[3];
        expect(built.reply.type).toBe('built');
        if (built.reply.type !== 'built') throw new Error('Missing index');
        expect(built.transfer).toEqual([built.reply.data]);
        expect(built.reply.categories).toEqual([
            { id: '1', name: 'Synthetic category' },
        ]);
        const db = new Database(Buffer.from(built.reply.data), {
            readonly: true,
        });
        try {
            const rows = db
                .prepare('SELECT body FROM titles ORDER BY ordinal')
                .all() as { body: string }[];
            expect(rows.map((row) => JSON.parse(row.body))).toEqual([
                { stream_id: 7, name: 'Synthetic title' },
                { stream_id: 8, name: 'Synthetic second title' },
            ]);
        } finally {
            db.close();
        }
    });

    it('returns only a sanitized error for a completely malformed index', () => {
        const worker = workerFixture();
        worker.send({
            part: 'titles',
            rows: [null, { stream_id: 7, name: { invalid: true } }],
        });
        worker.send({ part: 'build' });
        expect(worker.messages).toEqual([
            { reply: { type: 'ready' }, transfer: undefined },
            { reply: { type: 'error' }, transfer: undefined },
        ]);
    });
});

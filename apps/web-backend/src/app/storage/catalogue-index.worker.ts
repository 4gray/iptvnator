import { parentPort, workerData } from 'node:worker_threads';
import { buildCatalogueIndex } from './catalogue-index';
import type {
    CatalogueWorkerCommand,
    CatalogueWorkerInput,
    CatalogueWorkerReply,
} from './catalogue-worker';

const port = parentPort!;
const input = workerData as CatalogueWorkerInput;
const titles: unknown[] = [];
const categories: unknown[] = [];
port.on('message', (command: CatalogueWorkerCommand) => {
    const send = (reply: CatalogueWorkerReply, transfer?: ArrayBuffer[]) =>
        port.postMessage(reply, transfer);
    if (command.part !== 'build') {
        (command.part === 'titles' ? titles : categories).push(...command.rows);
        send({ type: 'ready' });
        return;
    }
    try {
        const index = buildCatalogueIndex(
            titles,
            categories,
            input.source,
            input.kind,
            input.key,
            input.revision,
            input.now
        );
        try {
            // Dedicated transferable backing store, not a Buffer pool slab.
            const data = Uint8Array.from(index.db.serialize()).buffer;
            send({ type: 'built', data, categories: index.categories }, [data]);
        } finally {
            index.db.close();
        }
    } catch {
        // Provider content and credentials must never enter diagnostic errors.
        send({ type: 'error' });
    }
});

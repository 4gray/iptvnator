import Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import type {
    SourceDefinition,
    XtreamCatalogueQuery,
} from '@iptvnator/shared/interfaces';
import { MAX_INDEX_BYTES, type CatalogueIndex } from './catalogue-index';
import {
    MAX_CATALOGUE_ROWS,
    MAX_CATEGORIES,
    catalogueWorkerRow,
    catalogueWorkerCategory,
} from './catalogue-row';
import { StorageRequestError } from './storage-route-errors';

export interface CatalogueWorkerInput {
    source: SourceDefinition;
    kind: XtreamCatalogueQuery['kind'];
    key: string;
    revision: number;
    now: number;
}
export type CatalogueWorkerCommand =
    { part: 'titles' | 'categories'; rows: unknown[] } | { part: 'build' };
export type CatalogueWorkerReply =
    | { type: 'ready' }
    | { type: 'error' }
    | {
          type: 'built';
          data: ArrayBuffer;
          categories: CatalogueIndex['categories'];
      };

const invalid = () =>
    new StorageRequestError(
        502,
        'invalid_catalogue',
        'Server catalogue unavailable.'
    );
// Never clone the full raw provider response on the request thread. A worker
// acknowledges each small batch before we clone the next one.
const BATCH = 256;
const resourceLimits = { maxOldGenerationSizeMb: 512 };
/** Worker Threads need a real file; Electron packages the hosted main in ASAR. */
export function catalogueWorkerBundlePath(directory: string) {
    const entry = join(
        directory,
        'app',
        'storage',
        'catalogue-index.worker.cjs'
    );
    return entry.replace(
        /([\\/])app\.asar([\\/]hosted-backend[\\/])/,
        '$1app.asar.unpacked$2'
    );
}
function launch(input: CatalogueWorkerInput) {
    const sourceEntry = join(__dirname, 'catalogue-index.worker.ts');
    if (existsSync(sourceEntry)) {
        const requireFromHere = createRequire(__filename);
        const register = requireFromHere.resolve('tsx/cjs/api');
        const bootstrap = `require(${JSON.stringify(register)}).register(); require(${JSON.stringify(sourceEntry)});`;
        return new Worker(bootstrap, {
            resourceLimits,
            eval: true,
            execArgv: [],
            env: {
                ...process.env,
                TSX_TSCONFIG_PATH: resolve(
                    __dirname,
                    '../../../../../tsconfig.base.json'
                ),
            },
            workerData: input,
        });
    }
    return new Worker(catalogueWorkerBundlePath(__dirname), {
        resourceLimits,
        execArgv: [],
        workerData: input,
    });
}

/** Offload CPU-heavy normalization, sort and FTS creation without a disk cache. */
export async function buildCatalogueInWorker(
    raw: unknown,
    categories: unknown,
    input: CatalogueWorkerInput,
    signal: AbortSignal
): Promise<CatalogueIndex> {
    if (
        !Array.isArray(raw) ||
        raw.length > MAX_CATALOGUE_ROWS ||
        !Array.isArray(categories) ||
        categories.length > MAX_CATEGORIES
    )
        throw invalid();
    signal.throwIfAborted();
    const worker = launch({
        ...input,
        source: {
            id: input.source.id,
            title: '',
            kind: 'xtream',
            username: input.source.username,
            password: input.source.password,
        },
    });
    let failed = false;
    let pending:
        | {
              resolve: (reply: CatalogueWorkerReply) => void;
              reject: (error: unknown) => void;
          }
        | undefined;
    const fail = () => {
        failed = true;
        pending?.reject(invalid());
    };
    const abort = () => {
        failed = true;
        pending?.reject(signal.reason);
    };
    worker.on('message', (reply: CatalogueWorkerReply) =>
        pending?.resolve(reply)
    );
    worker.on('error', fail);
    worker.on('exit', fail);
    signal.addEventListener('abort', abort, { once: true });
    const send = async (command: CatalogueWorkerCommand) => {
        signal.throwIfAborted();
        if (failed) throw invalid();
        return new Promise<CatalogueWorkerReply>((resolve, reject) => {
            pending = { resolve, reject };
            worker.postMessage(command);
        }).finally(() => {
            pending = undefined;
        });
    };
    let reply: CatalogueWorkerReply;
    try {
        for (const [part, rows] of [
            ['titles', raw],
            ['categories', categories],
        ] as const) {
            for (let i = 0; i < rows.length; i += BATCH) {
                if (
                    (
                        await send({
                            part,
                            rows: rows
                                .slice(i, i + BATCH)
                                .map(
                                    part === 'titles'
                                        ? (value) =>
                                              catalogueWorkerRow(
                                                  value,
                                                  input.kind
                                              )
                                        : catalogueWorkerCategory
                                ),
                        })
                    ).type !== 'ready'
                )
                    throw invalid();
            }
        }
        reply = await send({ part: 'build' });
        signal.throwIfAborted();
        if (
            reply.type !== 'built' ||
            !reply.data.byteLength ||
            reply.data.byteLength > MAX_INDEX_BYTES
        )
            throw invalid();
    } finally {
        signal.removeEventListener('abort', abort);
        // The caller's bounded build slot remains occupied until this exits,
        // including interruption inside SQLite's synchronous worker task.
        await worker.terminate();
    }
    signal.throwIfAborted();
    // better-sqlite3 supports an in-memory buffer as its database input.
    // The transfer is zero-copy in JS; native deserialize copies bounded SQLite pages.
    const db = new Database(Buffer.from(reply.data), { readonly: true });
    return {
        db,
        bytes: reply.data.byteLength,
        key: input.key,
        revision: input.revision,
        at: input.now,
        categories: reply.categories,
    };
}

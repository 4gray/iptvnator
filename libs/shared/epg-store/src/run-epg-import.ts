import type { Readable } from 'node:stream';
import { StreamingEpgParser } from '@iptvnator/shared/epg-parser';
import { EpgImportCancelledError } from './epg-cancelled';
import type { EpgImportWriter } from './epg-database';
import type { EpgRevalidation } from './epg-revalidation';

export type EpgImportStats = ReturnType<StreamingEpgParser['finish']>;

export interface EpgImportOptions {
    /** Use a fresh, dedicated connection for each source and close it in finally. */
    writer: EpgImportWriter;
    url: string;
    /** Return decoded XML bytes, or undefined for a validated HTTP 304. */
    openSource: (validation?: EpgRevalidation) => Promise<Readable | undefined>;
    waitForWriter?: () => Promise<void>;
    shouldAbort?: () => boolean;
    tryEnterCommit?: () => boolean;
    onProgress?: (stats: EpgImportStats) => void;
    onCommitStart?: (stats: EpgImportStats, hasValidator: boolean) => void;
    onCommitProgress?: (stats: EpgImportStats, committed: number) => void;
}

function parseStream(
    stream: Readable,
    parser: StreamingEpgParser
): Promise<EpgImportStats> {
    // Decode after decompression. Node keeps partial UTF-8 sequences across chunks.
    stream.setEncoding('utf8');
    return new Promise((resolve, reject) => {
        stream.once('error', reject);
        stream.once('close', () => {
            if (!stream.readableEnded)
                reject(new Error('EPG stream closed before end'));
        });
        stream.once('end', () => {
            try {
                resolve(parser.finish());
            } catch (error) {
                reject(error);
            }
        });
        stream.on('data', (chunk: string) => {
            try {
                parser.write(chunk);
            } catch (error) {
                reject(error);
                stream.destroy();
            }
        });
    });
}

/** Stage while downloading. No live rows change until the single publication transaction. */
export async function runEpgImport(
    options: EpgImportOptions
): Promise<EpgImportStats> {
    const { writer, url, shouldAbort, tryEnterCommit = () => true } = options;
    const validation = writer.revalidation(url);
    const stream = await options.openSource(validation);
    if (!stream) {
        if (!validation) throw new Error('Missing EPG response');
        // The opener has already waited for any preceding writer before testing reuse.
        if (shouldAbort?.()) throw new EpgImportCancelledError();
        return validation.confirm(tryEnterCommit);
    }
    try {
        const staged = writer.createImport(url, validation);
        // Two 250-row SQLite inserts per batch. Release slices of decoded
        // XML sooner while keeping the parser's 1,000-programme progress cadence.
        const maxBufferedPrograms =
            process.env['IPTVNATOR_DISABLE_EPG_FAST_IMPORT'] === '1'
                ? undefined
                : 500;
        const parser = new StreamingEpgParser(
            (rows) => staged.insertChannels(rows),
            (rows) => staged.insertPrograms(rows),
            (totalChannels, totalPrograms) =>
                options.onProgress?.({ totalChannels, totalPrograms }),
            undefined,
            undefined,
            maxBufferedPrograms
        );
        const parsed = await parseStream(stream, parser);
        if (!parsed.totalChannels) {
            throw new Error(
                'EPG parse produced 0 channels — feed may be unreachable or unsupported'
            );
        }
        if (options.waitForWriter) await options.waitForWriter();
        if (shouldAbort?.()) throw new EpgImportCancelledError();

        const stats = { ...parsed, totalPrograms: staged.countProgrammes() };
        options.onCommitStart?.(stats, !!validation);
        staged.commit(
            (committed) => options.onCommitProgress?.(stats, committed),
            {
                shouldAbort,
                onBeforeCommit: () => {
                    validation?.save(stats);
                    return tryEnterCommit();
                },
            }
        );
        return stats;
    } finally {
        stream.destroy();
    }
}

import { PassThrough } from 'stream';
import { UpstreamError } from './upstream';

const OBJECT = 0x7b;
const ARRAY = 0x5b;
const WHITESPACE = [0x20, 0x09, 0x0a, 0x0d];
const BYTE_ORDER_MARK = [0xef, 0xbb, 0xbf];

export type ProviderBody =
    | { readonly json: true; readonly stream: NodeJS.ReadableStream }
    | { readonly json: false; readonly body: Buffer };

/** The first byte after a leading byte order mark and JSON whitespace, once it has arrived. */
function firstSignificant(head: Buffer) {
    let mark = 0;
    while (
        mark < BYTE_ORDER_MARK.length &&
        mark < head.length &&
        head[mark] === BYTE_ORDER_MARK[mark]
    )
        mark++;
    if (mark === head.length && mark < BYTE_ORDER_MARK.length) return undefined;
    if (mark < BYTE_ORDER_MARK.length) mark = 0;
    let at = mark;
    while (at < head.length && WHITESPACE.indexOf(head[at]) >= 0) at++;
    return at < head.length ? { at, mark } : undefined;
}

/**
 * Reads a provider body up to its first significant byte. A JSON object or
 * array is relayed as it arrives, without a leading byte order mark, so the
 * TV never holds a catalog list whole; any other body is collected for the
 * route to parse, up to `maxTextBytes`: provider pages and messages are
 * small, and one parsed whole costs a multiple of its size.
 */
export function readProviderBody(
    body: NodeJS.ReadableStream,
    maxTextBytes = Infinity
): Promise<ProviderBody> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        let size = 0;
        let undecided = true;
        const detach = () => {
            body.removeListener('data', onData);
            body.removeListener('end', onEnd);
            body.removeListener('error', onError);
        };
        const onError = (error: Error) => {
            detach();
            reject(error);
        };
        const onEnd = () => {
            detach();
            resolve({ json: false, body: Buffer.concat(chunks) });
        };
        const onData = (chunk: Buffer) => {
            chunks.push(chunk);
            size += chunk.length;
            if (undecided) {
                const head =
                    chunks.length === 1 ? chunk : Buffer.concat(chunks);
                const start = firstSignificant(head);
                if (
                    start &&
                    (head[start.at] === OBJECT || head[start.at] === ARRAY)
                )
                    return relay(head, start.mark);
                if (start) undecided = false;
            }
            if (size <= maxTextBytes) return;
            detach();
            // Without a reader the body would stall until the provider times out.
            body.resume();
            // Its own code: this page is no list, so no list size setting applies.
            reject(
                new UpstreamError(
                    'Provider page exceeds the size this service parses',
                    413,
                    'PROVIDER_PAGE_TOO_LARGE'
                )
            );
        };
        const relay = (head: Buffer, mark: number) => {
            // Pause in the same tick as detaching, or the next chunk would be lost.
            detach();
            body.pause();
            const stream = new PassThrough();
            // The relay listens too; this keeps an early failure from crashing the service.
            stream.on('error', () => undefined);
            // An event rather than destroy(), which on Node 8 ends the relay before it errors.
            body.on('error', (error: Error) => stream.emit('error', error));
            stream.write(head.slice(mark));
            body.pipe(stream);
            resolve({ json: true, stream });
        };
        body.on('data', onData);
        body.on('end', onEnd);
        body.on('error', onError);
    });
}

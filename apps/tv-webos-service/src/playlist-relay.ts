import { PassThrough, type Readable } from 'stream';
import { StringDecoder } from 'string_decoder';
import type { UrlPlaylistImportStream } from '@iptvnator/shared/m3u-utils/url-playlist';
import { UpstreamError } from './upstream';

export interface PlaylistRelay {
    /** The start of the document JSON, through at least the playlist header. */
    readonly prefix: string;
    /** The rest of the document JSON, produced while the playlist arrives. */
    readonly payload: Readable;
}

/**
 * Converts an M3U body into its playlist document JSON while the body
 * arrives, so neither is held whole. Resolves once the playlist header has
 * been read: a body that is not a playlist, or a provider failure before the
 * header, rejects while the caller can still answer with an error status.
 * A later failure is one `error` event on `payload`, which then never ends.
 * A reader that stops reading `payload` pauses the body. The TV parses the
 * document whole, so one longer than `maxBytes` fails like the size limit.
 */
export function relayPlaylist(
    body: Readable,
    playlist: UrlPlaylistImportStream,
    maxBytes = Infinity
): Promise<PlaylistRelay> {
    return new Promise((resolve, reject) => {
        const decoder = new StringDecoder('utf8');
        const payload = new PassThrough();
        // The reply listens too; this keeps a late failure from ending the service.
        payload.on('error', () => undefined);
        let state: 'header' | 'relaying' | 'done' = 'header';
        let sent = 0;
        const fail = (error: Error) => {
            if (state === 'done') return;
            const started = state === 'relaying';
            state = 'done';
            body.pause();
            // An event rather than destroy(), which on Node 8 ends the reply
            // before it errors. It waits a turn: a failure in the same burst as
            // the header comes before the reply listens, and an unheard error
            // would leave the reply open.
            if (started) setImmediate(() => payload.emit('error', error));
            else reject(error);
        };
        const send = (json: string, last: boolean) => {
            sent += Buffer.byteLength(json);
            if (sent > maxBytes)
                return fail(
                    new UpstreamError(
                        'Provider response exceeds the configured size limit',
                        413,
                        'PROVIDER_RESPONSE_TOO_LARGE'
                    )
                );
            if (state === 'header') {
                if (!json && !last) return;
                state = 'relaying';
                resolve({ prefix: json, payload });
                json = '';
            }
            if (last) {
                state = 'done';
                payload.end(json);
            } else if (json && !payload.write(json)) {
                body.pause();
                payload.once('drain', () => {
                    if (state === 'relaying') body.resume();
                });
            }
        };
        body.on('data', (chunk: Buffer) => {
            if (state === 'done') return;
            try {
                send(playlist.write(decoder.write(chunk)), false);
            } catch (error) {
                fail(error as Error);
            }
        });
        body.on('end', () => {
            if (state === 'done') return;
            try {
                send(playlist.write(decoder.end()) + playlist.end(), true);
            } catch (error) {
                fail(error as Error);
            }
        });
        body.on('error', fail);
    });
}

import {
    resolveStalkerPlaybackUrl,
    shouldResolveMovieFileId,
} from '@iptvnator/portal/stalker/client';
import { isStalkerStreamCredentialSafe } from '@iptvnator/shared/interfaces';
import {
    rows,
    text,
    seriesForEpisode,
    type Media,
    type Source,
    type Playback,
} from '@iptvnator/tv/util';
import { stalkerEpisodeCommand, unwrap } from './stalker-series';
import { stalkerStaticPlaybackUrl } from './stalker-favorite-media';
import { stalkerMediaReference } from './favorites-refs';
import {
    StalkerSessionError,
    type StalkerSession,
    type StalkerRequests,
} from './stalker-session';

export function resolveStalkerMedia(
    source: Source,
    session: StalkerSession,
    item: Media,
    signal: AbortSignal,
    hydrate: (
        item: Media,
        signal: AbortSignal,
        requests: StalkerRequests
    ) => Promise<Media>
): Promise<Playback> {
    const requests = session.playbackRequests();
    async function resolve(item: Media, retry = true): Promise<Playback> {
        const original = item;
        const shared = !!(
            item.raw.sharedReference ||
            seriesForEpisode(item)?.raw.sharedReference
        );
        const started = session.generation;
        item = await hydrate(item, signal, requests);
        retry &&= started === session.generation;
        const restart = () => {
            if (!retry)
                throw new Error(
                    'Stalker rejected the repaired playback session.'
                );
            return resolve(original, false);
        };
        const generation = session.generation;
        try {
            let cmd =
                item.kind === 'episode'
                    ? await stalkerEpisodeCommand(
                          requests,
                          source,
                          item,
                          signal
                      )
                    : text(item.raw.cmd);
            if (!cmd) throw new Error('Provider supplied no playback command.');
            if (shouldResolveMovieFileId(item.raw, cmd)) {
                const files = rows(
                    unwrap(
                        await requests.request(
                            {
                                type: 'vod',
                                action: 'get_ordered_list',
                                movie_id: item.providerId,
                                p: 1,
                            },
                            signal
                        )
                    )
                );
                if (!files[0]?.id)
                    throw new Error('Movie has no playable file.');
                cmd = `/media/file_${files[0].id}.mpg`;
            }
            if (shared && generation !== session.generation) return restart();
            let url =
                item.kind !== 'episode'
                    ? stalkerStaticPlaybackUrl(item, cmd)
                    : undefined;
            if (!url) {
                const result = (await requests.request(
                    {
                        type:
                            item.kind === 'live'
                                ? item.raw.origin !== 'itv' &&
                                  stalkerMediaReference(item)?.kind === 'radio'
                                    ? 'radio'
                                    : 'itv'
                                : item.raw.origin === 'series'
                                  ? 'series'
                                  : 'vod',
                        action: 'create_link',
                        cmd,
                        disable_ad: '0',
                        download: '0',
                        ...(item.raw.series && item.kind === 'episode'
                            ? { type: 'vod', series: Number(item.raw.series) }
                            : {}),
                    },
                    signal,
                    shared
                        ? async () => {
                              throw new Error(
                                  'Stalker session changed during playback.'
                              );
                          }
                        : undefined
                )) as { js?: { cmd?: string } };
                if (shared && generation !== session.generation)
                    return restart();
                url = resolveStalkerPlaybackUrl(
                    source.endpoint ?? source.url,
                    cmd,
                    result?.js?.cmd ?? ''
                );
            }
            if (!url || !/^https?:\/\//i.test(url))
                throw new Error('No playable HTTP stream was returned.');
            return {
                ...(item.kind === 'live' ? { item } : {}),
                url,
                requiresHeaders: isStalkerStreamCredentialSafe(
                    source.endpoint ?? source.url,
                    url
                ),
            };
        } catch (failure) {
            if (
                !signal.aborted &&
                retry &&
                !(failure instanceof StalkerSessionError) &&
                generation !== session.generation
            )
                return restart();
            throw failure;
        }
    }
    return resolve(item);
}

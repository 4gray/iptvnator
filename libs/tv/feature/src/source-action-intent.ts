import { type Media, type Source } from '@iptvnator/tv/util';
import { type NavigationOrigin } from './use-route-history';
import type { TvModel } from './use-tv';

export const connection = (s: Source) =>
    JSON.stringify([
        s.id,
        s.provider,
        s.url,
        s.username,
        s.password,
        s.macAddress,
        s.serialNumber,
        s.deviceId1,
        s.deviceId2,
        s.signature1,
        s.signature2,
        s.userAgent,
        s.referrer,
        s.origin,
        s.m3uItems,
    ]);

export interface SourceRequest {
    item: Media;
    intent: 'open' | 'play' | 'previous';
    origin: NavigationOrigin;
    source: string;
    provider: Source['provider'];
    backend: string;
    activated: boolean;
    generation: number;
    context: string;
    retryLabel: string;
}

export function sourceJob(
    item: Media,
    intent: SourceRequest['intent'],
    origin: NavigationOrigin,
    source: Source,
    current: TvModel,
    generation: number,
    context: string
): SourceRequest {
    return {
        item,
        intent,
        origin,
        source: connection(source),
        provider: source.provider,
        backend: JSON.stringify([
            current.data.backend,
            current.data.backendToken,
        ]),
        activated: false,
        generation,
        context,
        retryLabel:
            intent === 'previous'
                ? 'Retry previous channel'
                : current.route.view === 'home'
                  ? 'Retry Home title'
                  : current.route.view === 'history'
                    ? 'Retry History title'
                    : 'Retry favorite',
    };
}

export function sameSourceIntent(
    item: Media,
    intent: SourceRequest['intent'],
    request?: SourceRequest,
    playback?: { job: SourceRequest; inFlight: boolean },
    details?: SourceRequest
) {
    const active =
        request ?? (playback?.inFlight ? playback.job : undefined) ?? details;
    return (
        !!active &&
        active.item.id === item.id &&
        active.item.sourceId === item.sourceId &&
        active.intent === intent
    );
}

export function sourceActionContext(tv: TvModel) {
    return JSON.stringify([
        tv.route.view,
        tv.route.kind,
        tv.data.favoriteScope,
    ]);
}

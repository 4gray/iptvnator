import {
    Injectable,
    InjectionToken,
    type Signal,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import { SettingsStore } from '@iptvnator/services';
import {
    type ChapterSkipSegment,
    type OnlineSkipEpisode,
    onlineSkipCacheKey,
    onlineSkipLookupConsent,
    onlineSkipLookupUrl,
    onlineSkipSegments,
} from '@iptvnator/shared/interfaces';
import type { PlayerSkipSegment } from './player-controls.model';

/**
 * The series episode the surrounding player is showing, provided by a host
 * that knows it (the portal inline player). Absent for movies, live TV and
 * hosts with no TMDB match, where nothing is looked up.
 */
export const PLAYER_SKIP_EPISODE = new InjectionToken<
    Signal<OnlineSkipEpisode | null>
>('PLAYER_SKIP_EPISODE');

/** A lookup that takes longer than this is given up for the session. */
const ONLINE_SKIP_TIMEOUT_MS = 8000;
/**
 * The question about online times is asked at the start of an episode: for
 * this long, and never past its first third, so that it is gone well before
 * the "Up next" card takes the same corner.
 */
const CONSENT_PROMPT_WINDOW_SECONDS = 90;

/**
 * Looks intro and recap times up at TheIntroDB, from the viewer's own
 * device. Answers are kept in memory for the session only, as the service's
 * terms ask, and an episode is requested once: a failure or an unknown
 * episode is remembered as "no times" until the app restarts.
 */
@Injectable({ providedIn: 'root' })
export class OnlineSkipSegmentsService {
    private readonly cache = new Map<string, Promise<ChapterSkipSegment[]>>();

    lookup(
        episode: OnlineSkipEpisode,
        durationSeconds: number
    ): Promise<ChapterSkipSegment[]> {
        const key = onlineSkipCacheKey(episode, durationSeconds);
        let pending = this.cache.get(key);
        if (!pending) {
            pending = this.request(episode, durationSeconds);
            this.cache.set(key, pending);
        }
        return pending;
    }

    private async request(
        episode: OnlineSkipEpisode,
        durationSeconds: number
    ): Promise<ChapterSkipSegment[]> {
        try {
            // No credentials, no referrer: the request carries the episode
            // and nothing about the viewer or the source it plays from.
            const response = await fetch(
                onlineSkipLookupUrl(episode, durationSeconds),
                {
                    credentials: 'omit',
                    // Session-only by the service's terms: nothing on disk.
                    cache: 'no-store',
                    referrerPolicy: 'no-referrer',
                    signal: AbortSignal.timeout(ONLINE_SKIP_TIMEOUT_MS),
                }
            );
            if (!response.ok) {
                return [];
            }
            return onlineSkipSegments(await response.json(), durationSeconds);
        } catch {
            return [];
        }
    }
}

/** What the skip button needs from the online lookup. */
export interface OnlineSkipSegments {
    /** The episode's segments once looked up; null before and without. */
    segments: Signal<readonly PlayerSkipSegment[] | null>;
    /** The viewer has not yet said whether times may be looked up online. */
    consentNeeded: Signal<boolean>;
    answer(allow: boolean): void;
}

export interface OnlineSkipSegmentsDeps {
    /** The host already supplied segments (file chapters): nothing to look up. */
    hostHasSegments: Signal<boolean>;
    durationSeconds: Signal<number>;
    positionSeconds: Signal<number>;
    isLive: Signal<boolean>;
}

/**
 * Online intro times for the skip button, following the viewer's settings.
 * Nothing is requested until `Settings.playerSkipIntroOnline` is `on`;
 * while it is `ask`, `consentNeeded` is raised at the start of an episode
 * the service could be asked about. Call in an injection context.
 */
export function injectOnlineSkipSegments(
    deps: OnlineSkipSegmentsDeps
): OnlineSkipSegments {
    const settings = inject(SettingsStore);
    const service = inject(OnlineSkipSegmentsService);
    const episode = inject(PLAYER_SKIP_EPISODE, { optional: true });
    const found = signal<{
        key: string;
        segments: readonly PlayerSkipSegment[];
    } | null>(null);

    // A saved answer is trusted only once the settings have been read.
    const settingsReady = computed(
        () => settings.initialReadComplete() && !settings.storageFailure()
    );
    const consent = computed(() =>
        onlineSkipLookupConsent(settings.playerSkipIntroOnline?.())
    );
    const target = computed(() => {
        const current = episode?.() ?? null;
        const duration = deps.durationSeconds();
        return current &&
            settingsReady() &&
            settings.playerSkipIntro?.() !== false &&
            !deps.hostHasSegments() &&
            !deps.isLive() &&
            Number.isFinite(duration) &&
            duration > 0
            ? { episode: current, durationSeconds: duration }
            : null;
    });
    const targetKey = computed(() => {
        const current = target();
        return current
            ? onlineSkipCacheKey(current.episode, current.durationSeconds)
            : null;
    });

    effect(() => {
        const key = targetKey();
        if (!key || consent() !== 'on') {
            return;
        }
        const current = untracked(target);
        if (!current) {
            return;
        }
        void service
            .lookup(current.episode, current.durationSeconds)
            .then((segments) => {
                if (untracked(targetKey) === key) {
                    found.set({ key, segments });
                }
            });
    });

    const autoSkip = computed(() => settings.playerAutoSkipIntro?.() === true);
    return {
        segments: computed(() => {
            const current = found();
            if (
                !current?.segments.length ||
                current.key !== targetKey() ||
                consent() !== 'on'
            ) {
                return null;
            }
            // Mapped once per answer and auto-skip setting: the skip logic
            // remembers a skipped segment by its object.
            return current.segments.map((segment) => ({
                ...segment,
                autoSkip: autoSkip(),
            }));
        }),
        consentNeeded: computed(
            () =>
                !!target() &&
                consent() === 'ask' &&
                deps.positionSeconds() <
                    Math.min(
                        CONSENT_PROMPT_WINDOW_SECONDS,
                        deps.durationSeconds() / 3
                    )
        ),
        answer: (allow) => {
            void settings
                .updateSettings({ playerSkipIntroOnline: allow ? 'on' : 'off' })
                .catch(() => undefined);
        },
    };
}

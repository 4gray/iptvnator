import {
    computed,
    DestroyRef,
    effect,
    inject,
    Injectable,
    signal,
    untracked,
    type Signal,
} from '@angular/core';
import {
    XTREAM_DATA_SOURCE,
    XtreamUrlService,
} from '@iptvnator/portal/xtream/data-access';
import { ParentalLockService, SettingsStore } from '@iptvnator/services';
import type {
    LiveChannelCopy,
    PlaybackSourceSearchOffer,
    ResolvedPortalPlayback,
    StreamPassportFacts,
    StreamPassportPriority,
} from '@iptvnator/shared/interfaces';
import { orderLiveCopies } from './stream-passport-rank';
import { liveSourceLabel } from './xtream-live-backup-order';
import {
    livePassportKey,
    XtreamStreamPassports,
} from './xtream-stream-passports';

type Playback = ResolvedPortalPlayback | null;

interface ActiveCopy {
    /** The channel's own stream this copy stands in for. */
    baseUrl: string;
    copy: LiveChannelCopy;
    stream: Pick<
        ResolvedPortalPlayback,
        'streamUrl' | 'liveAutoTsUrl' | 'userAgent' | 'referer' | 'origin'
    >;
}

/** One copy in a list: a playlist can carry the channel more than once. */
export function liveCopyKey(copy: LiveChannelCopy): string {
    return `${copy.playlistId}:${copy.xtreamId}`;
}

/** A copy that neither plays nor fails within this time counts as failed. */
export const LIVE_COPY_START_TIMEOUT_MS = 15_000;

interface CopySearch {
    baseUrl: string;
    /** Position of the copy being tried, from 1. */
    index: number;
    total: number;
    /** Only copies that are surely the same channel (the automatic search). */
    reliableOnly: boolean;
}

/**
 * Backup stream lab: the other Xtream sources that carry the playing live
 * channel, and the copy the viewer switched to. Only the stream changes:
 * the channel, its guide, favourites and history stay the original's. Any
 * new tune or archive playback changes the original stream and ends the
 * copy with it.
 */
@Injectable()
export class XtreamLiveBackup {
    private readonly settings = inject(SettingsStore);
    private readonly dataSource = inject(XTREAM_DATA_SOURCE, {
        optional: true,
    });
    private readonly urls = inject(XtreamUrlService);
    private readonly lock = inject(ParentalLockService, { optional: true });
    readonly passports = inject(XtreamStreamPassports);
    private readonly base = signal<Signal<Playback> | null>(null);
    /** Address of the tuned channel on its own source. */
    private readonly ownUrl = computed(() => this.base()?.()?.streamUrl);
    private readonly active = signal<ActiveCopy | null>(null);
    private readonly found = signal<{
        key: string;
        copies: LiveChannelCopy[];
        ownName: string;
    } | null>(null);

    /** The playing live channel while the lab can look for copies. */
    private readonly channel = computed(() => {
        const identity = this.base()?.()?.catalogIdentity;
        return identity?.type === 'live' &&
            this.settings.liveBackupStreamLab?.() === true &&
            typeof window.electron?.dbFindLiveChannelCopies === 'function'
            ? { playlistId: identity.playlistId, xtreamId: Number(identity.id) }
            : null;
    });
    private readonly channelKey = computed(() => {
        const channel = this.channel();
        // The lock's version is part of the key: copies found while the
        // parental lock was open are looked up again once it closes.
        return channel
            ? `${channel.playlistId}:${channel.xtreamId}:${this.lock?.version() ?? 0}`
            : '';
    });

    readonly copies = computed(() => {
        const found = this.found();
        return found && found.key === this.channelKey() ? found.copies : [];
    });
    readonly ownName = computed(() => this.found()?.ownName ?? '');
    /** The copy that is playing; null on the channel's own stream. */
    readonly activeCopy = computed(() => {
        const active = this.active();
        return active && active.baseUrl === this.ownUrl() ? active : null;
    });
    readonly activeKey = computed(() => {
        const active = this.activeCopy();
        return active ? liveCopyKey(active.copy) : '';
    });
    /** Key of the copy being opened. */
    readonly pendingKey = signal('');
    /** The copy a search found playing, for the message about the switch. */
    readonly landedOn = signal<{
        copy: LiveChannelCopy;
        /** The copy that was on when the search began; null for the own stream. */
        before: LiveChannelCopy | null;
    } | null>(null);
    private searchedFrom: LiveChannelCopy | null = null;
    /** The playing channel on its own source. */
    readonly ownChannel = computed(() => this.channel());

    private readonly searching = signal<CopySearch | null>(null);
    /** Original stream whose copies were all tried without one playing. */
    private readonly exhaustedFor = signal('');
    /** Copies the running search has tried. */
    private tried = new Set<string>();
    private autoSearchedFor = '';
    private tunedUrl: string | undefined;
    /** Stream that failed before its copies were found. */
    private failedEarly = '';
    /** Sources that played or failed since the layout opened. */
    private readonly health = new Map<string, boolean>();
    private watchdog: ReturnType<typeof setTimeout> | null = null;

    /** Position in the running search for a copy that plays. */
    readonly searchProgress = computed(() => {
        const search = this.searching();
        return search && search.baseUrl === this.ownUrl()
            ? { index: search.index, total: search.total }
            : null;
    });
    /** What the error screen offers; null when the channel has no copies. */
    readonly searchOffer = computed<PlaybackSourceSearchOffer | null>(() => {
        const total = this.copies().length;
        return total > 0
            ? {
                  total,
                  exhausted: this.exhaustedFor() === this.ownUrl(),
              }
            : null;
    });
    private readonly options = computed(
        () => this.settings.resolvedLabs?.().liveBackupStreamOptions
    );
    /** Look for a copy by itself when the stream fails. */
    readonly autoSwitch = computed(() => this.options()?.autoSwitch !== false);
    /** What a search tries first. */
    readonly priority = computed<StreamPassportPriority>(
        () => this.options()?.priority ?? 'stable'
    );
    /** The stream the player is on: its source and id, as stable text. */
    private readonly playingKey = computed(() => {
        const channel = this.channel();
        const item = this.activeCopy()?.copy ?? channel;
        return channel && item && this.ownUrl()
            ? JSON.stringify([item.playlistId, item.xtreamId])
            : '';
    });

    constructor() {
        effect(() => {
            const key = this.channelKey();
            untracked(() => void this.load(key));
        });
        // A new tune or an archive start ends the copy for good: returning
        // to the channel later starts on its own source again.
        effect(() => {
            const url = this.ownUrl();
            untracked(() => {
                if (this.active() && this.active()?.baseUrl !== url) {
                    this.active.set(null);
                }
                if (this.tunedUrl !== url) {
                    this.tunedUrl = url;
                    this.autoSearchedFor = '';
                    this.exhaustedFor.set('');
                    this.endSearch();
                }
            });
        });
        // Every turn to another stream opens a new start in its passport.
        effect(() => {
            const key = this.playingKey();
            this.ownUrl();
            untracked(() => {
                const [playlistId, xtreamId] = key ? JSON.parse(key) : [];
                this.passports.begin(
                    key ? livePassportKey(playlistId, xtreamId) : null
                );
            });
        });
        inject(DestroyRef).onDestroy(() => this.clearWatchdog());
    }

    /** The stored passport of a copy, or of the channel's own stream. */
    passportOf(item: { playlistId: string; xtreamId: number } | null) {
        return item
            ? this.passports.of(livePassportKey(item.playlistId, item.xtreamId))
            : undefined;
    }

    setAutoSwitch(autoSwitch: boolean): void {
        this.setOptions({ autoSwitch });
    }

    setPriority(priority: StreamPassportPriority): void {
        this.setOptions({ priority });
    }

    private setOptions(
        change: Partial<{
            autoSwitch: boolean;
            priority: StreamPassportPriority;
        }>
    ): void {
        const labs = this.settings.resolvedLabs?.();
        if (!labs) return;
        const liveBackupStreamOptions = {
            autoSwitch: this.autoSwitch(),
            priority: this.priority(),
            ...change,
        };
        // A save that fails must not leave the control on an unsaved choice.
        void this.settings
            .updateSettings({ labs: { ...labs, liveBackupStreamOptions } })
            .catch(() => this.settings.updateSettings({ labs }))
            .catch(() => undefined);
    }

    /** The viewer picked a source in the menu: that ends a running search. */
    choose(copy: LiveChannelCopy | null): Promise<void> {
        this.endSearch();
        return this.select(copy);
    }

    /**
     * Tries the copies one by one and stays on the first that plays. Sources
     * that played since the layout opened go first, failed ones last.
     */
    findWorking(reliableOnly = false): void {
        const baseUrl = this.ownUrl();
        if (!baseUrl || this.copies().length === 0) return;
        // The copy that is on is not tried again: the viewer asks for another.
        const on = this.activeKey();
        this.searchedFrom = this.activeCopy()?.copy ?? null;
        this.tried = new Set(on ? [on] : []);
        this.exhaustedFor.set('');
        this.searching.set(null);
        void this.tryNext(baseUrl, reliableOnly);
    }

    /** The player reports that the current stream does not play. */
    onPlaybackFailed(): void {
        const baseUrl = this.ownUrl();
        if (!baseUrl) return;
        this.passports.failed();
        const active = this.activeCopy();
        if (active) this.health.set(active.copy.playlistId, false);
        const search = this.searching();
        if (this.found()?.key !== this.channelKey()) {
            this.failedEarly = baseUrl;
        } else if (search?.baseUrl === baseUrl) {
            void this.tryNext(baseUrl, search.reliableOnly);
        } else if (
            this.autoSwitch() &&
            this.autoSearchedFor !== baseUrl &&
            this.copies().length > 0
        ) {
            this.autoSearchedFor = baseUrl;
            this.findWorking(true);
        }
    }

    /** The player reports that the current stream plays. */
    onPlaybackStarted(): void {
        this.passports.started();
        const active = this.activeCopy();
        if (active) this.health.set(active.copy.playlistId, true);
        if (active && this.searching()) {
            this.landedOn.set({ copy: active.copy, before: this.searchedFrom });
        }
        if (active || !this.searching()) this.endSearch();
    }

    /** A stream that played broke off; the engine may bring it back. */
    onStreamDropped(): void {
        this.passports.dropped();
    }

    /** What the playing stream delivered, read after it played a while. */
    onStreamFacts(facts: StreamPassportFacts): void {
        this.passports.facts(facts);
    }

    private async tryNext(
        baseUrl: string,
        reliableOnly: boolean
    ): Promise<void> {
        this.clearWatchdog();
        const candidates = orderLiveCopies(
            this.copies().filter(
                (copy) =>
                    !this.tried.has(liveCopyKey(copy)) &&
                    (!reliableOnly || copy.match === 'reliable')
            ),
            this.health,
            (copy) => this.passportOf(copy),
            this.priority()
        );
        const next = candidates[0];
        if (!next) {
            this.searching.set(null);
            if (!reliableOnly) this.exhaustedFor.set(baseUrl);
            await this.select(null);
            return;
        }
        this.tried.add(liveCopyKey(next));
        this.searching.set({
            baseUrl,
            index: (this.searching()?.index ?? 0) + 1,
            total: (this.searching()?.index ?? 0) + candidates.length,
            reliableOnly,
        });
        await this.select(next);
        if (this.searching()?.baseUrl !== baseUrl) return;
        if (this.activeKey() !== liveCopyKey(next)) {
            if (this.ownUrl() === baseUrl)
                await this.tryNext(baseUrl, reliableOnly);
            else this.searching.set(null);
            return;
        }
        this.watchdog = setTimeout(() => {
            if (this.activeKey() === liveCopyKey(next)) this.onPlaybackFailed();
        }, LIVE_COPY_START_TIMEOUT_MS);
    }

    private endSearch(): void {
        this.clearWatchdog();
        this.searching.set(null);
    }

    private clearWatchdog(): void {
        if (this.watchdog) clearTimeout(this.watchdog);
        this.watchdog = null;
    }

    /** What the player plays: the original, or the chosen copy's stream. */
    connect(base: Signal<Playback>): Signal<Playback> {
        this.base.set(base);
        return computed(() => {
            const playback = base();
            const active = this.activeCopy();
            return playback && active
                ? { ...playback, ...active.stream }
                : playback;
        });
    }

    /** Switches to a copy; `null` returns to the channel's own stream. */
    private async select(copy: LiveChannelCopy | null): Promise<void> {
        const baseUrl = this.ownUrl();
        if (!copy || !baseUrl) {
            this.pendingKey.set('');
            this.active.set(null);
            return;
        }
        const key = liveCopyKey(copy);
        this.pendingKey.set(key);
        const playlist = await this.playlist(copy.playlistId);
        if (this.pendingKey() !== key) return;
        this.pendingKey.set('');
        if (this.ownUrl() !== baseUrl) return;
        const streamUrl =
            playlist?.serverUrl && playlist.username
                ? this.urls.constructLiveUrl(playlist, copy.xtreamId)
                : '';
        if (!playlist || !streamUrl) return;
        this.active.set({
            baseUrl,
            copy,
            stream: {
                streamUrl,
                liveAutoTsUrl: this.urls.constructAutoLiveTsUrl(
                    playlist,
                    copy.xtreamId
                ),
                userAgent: playlist.userAgent,
                referer: playlist.referrer,
                origin: playlist.origin,
            },
        });
    }

    private async playlist(id: string) {
        return (
            (await this.dataSource?.getPlaylist(id).catch(() => null)) ?? null
        );
    }

    private async load(key: string): Promise<void> {
        const channel = this.channel();
        if (!key || !channel) {
            this.found.set(null);
            return;
        }
        if (this.found()?.key === key) return;
        const [copies, own] = await Promise.all([
            window.electron.dbFindLiveChannelCopies(channel).catch(() => []),
            this.playlist(channel.playlistId),
        ]);
        if (this.channelKey() !== key) return;
        this.found.set({
            key,
            copies: (Array.isArray(copies) ? copies : []).map((copy) => ({
                ...copy,
                playlistName: liveSourceLabel(copy.playlistName),
            })),
            ownName: liveSourceLabel(own?.name ?? own?.title ?? ''),
        });
        void this.passports.load(
            [channel, ...this.copies()].map((item) =>
                livePassportKey(item.playlistId, item.xtreamId)
            )
        );
        const active = this.active();
        if (
            active &&
            !this.copies().some(
                (copy) => liveCopyKey(copy) === liveCopyKey(active.copy)
            )
        ) {
            this.endSearch();
            this.active.set(null);
        }
        if (this.failedEarly && this.failedEarly === this.ownUrl()) {
            this.failedEarly = '';
            this.onPlaybackFailed();
        } else {
            this.failedEarly = '';
        }
    }
}

import { Injectable, Injector, computed, inject } from '@angular/core';
import { Store } from '@ngrx/store';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import type { SourceRank } from '@iptvnator/services/catalog-title-match';
import type { PlaylistMeta, SourceStatus } from '@iptvnator/shared/interfaces';
import { SourceStatusService } from './source-status.service';

export interface SourceChoiceOptions {
    /** The source the user is browsing: a title it holds opens there. */
    readonly currentPlaylistId?: string | null;
    /**
     * Whether a copy in a source that does not answer may still be chosen
     * when there is no other. A rail leaves such a title out.
     */
    readonly allowUnreachable?: boolean;
}

/** Reasons that come from the server itself, not from the way to it. */
const ANSWERED_REASONS = new Set(['auth', 'http', 'invalid']);
/**
 * Checks that start together settle within this time of each other: a
 * cached success may be a minute old, a timeout takes up to 20 seconds.
 */
const SAME_ROUND_MS = 2 * 60_000;

/**
 * Which source a title should open in when several hold it: the one being
 * browsed, then those that answer, then those nothing is known about, then
 * those that do not answer. A source whose account has expired or is
 * disabled plays nothing and is never chosen.
 *
 * It reads what the Sources page knows (`SourceStatusService`), including
 * the last result kept from an earlier session. The checks themselves are
 * started by `keepChosenSourcesChecked`.
 */
@Injectable({ providedIn: 'root' })
export class SourceChoiceService {
    private readonly injector = inject(Injector);
    /**
     * Resolved with the first match to rank: every detail page and the
     * dashboard ask for a ranking, most never have two copies to compare,
     * and the browser build has none.
     */
    private readonly status = computed(() =>
        this.injector.get(SourceStatusService)
    );
    private readonly playlists = computed(() =>
        this.injector.get(Store).selectSignal(selectAllPlaylistsMeta)
    );

    /** Every network source with its status, by playlist ID. */
    readonly sources = computed(() => {
        const sources = new Map<
            string,
            { playlist: PlaylistMeta; status: SourceStatus }
        >();
        for (const playlist of this.playlists()()) {
            const status = this.status().statusOf(playlist);
            if (status) {
                sources.set(playlist._id, { playlist, status });
            }
        }
        return sources;
    });

    /** When any source was last seen answering. */
    private readonly lastSuccessAt = computed(() =>
        Math.max(
            0,
            ...[...this.sources().values()].map(({ status }) =>
                status.reachability === 'ok' ? (status.checkedAt ?? 0) : 0
            )
        )
    );

    /** Reactive: call the returned function inside a `computed`. */
    rankOf(
        options: SourceChoiceOptions = {}
    ): (copy: { readonly playlistId: string }) => SourceRank | null {
        return ({ playlistId }) =>
            this.rank(
                this.sources().get(playlistId)?.status,
                playlistId === options.currentPlaylistId,
                options.allowUnreachable === true
            );
    }

    /**
     * Whether a rail may open its titles in this source: for the part of a
     * "Similar" rail a page lists from the source being browsed. Reactive.
     */
    opensIn(playlistId: string): boolean {
        return (
            this.rank(this.sources().get(playlistId)?.status, true, false) !==
            null
        );
    }

    /**
     * The source's status for a list that shows it. A failure that may be the
     * connection's counts as unknown. Reactive.
     */
    knownStatus(playlistId: string): SourceStatus | undefined {
        const status = this.sources().get(playlistId)?.status;
        return status?.reachability === 'bad' && !this.isConfirmed(status)
            ? { reachability: 'unknown' }
            : status;
    }

    private rank(
        status: SourceStatus | undefined,
        current: boolean,
        allowUnreachable: boolean
    ): SourceRank | null {
        if (
            status?.reachability === 'expired' ||
            (status?.reachability === 'bad' && status.reason === 'disabled')
        ) {
            return null;
        }
        if (status?.reachability === 'bad') {
            return allowUnreachable || !this.isConfirmed(status)
                ? { group: 2, order: 0 }
                : null;
        }
        if (current) {
            return { group: 0, order: 0 };
        }
        return { group: 1, order: status?.reachability === 'ok' ? 0 : 1 };
    }

    /**
     * Whether a failure is the source's own. Without a connection every
     * check fails the same way, and that must not empty the rails: a
     * network failure counts only when another source answered in the same
     * round of checks or later.
     */
    private isConfirmed(status: SourceStatus): boolean {
        return (
            ANSWERED_REASONS.has(status.reason ?? '') ||
            this.lastSuccessAt() >= (status.checkedAt ?? 0) - SAME_ROUND_MS
        );
    }
}

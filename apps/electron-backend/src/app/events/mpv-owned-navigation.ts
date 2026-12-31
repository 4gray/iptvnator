import type { ExternalPlayerNavigationEvent } from '@iptvnator/shared/interfaces';

export interface MpvNavigationMessage {
    event?: string;
    playlist_entry_id?: number;
    reason?: string;
    args?: unknown;
    id?: number;
    name?: string;
    data?: unknown;
    request_id?: number;
    error?: string;
}

/** One app-issued loadfile owns one playlist entry, never its redirects or
 * a later file started by another command. No URL or content reaches this
 * observer; only the exact load reply's opaque playlist entry is accepted. */
export class MpvOwnedNavigation {
    private state: 'awaiting-start' | 'starting' | 'loaded' | 'retired' =
        'awaiting-start';

    private subscriptionReady = false;
    private singletonVerified = false;
    private eofSubscriptionReady = false;
    private sawNotEof = false;
    private managedReady = false;
    private ended = false;
    private autoplayCancelled = false;
    private autoplayRequested = false;

    constructor(
        private readonly entryId: number,
        private readonly subscriptionId: number,
        private readonly eofSubscriptionId?: number
    ) {
        if (!Number.isSafeInteger(entryId) || entryId <= 0) this.retire();
    }

    retire(): void {
        this.state = 'retired';
    }

    acceptsState(): boolean {
        return this.state !== 'retired';
    }

    requestNext(): boolean {
        return (
            this.state === 'loaded' &&
            this.subscriptionReady &&
            this.singletonVerified
        );
    }

    observe(
        event: MpvNavigationMessage
    ): ExternalPlayerNavigationEvent['type'] | undefined {
        if (this.state === 'retired') return;
        const subscription = this.observeSubscription(event);
        if (subscription) return subscription === 'ended' ? 'ended' : undefined;
        if (event.event === 'start-file') {
            if (event.playlist_entry_id === this.entryId) {
                if (this.state === 'awaiting-start') this.state = 'starting';
                else this.retire();
            } else if (this.state !== 'awaiting-start') this.retire();
            return;
        }
        if (event.event === 'file-loaded') {
            if (this.state === 'starting') this.state = 'loaded';
            return;
        }
        if (
            event.event === 'end-file' &&
            event.playlist_entry_id === this.entryId
        ) {
            const ended =
                this.requestNext() &&
                event.reason === 'eof' &&
                !this.ended &&
                !this.autoplayCancelled;
            this.retire();
            return ended ? 'ended' : undefined;
        }
        if (event.event === 'shutdown') this.retire();
        if (this.requestNext()) return this.navigationMessage(event);
        return undefined;
    }
    private observeSubscription(
        event: MpvNavigationMessage
    ): 'handled' | 'ended' | undefined {
        if (
            this.eofSubscriptionId !== undefined &&
            event.request_id === this.eofSubscriptionId
        ) {
            if (event.error === 'success') this.eofSubscriptionReady = true;
            return 'handled';
        }
        if (event.request_id === this.subscriptionId) {
            if (event.error === 'success') this.subscriptionReady = true;
            else this.retire();
            return 'handled';
        }
        if (
            event.event === 'property-change' &&
            event.id === this.subscriptionId
        ) {
            this.verifyPlaylist(event);
            return 'handled';
        }
        if (
            event.event === 'property-change' &&
            this.eofSubscriptionId !== undefined &&
            event.id === this.eofSubscriptionId
        )
            return this.observeEof(event) ?? 'handled';
        return undefined;
    }

    /** Holding the exact loaded file retains manual controls after EOF.
     * Only a verified false-to-true transition can produce the single event. */
    private observeEof(event: MpvNavigationMessage): 'ended' | undefined {
        if (event.name !== 'eof-reached' || !this.eofSubscriptionReady) return;
        if (
            event.data === false &&
            (this.state === 'starting' || this.state === 'loaded')
        )
            this.sawNotEof = true;
        if (
            event.data === true &&
            this.sawNotEof &&
            this.managedReady &&
            this.requestNext() &&
            !this.ended
        ) {
            this.ended = true;
            if (!this.autoplayCancelled) return 'ended';
        }
        return undefined;
    }

    private verifyPlaylist(event: MpvNavigationMessage): void {
        const playlist = event.data;
        if (
            event.name !== 'playlist' ||
            !Array.isArray(playlist) ||
            playlist.length !== 1 ||
            !playlist[0] ||
            typeof playlist[0] !== 'object' ||
            playlist[0].id !== this.entryId
        )
            this.retire();
        else this.singletonVerified = true;
    }

    private navigationMessage(
        event: MpvNavigationMessage
    ): ExternalPlayerNavigationEvent['type'] | undefined {
        if (
            event.event !== 'client-message' ||
            (event.playlist_entry_id !== undefined &&
                event.playlist_entry_id !== this.entryId) ||
            !Array.isArray(event.args) ||
            event.args.length !== 2 ||
            event.args[1] !== String(this.entryId)
        )
            return undefined;
        if (event.args[0] === 'iptvnator-next') return 'next-requested';
        if (event.args[0] === 'iptvnator-previous') return 'previous-requested';
        if (event.args[0] === 'iptvnator-managed-ready') {
            this.managedReady = true;
            return undefined;
        }
        if (event.args[0] === 'iptvnator-managed-retired') {
            this.retire();
            return undefined;
        }
        if (event.args[0] === 'iptvnator-cancel-autoplay') {
            if (this.autoplayCancelled) return undefined;
            this.autoplayCancelled = true;
            return 'cancel-autoplay';
        }
        if (
            event.args[0] === 'iptvnator-autoplay' &&
            !this.autoplayCancelled &&
            !this.autoplayRequested
        ) {
            this.autoplayRequested = true;
            return 'autoplay-requested';
        }
        return undefined;
    }
}

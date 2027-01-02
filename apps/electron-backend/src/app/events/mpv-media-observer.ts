import {
    MpvOwnedNavigation,
    type MpvNavigationMessage,
} from './mpv-owned-navigation';
import type { MpvIpcCommandOptions, MpvMediaOutcome } from './mpv-ipc-command';

export interface MpvIpcMediaMessage extends MpvNavigationMessage {
    playlist_insert_id?: number;
    playlist_insert_num_entries?: number;
}

export function readEntryId(value: unknown): number | undefined {
    if (
        value &&
        typeof value === 'object' &&
        'playlist_entry_id' in value &&
        typeof value.playlist_entry_id === 'number'
    )
        return value.playlist_entry_id;
    return undefined;
}

/** Existing guide media readiness follows explicit redirects; navigation
 * instead admits only the original, singleton app-issued entry. */
export class MpvMediaObserver {
    private readonly expected: { first: number; last: number }[];
    private startedEntry: number | undefined;
    private readonly endedEntries = new Set<number>();
    private readonly navigation?: MpvOwnedNavigation;

    constructor(
        private readonly entry: number,
        private readonly media: NonNullable<MpvIpcCommandOptions['media']>,
        private readonly publishMedia: (outcome: MpvMediaOutcome) => void,
        private readonly finishMedia: (outcome: MpvMediaOutcome) => void,
        private readonly waitingForLoad: () => boolean,
        readonly subscriptionId?: number,
        readonly eofSubscriptionId?: number
    ) {
        this.expected = [{ first: entry, last: entry }];
        if (subscriptionId !== undefined)
            this.navigation = new MpvOwnedNavigation(
                entry,
                subscriptionId,
                eofSubscriptionId
            );
    }

    acceptsNavigationState(): boolean {
        return (
            !this.media.signal.aborted &&
            this.navigation?.acceptsState() === true
        );
    }

    navigationEntry(): number | undefined {
        return !this.media.signal.aborted && this.navigation?.requestNext()
            ? this.entry
            : undefined;
    }

    requestNavigation(direction: 'next' | 'previous' = 'next'): boolean {
        if (this.navigationEntry() === undefined) return false;
        this.media.onNavigation?.(
            this.entry,
            direction === 'previous' ? 'previous-requested' : 'next-requested'
        );
        return true;
    }

    retireNavigation(): void {
        this.navigation?.retire();
    }

    observe(event: MpvIpcMediaMessage): void {
        const action = this.navigation?.observe(event);
        if (action && !this.media.signal.aborted)
            this.media.onNavigation?.(this.entry, action);
        if (event.event === 'start-file') {
            this.startedEntry = readEntryId(event);
            if (
                this.startedEntry !== undefined &&
                this.endedEntries.delete(this.startedEntry)
            )
                this.expected.push({
                    first: this.startedEntry,
                    last: this.startedEntry,
                });
        }
        const entry =
            event.event === 'file-loaded'
                ? this.startedEntry
                : readEntryId(event);
        if (entry === undefined) return;
        const index = this.expected.findIndex(
            ({ first, last }) => entry >= first && entry <= last
        );
        if (index < 0) {
            if (event.event === 'start-file' && !this.waitingForLoad())
                this.publishMedia(undefined);
            return;
        }
        if (event.event === 'file-loaded') this.publishMedia(true);
        else if (event.event === 'end-file') this.endEntry(event, entry, index);
    }

    private endEntry(
        event: MpvIpcMediaMessage,
        entry: number,
        index: number
    ): void {
        const [range] = this.expected.splice(index, 1);
        if (range.first < entry)
            this.expected.push({ first: range.first, last: entry - 1 });
        if (entry < range.last)
            this.expected.push({ first: entry + 1, last: range.last });
        const first = event.playlist_insert_id;
        const count = event.playlist_insert_num_entries;
        if (event.reason === 'redirect') {
            if (
                typeof first === 'number' &&
                typeof count === 'number' &&
                Number.isSafeInteger(first) &&
                Number.isSafeInteger(count) &&
                first > 0 &&
                count > 0 &&
                Number.isSafeInteger(first + count - 1)
            )
                this.expected.push({ first, last: first + count - 1 });
            else this.finishMedia(undefined);
        } else {
            this.endedEntries.add(entry);
            if (!this.waitingForLoad() || this.expected.length === 0)
                this.publishMedia(false);
        }
    }
}

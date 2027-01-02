import {
    CdkConnectedOverlay,
    CdkOverlayOrigin,
    type ConnectedPosition,
} from '@angular/cdk/overlay';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { MatSlideToggle } from '@angular/material/slide-toggle';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { NotificationService } from '@iptvnator/services';
import {
    STREAM_PASSPORT_PRIORITIES,
    type LiveChannelCopy,
    type StreamPassport,
    type StreamPassportPriority,
} from '@iptvnator/shared/interfaces';
import {
    passportFactLabels,
    passportPictureLabel,
    passportStartsSummary,
} from './stream-passport-rank';
import { liveCopyKey, XtreamLiveBackup } from './xtream-live-backup';

/** What a source row shows of its stream passport. */
function describePassport(passport: StreamPassport | undefined) {
    const [picture, ...rest] = passport?.facts?.height
        ? passportFactLabels(passport.facts)
        : ['', ...passportFactLabels(passport?.facts)];
    return {
        picture,
        facts: rest.join(' · '),
        starts: passportStartsSummary(passport),
    };
}

/**
 * Backup stream lab: the button under the live player and its panel with
 * the channel's copies in the viewer's other sources.
 */
@Component({
    selector: 'app-xtream-live-sources',
    templateUrl: './xtream-live-sources.component.html',
    styleUrl: './xtream-live-sources.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        CdkConnectedOverlay,
        CdkOverlayOrigin,
        MatIcon,
        MatSlideToggle,
        MatTooltip,
        TranslatePipe,
    ],
})
export class XtreamLiveSourcesComponent {
    readonly backup = inject(XtreamLiveBackup);
    private readonly notifications = inject(NotificationService);
    readonly key = liveCopyKey;
    readonly isOpen = signal(false);
    readonly priorities = STREAM_PASSPORT_PRIORITIES;
    readonly priorityLabels: Record<StreamPassportPriority, string> = {
        stable: 'PORTALS.LIVE_BACKUP.PRIORITY_STABLE',
        picture: 'PORTALS.LIVE_BACKUP.PRIORITY_PICTURE',
        fast: 'PORTALS.LIVE_BACKUP.PRIORITY_FAST',
    };
    /** The channel's own stream, then its copies, each with its passport. */
    readonly own = computed(() =>
        describePassport(this.backup.passportOf(this.backup.ownChannel()))
    );
    readonly rows = computed(() =>
        this.backup.copies().map((copy) => ({
            copy,
            passport: describePassport(this.backup.passportOf(copy)),
        }))
    );

    constructor() {
        // A search that landed on a copy says where, and what the picture
        // is now when both passports know it.
        effect(() => {
            const landed = this.backup.landedOn();
            if (landed) {
                untracked(() => this.announce(landed.copy, landed.before));
            }
        });
    }

    private announce(
        copy: LiveChannelCopy,
        previous: LiveChannelCopy | null
    ): void {
        const backup = this.backup;
        const now = passportPictureLabel(backup.passportOf(copy)?.facts);
        const before = passportPictureLabel(
            backup.passportOf(previous ?? backup.ownChannel())?.facts
        );
        const source = copy.playlistName;
        if (now && before && now !== before) {
            this.notifications.info('PORTALS.LIVE_BACKUP.SWITCHED_PICTURE', {
                source,
                now,
                before,
            });
        } else {
            this.notifications.info('PORTALS.LIVE_BACKUP.SWITCHED', { source });
        }
    }

    /**
     * Below the button, right edges aligned: the button sits under the video
     * with the guide beneath it. The panel flips above when the window is
     * short. Each position names itself so the tail can mirror.
     */
    readonly positions: ConnectedPosition[] = [
        {
            originX: 'end',
            originY: 'bottom',
            overlayX: 'end',
            overlayY: 'top',
            offsetY: 12,
            panelClass: 'live-sources-pop--below',
        },
        {
            originX: 'end',
            originY: 'top',
            overlayX: 'end',
            overlayY: 'bottom',
            offsetY: -12,
            panelClass: 'live-sources-pop--above',
        },
    ];
    /** Header, switch and two rows; less than this and the panel flips. */
    readonly minPanelHeight = 260;

    toggle(): void {
        this.isOpen.update((open) => !open);
    }

    close(): void {
        this.isOpen.set(false);
    }

    onKeydown(event: KeyboardEvent): void {
        if (event.key === 'Escape') this.close();
    }

    choose(copy: LiveChannelCopy | null): void {
        this.close();
        void this.backup.choose(copy);
    }

    findWorking(): void {
        this.close();
        this.backup.findWorking();
    }
}

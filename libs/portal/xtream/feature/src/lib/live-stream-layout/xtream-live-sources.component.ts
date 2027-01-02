import {
    CdkConnectedOverlay,
    CdkOverlayOrigin,
    type ConnectedPosition,
} from '@angular/cdk/overlay';
import {
    ChangeDetectionStrategy,
    Component,
    inject,
    signal,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { MatSlideToggle } from '@angular/material/slide-toggle';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import type { LiveChannelCopy } from '@iptvnator/shared/interfaces';
import { liveCopyKey, XtreamLiveBackup } from './xtream-live-backup';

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
    readonly key = liveCopyKey;
    readonly isOpen = signal(false);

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

import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
    output,
} from '@angular/core';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import {
    playlistDisplayLabel,
    SOURCE_TYPE_ICONS,
    VodSourceDescriptor,
} from '@iptvnator/shared/interfaces';
import {
    buildVodSourceTags,
    sourceNeedsCheck,
    vodSourcePortalLabel,
} from './vod-source-tags';
import { VodSourceTagListComponent } from './vod-source-tag-list.component';

/**
 * One alternative source for the movie being viewed.
 *
 * Shared by the sources popover (details + player) and the playback error
 * screen. It renders only what the descriptor can prove: unknown metadata
 * produces no tag, just the actionable check.
 */
@Component({
    selector: 'app-vod-source-row',
    templateUrl: './vod-source-row.component.html',
    styleUrls: ['./vod-source-row.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        MatButton,
        MatIcon,
        MatIconButton,
        MatTooltip,
        TranslatePipe,
        VodSourceTagListComponent,
    ],
})
export class VodSourceRowComponent {
    readonly source = input.required<VodSourceDescriptor>();
    /**
     * The error screen lists copies flat, so two versions from one playlist
     * need the provider's own title to be told apart.
     */
    readonly showTitle = input(false);
    /** The error screen lists alternatives without offering the pin action. */
    readonly showPin = input(true);
    /**
     * Whether a stream is on screen right now. The active row is the one a
     * switch or Play would use, which is true from the moment the page opens —
     * so without this the badge claims "Playing" before anything has started
     * and again after the player is closed.
     */
    readonly playbackLive = input(false);

    readonly playRequested = output<string>();
    readonly pinRequested = output<string>();
    readonly checkRequested = output<string>();

    /**
     * Short, credential-safe label. Playlist names are routinely the pasted
     * URL, which carries `username=`/`password=` — never render that raw.
     */
    readonly displayLabel = computed(() =>
        playlistDisplayLabel(
            this.source().playlistName,
            this.source().playlistId
        )
    );

    /**
     * With the versions listed below, the copy in use is marked there and not
     * on this row as well.
     */
    readonly versionsShown = input(false);
    readonly isMarked = computed(
        () => this.source().isActive && !this.versionsShown()
    );
    readonly portalIcon = computed(
        () => SOURCE_TYPE_ICONS[this.source().portalType]
    );
    readonly portalLabel = computed(() => vodSourcePortalLabel(this.source()));
    readonly tags = computed(() => buildVodSourceTags(this.source()));
    readonly showCheckChip = computed(() => sourceNeedsCheck(this.source()));
    readonly pinLabelKey = computed(() =>
        this.source().isPinned
            ? 'PORTALS.MULTI_SOURCE.UNPIN_SOURCE'
            : 'PORTALS.MULTI_SOURCE.PIN_SOURCE'
    );

    onPlay(event: Event): void {
        event.stopPropagation();
        this.playRequested.emit(this.source().id);
    }

    onPin(event: Event): void {
        event.stopPropagation();
        this.pinRequested.emit(this.source().id);
    }

    onCheck(event: Event): void {
        event.stopPropagation();
        this.checkRequested.emit(this.source().id);
    }
}

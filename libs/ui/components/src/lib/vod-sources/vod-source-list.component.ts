import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
    output,
    signal,
} from '@angular/core';
import { MatButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import type { VodSourceDescriptor } from '@iptvnator/shared/interfaces';
import { smoothScrollBehavior } from '@iptvnator/ui/motion';
import { DetailSectionHeaderComponent } from '../detail-ui/detail-section-header.component';
import { VodSourceListRowComponent } from './vod-source-list-row.component';
import { buildVodSourceListRows } from './vod-source-list.util';
import { isVodSourceUnchecked } from './vod-source-tags';

const LIST_ID = 'detail-vod-sources';
/** Up to this many copies are listed in full; hiding one saves nothing. */
const FULL_LIST_LIMIT = 5;
const SHORT_LIST_LENGTH = 4;

/**
 * Brings the list into view, marks it for a moment and moves the keyboard to
 * it. For the controls in the hero that lead here.
 */
export function revealVodSourceList(): void {
    const list = document.getElementById(LIST_ID);
    if (!list) {
        return;
    }
    list.focus({ preventScroll: true });
    list.scrollIntoView({ behavior: smoothScrollBehavior(), block: 'center' });
    list.classList.remove('copies--revealed');
    // Reading the size restarts the animation on a second press.
    void list.offsetWidth;
    list.classList.add('copies--revealed');
}

/**
 * "Where to watch": every copy of the movie the viewer's playlists hold, on
 * its page. The place to compare copies and pick one; the player keeps the
 * sources panel for the same list.
 */
@Component({
    selector: 'app-vod-source-list',
    templateUrl: './vod-source-list.component.html',
    styleUrl: './vod-source-list.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        DetailSectionHeaderComponent,
        MatButton,
        MatIcon,
        TranslatePipe,
        VodSourceListRowComponent,
    ],
})
export class VodSourceListComponent {
    readonly sources = input.required<readonly VodSourceDescriptor[]>();
    /** The copy Play uses, or the one on screen. */
    readonly currentId = input<string | null>(null);
    /** See `VodSourceRowComponent.playbackLive`. */
    readonly playbackLive = input(false);

    readonly playRequested = output<string>();
    readonly pinRequested = output<string>();
    readonly checkRequested = output<string>();

    protected readonly listId = LIST_ID;
    readonly expanded = signal(false);

    readonly rows = computed(() =>
        buildVodSourceListRows(this.sources(), this.currentId())
    );
    readonly collapsible = computed(
        () => this.rows().available.length > FULL_LIST_LIMIT
    );
    readonly visibleRows = computed(() => {
        const rows = this.rows().available;
        return this.collapsible() && !this.expanded()
            ? rows.slice(0, SHORT_LIST_LENGTH)
            : rows;
    });
    readonly hiddenCount = computed(
        () => this.rows().available.length - this.visibleRows().length
    );

    private readonly unchecked = computed(() =>
        this.sources().filter(isVodSourceUnchecked)
    );
    /** Two copies are as quickly checked one by one. */
    readonly canCheckAll = computed(
        () => this.sources().length > 2 && this.unchecked().length > 0
    );

    checkAll(): void {
        for (const source of this.unchecked()) {
            this.checkRequested.emit(source.id);
        }
    }
}

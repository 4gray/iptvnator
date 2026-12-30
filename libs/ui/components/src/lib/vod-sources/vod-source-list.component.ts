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
import { canCheckVodSource } from './vod-source-facts.util';
import { VodSourceListRowComponent } from './vod-source-list-row.component';
import {
    buildVodSourceListRows,
    type VodSourceListRow,
} from './vod-source-list.util';

const LIST_ID = 'detail-vod-sources';
/** Up to this many copies are listed in full; hiding one saves nothing. */
const FULL_LIST_LIMIT = 5;
const SHORT_LIST_LENGTH = 4;

const GROUP_KEYS = ['available', 'unreachable'] as const;
type GroupKey = (typeof GROUP_KEYS)[number];

interface ListGroup {
    key: GroupKey;
    /** The rows on screen; a folded group keeps the rest back. */
    rows: VodSourceListRow[];
    collapsible: boolean;
    expanded: boolean;
    hiddenCount: number;
}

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
    /** The groups the viewer has unfolded. */
    private readonly expanded = signal<ReadonlySet<GroupKey>>(new Set());

    private readonly rows = computed(() =>
        buildVodSourceListRows(this.sources(), this.currentId())
    );
    /** Folded one by one: a film can have dozens of copies in either. */
    readonly groups = computed<ListGroup[]>(() =>
        GROUP_KEYS.map((key) => {
            const rows = this.rows()[key];
            const collapsible = rows.length > FULL_LIST_LIMIT;
            const expanded = this.expanded().has(key);
            const visible =
                collapsible && !expanded
                    ? rows.slice(0, SHORT_LIST_LENGTH)
                    : rows;
            return {
                key,
                rows: visible,
                collapsible,
                expanded,
                hiddenCount: rows.length - visible.length,
            };
        }).filter((group) => group.rows.length > 0)
    );

    private readonly checkable = computed(() =>
        this.sources().filter(canCheckVodSource)
    );
    /** Two copies are as quickly checked one by one. */
    readonly canCheckAll = computed(
        () => this.sources().length > 2 && this.checkable().length > 0
    );

    checkAll(): void {
        for (const source of this.checkable()) {
            this.checkRequested.emit(source.id);
        }
    }

    toggle(key: GroupKey): void {
        const expanded = new Set(this.expanded());
        if (!expanded.delete(key)) {
            expanded.add(key);
        }
        this.expanded.set(expanded);
    }
}

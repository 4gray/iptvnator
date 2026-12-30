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
import { VodSourceFactsComponent } from './vod-source-facts.component';
import type { VodSourceListRow, VodSourceState } from './vod-source-list.util';
import { canCheckVodSource } from './vod-source-facts.util';
import { vodSourceClaimTags } from './vod-source-tags';
import { VodSourceTagListComponent } from './vod-source-tag-list.component';

const STATE_LABELS: Record<VodSourceState, string> = {
    ok: 'WORKSPACE.SOURCES.STATUS_OK',
    bad: 'WORKSPACE.SOURCES.STATUS_BAD',
    unknown: 'SOURCE_HEALTH.REASON.unknown',
};

/**
 * One copy in the list on the movie's page: the playlist and whether it
 * answers, what the copy is, its check, and Watch or the mark of the copy in
 * use.
 */
@Component({
    selector: 'app-vod-source-list-row',
    templateUrl: './vod-source-list-row.component.html',
    styleUrl: './vod-source-list-row.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        MatButton,
        MatIcon,
        MatIconButton,
        MatTooltip,
        TranslatePipe,
        VodSourceFactsComponent,
        VodSourceTagListComponent,
    ],
})
export class VodSourceListRowComponent {
    readonly row = input.required<VodSourceListRow>();
    /** See `VodSourceRowComponent.playbackLive`. */
    readonly playbackLive = input(false);

    readonly playRequested = output<string>();
    readonly pinRequested = output<string>();
    readonly checkRequested = output<string>();

    readonly source = computed(() => this.row().source);
    readonly tags = computed(() => vodSourceClaimTags(this.source()));
    readonly canCheck = computed(() => canCheckVodSource(this.source()));
    readonly stateLabelKey = computed(() => STATE_LABELS[this.row().state]);
    readonly pinLabelKey = computed(() =>
        this.source().isPinned
            ? 'PORTALS.MULTI_SOURCE.UNPIN_SOURCE'
            : 'PORTALS.MULTI_SOURCE.PIN_SOURCE'
    );
}

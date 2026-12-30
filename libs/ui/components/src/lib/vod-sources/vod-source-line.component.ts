import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
    output,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import {
    playlistDisplayLabel,
    type VodSourceDescriptor,
} from '@iptvnator/shared/interfaces';
import { VodSourceFactsComponent } from './vod-source-facts.component';
import { canCheckVodSource } from './vod-source-facts.util';
import { vodSourceClaimTags } from './vod-source-tags';
import { VodSourceTagListComponent } from './vod-source-tag-list.component';

/**
 * "Source" among the credits: the copy Play uses. A film with a single copy
 * has everything about it here, check included; with several, the line leads
 * to the list below.
 */
@Component({
    selector: 'app-vod-source-line',
    templateUrl: './vod-source-line.component.html',
    styleUrl: './vod-source-line.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        TranslatePipe,
        VodSourceFactsComponent,
        VodSourceTagListComponent,
    ],
})
export class VodSourceLineComponent {
    readonly source = input.required<VodSourceDescriptor>();
    /** Every copy of the film, `source` included. */
    readonly sources = input.required<readonly VodSourceDescriptor[]>();

    readonly checkRequested = output<string>();
    /** The way to the list of copies was pressed. */
    readonly listRequested = output<void>();

    readonly label = computed(() =>
        playlistDisplayLabel(
            this.source().playlistName,
            this.source().playlistId
        )
    );
    readonly isOnlyCopy = computed(() => this.sources().length < 2);
    readonly canCheck = computed(() => canCheckVodSource(this.source()));
    readonly tags = computed(() => vodSourceClaimTags(this.source()));
    /** Playlists, not copies: the line speaks of other sources. */
    readonly otherPlaylists = computed(
        () =>
            new Set(
                this.sources()
                    .map((copy) => copy.playlistId)
                    .filter((id) => id !== this.source().playlistId)
            ).size
    );
}

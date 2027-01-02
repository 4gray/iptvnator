import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    linkedSignal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';
import { WhatsNewArtComponent } from './whats-new-art.component';
import { WhatsNewAudienceService } from './whats-new-audience.service';
import { openWhatsNewReleaseNotes } from './whats-new-release-notes';
import {
    listWhatsNewAlsoKeys,
    listWhatsNewReleases,
    pickWhatsNewCards,
} from './whats-new.util';

/** The cards of the installed version, to read again in Settings > About. */
@Component({
    selector: 'app-whats-new-section',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatButtonModule, TranslatePipe, WhatsNewArtComponent],
    templateUrl: './whats-new-section.component.html',
    styleUrl: './whats-new-section.component.scss',
})
export class WhatsNewSectionComponent {
    private readonly dialog = inject(MatDialog);
    private readonly audience = inject(WhatsNewAudienceService).audience;

    /** The installed version. */
    readonly version = input.required<string>();

    protected readonly releases = computed(() =>
        listWhatsNewReleases(this.version())
    );
    protected readonly release = linkedSignal(() => this.releases()[0]);
    protected readonly cards = computed(() =>
        pickWhatsNewCards(this.release(), this.audience())
    );
    protected readonly alsoKeys = computed(() =>
        listWhatsNewAlsoKeys(this.release(), this.audience())
    );

    protected openNotes(): void {
        openWhatsNewReleaseNotes(this.dialog, this.release().version);
    }
}

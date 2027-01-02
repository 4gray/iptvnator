import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    model,
    output,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { WhatsNewArtComponent } from './whats-new-art.component';
import type { WhatsNewCard } from './whats-new.content';
import { openWhatsNewReleaseNotes } from './whats-new-release-notes';

/** The corner card after an update: one novelty at a time. */
@Component({
    selector: 'app-whats-new-card',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        MatButtonModule,
        MatIconModule,
        TranslatePipe,
        WhatsNewArtComponent,
    ],
    templateUrl: './whats-new-card.component.html',
    styleUrl: './whats-new-card.component.scss',
})
export class WhatsNewCardComponent {
    private readonly dialog = inject(MatDialog);

    /** Major and minor, `0.27`. */
    readonly version = input.required<string>();
    readonly cards = input.required<readonly WhatsNewCard[]>();
    /** Kept by the host, so a card hidden during playback returns as it was. */
    readonly step = model(0);
    readonly closed = output<void>();

    protected readonly card = computed(() => this.cards()[this.step()]);
    protected readonly last = computed(
        () => this.step() >= this.cards().length - 1
    );

    protected next(): void {
        if (this.last()) this.closed.emit();
        else this.step.update((step) => step + 1);
    }

    protected showAll(): void {
        openWhatsNewReleaseNotes(this.dialog, this.version());
        this.closed.emit();
    }
}

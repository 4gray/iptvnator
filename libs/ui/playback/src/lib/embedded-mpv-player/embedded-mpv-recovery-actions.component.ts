import {
    ChangeDetectionStrategy,
    Component,
    input,
    output,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import type { PlaybackSourceSearchOffer } from '@iptvnator/shared/interfaces';

@Component({
    selector: 'app-embedded-mpv-recovery-actions',
    templateUrl: './embedded-mpv-recovery-actions.component.html',
    styleUrl: './embedded-mpv-recovery-actions.component.scss',
    imports: [MatButtonModule, MatIconModule, MatTooltipModule, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EmbeddedMpvRecoveryActionsComponent {
    readonly retryEnabled = input.required<boolean>();
    readonly showSources = input.required<boolean>();
    /** Backup stream lab: offers a search for a copy that plays. */
    readonly searchOffer = input<PlaybackSourceSearchOffer | null>(null);
    readonly retryRequested = output<void>();
    readonly sourcesRequested = output<void>();
    readonly searchRequested = output<void>();
}

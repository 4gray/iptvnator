import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import type { ControlsScenes } from './controls-scenes';

/**
 * Previous / next scene, beside the volume. The glyphs differ from the
 * transport's previous / next episode on purpose: a series file can show
 * both pairs at once.
 */
@Component({
    selector: 'app-player-scene-steps',
    template: `
        <button
            mat-icon-button
            type="button"
            class="player-controls__button"
            data-test-id="player-controls-previous-scene"
            (click)="scenes().step(-1)"
            [attr.aria-label]="'EMBEDDED_MPV.PLAYER.PREVIOUS_SCENE' | translate"
            [matTooltip]="'EMBEDDED_MPV.PLAYER.PREVIOUS_SCENE' | translate"
            matTooltipPosition="above"
        >
            <mat-icon>first_page</mat-icon>
        </button>
        <button
            mat-icon-button
            type="button"
            class="player-controls__button"
            data-test-id="player-controls-next-scene"
            [disabled]="
                scenes().currentIndex() === scenes().scenes().length - 1
            "
            (click)="scenes().step(1)"
            [attr.aria-label]="'EMBEDDED_MPV.PLAYER.NEXT_SCENE' | translate"
            [matTooltip]="'EMBEDDED_MPV.PLAYER.NEXT_SCENE' | translate"
            matTooltipPosition="above"
        >
            <mat-icon>last_page</mat-icon>
        </button>
    `,
    styleUrl: './player-scene-steps.component.scss',
    imports: [MatButtonModule, MatIconModule, MatTooltipModule, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlayerSceneStepsComponent {
    readonly scenes = input.required<ControlsScenes>();
}

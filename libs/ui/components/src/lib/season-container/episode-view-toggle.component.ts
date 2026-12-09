import {
    ChangeDetectionStrategy,
    Component,
    input,
    output,
} from '@angular/core';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { type EpisodeViewMode } from './episode-view-mode';

/**
 * The list/grid switch of an episode list: the kit's segmented control
 * with 30×26 icon-only segments, 32px tall like the season picker beside it.
 */
@Component({
    selector: 'app-episode-view-toggle',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatButtonToggleModule, MatIcon, MatTooltip, TranslatePipe],
    styleUrl: './episode-view-toggle.component.scss',
    template: `
        <mat-button-toggle-group
            [value]="mode()"
            (change)="modeChange.emit($event.value)"
            hideSingleSelectionIndicator
        >
            <mat-button-toggle
                value="grid"
                data-testid="episode-view-grid"
                [aria-label]="'PORTALS.GRID_VIEW' | translate"
                [matTooltip]="'PORTALS.GRID_VIEW' | translate"
            >
                <mat-icon>grid_view</mat-icon>
            </mat-button-toggle>
            <mat-button-toggle
                value="list"
                data-testid="episode-view-list"
                [aria-label]="'PORTALS.LIST_VIEW' | translate"
                [matTooltip]="'PORTALS.LIST_VIEW' | translate"
            >
                <mat-icon>view_list</mat-icon>
            </mat-button-toggle>
        </mat-button-toggle-group>
    `,
})
export class EpisodeViewToggleComponent {
    readonly mode = input.required<EpisodeViewMode>();
    readonly modeChange = output<EpisodeViewMode>();
}

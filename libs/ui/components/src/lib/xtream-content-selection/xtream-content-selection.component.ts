import {
    ChangeDetectionStrategy,
    Component,
    input,
    output,
} from '@angular/core';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { TranslatePipe } from '@ngx-translate/core';
import {
    normalizeXtreamContentTypes,
    XTREAM_CONTENT_TYPES,
    XtreamContentType,
} from '@iptvnator/shared/interfaces';

@Component({
    selector: 'app-xtream-content-selection',
    imports: [MatCheckboxModule, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        <fieldset>
            <legend>
                {{ 'HOME.XTREAM_PLAYLIST.CONTENT_TO_LOAD' | translate }}
            </legend>
            <div class="options">
                @for (option of options; track option.type) {
                    <mat-checkbox
                        [checked]="selected().includes(option.type)"
                        (change)="toggle(option.type, $event.checked)"
                        [attr.data-test-id]="'xtream-load-' + option.type"
                        >{{ option.label | translate }}</mat-checkbox
                    >
                }
            </div>
            <p>{{ 'HOME.XTREAM_PLAYLIST.CONTENT_TO_LOAD_HINT' | translate }}</p>
        </fieldset>
    `,
    styles: [
        `
            fieldset {
                margin: 0;
                padding: 0;
                border: 0;
                min-width: 0;
            }
            legend {
                padding: 0;
            }
            /* The first box lines up with the legend and the fields under
               it, not with its 40px touch target: (40px - 18px) / 2. */
            .options {
                display: flex;
                flex-wrap: wrap;
                column-gap: 12px;
                margin-inline-start: -11px;
            }
            p {
                color: var(--app-muted-color);
                font-size: 12px;
            }
        `,
    ],
})
export class XtreamContentSelectionComponent {
    readonly selected = input<XtreamContentType[]>([...XTREAM_CONTENT_TYPES]);
    readonly selectedChange = output<XtreamContentType[]>();
    readonly options = XTREAM_CONTENT_TYPES.map((type) => ({
        type,
        label: {
            movie: 'PORTALS.MOVIES',
            live: 'PORTALS.LIVE_TV',
            series: 'PORTALS.SERIES',
        }[type],
    }));

    toggle(type: XtreamContentType, checked: boolean): void {
        this.selectedChange.emit(
            normalizeXtreamContentTypes(
                checked
                    ? [...this.selected(), type]
                    : this.selected().filter((value) => value !== type)
            )
        );
    }
}

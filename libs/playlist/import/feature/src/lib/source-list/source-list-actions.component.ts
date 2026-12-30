import {
    afterRenderEffect,
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    inject,
    input,
    output,
    viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { TranslatePipe } from '@ngx-translate/core';
import type { SourceListAdd } from './source-list-add';

/** The dialog footer of a pasted list. */
@Component({
    selector: 'app-source-list-actions',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatButtonModule, TranslatePipe],
    styles: [
        `
            :host {
                display: contents;
            }
            p {
                margin: 0;
                margin-inline-end: auto;
                font-size: var(--app-text-sm);
                color: var(--app-muted-color);
            }
        `,
    ],
    template: `
        @switch (model().phase()) {
            @case ('found') {
                <button
                    mat-flat-button
                    type="button"
                    class="app-dialog__secondary"
                    data-test-id="source-list-add-unchecked"
                    [disabled]="count() === 0"
                    (click)="model().add()"
                >
                    {{ 'HOME.SOURCE_LIST.ADD_UNCHECKED' | translate }}
                </button>
                <button
                    #main
                    mat-flat-button
                    type="button"
                    data-test-id="source-list-check"
                    [disabled]="count() === 0"
                    (click)="model().check()"
                >
                    {{
                        (count() === 1
                            ? 'HOME.SOURCE_LIST.CHECK_ONE'
                            : 'HOME.SOURCE_LIST.CHECK'
                        ) | translate: { count: count() }
                    }}
                </button>
            }
            @case ('checked') {
                <p data-test-id="source-list-selected">
                    {{
                        'HOME.SOURCE_LIST.SELECTED'
                            | translate
                                : {
                                      selected: count(),
                                      count: model().rows().length,
                                  }
                    }}
                </p>
                <button mat-button type="button" (click)="closed.emit()">
                    {{ 'CANCEL' | translate }}
                </button>
                <button
                    #main
                    mat-flat-button
                    type="button"
                    data-test-id="source-list-add"
                    [disabled]="count() === 0"
                    (click)="model().add()"
                >
                    {{
                        (count() === 1
                            ? 'HOME.SOURCE_LIST.ADD_ONE'
                            : 'HOME.SOURCE_LIST.ADD'
                        ) | translate: { count: count() }
                    }}
                </button>
            }
            @case ('done') {
                <button
                    mat-button
                    type="button"
                    data-test-id="source-list-more"
                    (click)="moreRequested.emit()"
                >
                    {{ 'HOME.SOURCE_LIST.ADD_MORE' | translate }}
                </button>
                <button
                    mat-flat-button
                    type="button"
                    data-test-id="source-list-done"
                    (click)="closed.emit()"
                >
                    {{ 'HOME.SOURCE_LIST.DONE' | translate }}
                </button>
            }
            @default {
                <p>
                    {{
                        'HOME.SOURCE_LIST.PROGRESS'
                            | translate: model().progress()
                    }}
                </p>
                @if (model().phase() === 'checking') {
                    <button
                        #main
                        mat-flat-button
                        type="button"
                        class="app-dialog__secondary"
                        data-test-id="source-list-stop"
                        (click)="model().stop()"
                    >
                        {{ 'HOME.SOURCE_LIST.STOP' | translate }}
                    </button>
                }
            }
        }
    `,
})
export class SourceListActionsComponent {
    readonly model = input.required<SourceListAdd>();
    readonly closed = output<void>();
    readonly moreRequested = output<void>();

    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
    private readonly main = viewChild('main', {
        read: ElementRef<HTMLButtonElement>,
    });

    constructor() {
        // Each phase replaces the button that was just pressed. Keep the
        // keyboard where it was instead of dropping it to the page.
        let phase = '';
        afterRenderEffect(() => {
            const next = this.model().phase();
            const button = this.main()?.nativeElement;
            const active = this.host.nativeElement.ownerDocument.activeElement;
            const lost =
                !active ||
                active === this.host.nativeElement.ownerDocument.body ||
                active.matches('mat-dialog-container');
            if (phase && phase !== next && lost) button?.focus();
            phase = next;
        });
    }

    count(): number {
        return this.model().ticked().length;
    }
}

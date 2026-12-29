import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { DialogShellComponent } from '@iptvnator/ui/components';
import type { LibraryCopy } from '@iptvnator/shared/interfaces';

export interface LibraryCopiesDialogData {
    readonly title: string;
    /** Best copy first. */
    readonly copies: readonly LibraryCopy[];
    readonly languageName: (code: string) => string;
}

/** The copies of one title: which source holds it, in what language. */
@Component({
    selector: 'lib-library-copies-dialog',
    imports: [DialogShellComponent, MatIcon, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    styleUrl: './library-copies-dialog.component.scss',
    template: `
        <app-dialog-shell
            icon="video_library"
            [heading]="data.title"
            [subtitle]="'LIBRARY.COPIES_LEAD' | translate"
        >
            <ul class="copies">
                @for (copy of data.copies; track $index) {
                    <li>
                        <button
                            type="button"
                            class="copies__row"
                            data-test-id="library-copy"
                            (click)="ref.close(copy)"
                        >
                            <span class="copies__main">
                                <span class="copies__source">{{
                                    copy.playlistName
                                }}</span>
                                <span class="copies__raw">{{
                                    copy.rawTitle
                                }}</span>
                            </span>
                            <span class="copies__labels">
                                @if (copy.language) {
                                    <span>{{
                                        data.languageName(copy.language)
                                    }}</span>
                                }
                                @if (copy.subtitles) {
                                    <span
                                        >{{
                                            'LIBRARY.SUBTITLES'
                                                | translate
                                                    : {
                                                          language:
                                                              data.languageName(
                                                                  copy.subtitles
                                                              ),
                                                      }
                                        }}
                                    </span>
                                }
                                @if (copy.quality) {
                                    <span>{{ copy.quality }}</span>
                                }
                            </span>
                            <mat-icon aria-hidden="true"
                                >chevron_right</mat-icon
                            >
                        </button>
                    </li>
                }
            </ul>
        </app-dialog-shell>
    `,
})
export class LibraryCopiesDialogComponent {
    readonly data = inject<LibraryCopiesDialogData>(MAT_DIALOG_DATA);
    readonly ref =
        inject<MatDialogRef<LibraryCopiesDialogComponent, LibraryCopy>>(
            MatDialogRef
        );
}

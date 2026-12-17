import {
    afterNextRender,
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    inject,
    Injector,
    signal,
    viewChild,
} from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import type { ErrorStateMatcher } from '@angular/material/core';
import {
    MAT_DIALOG_DATA,
    MatDialogRef,
    MatDialogState,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import {
    FavoriteFolderNameError,
    FavoriteVodListsService,
} from '@iptvnator/portal/shared/data-access';
import {
    DialogFooterDirective,
    DialogShellComponent,
} from '@iptvnator/ui/dialog';
import { provideFormFieldDefaults } from '@iptvnator/ui/components/form-field-defaults';
import { TranslatePipe } from '@ngx-translate/core';
import type { FavoriteVodListDialogData } from './favorite-vod-list-dialogs.service';

const LABELS = 'WORKSPACE.FAVORITE_LISTS';
const NAME_ERRORS = {
    blank: LABELS + '.NAME_REQUIRED',
    duplicate: LABELS + '.NAME_DUPLICATE',
    'too-long': LABELS + '.NAME_TOO_LONG',
} as const;

@Component({
    providers: [provideFormFieldDefaults()],
    imports: [
        DialogFooterDirective,
        DialogShellComponent,
        MatButtonModule,
        MatFormFieldModule,
        MatInputModule,
        ReactiveFormsModule,
        TranslatePipe,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: { '(window:iptvnator-profile-switched)': 'closeForProfileSwitch()' },
    templateUrl: './favorite-vod-list-dialog.component.html',
    styles: `
        :host,
        mat-form-field {
            display: block;
        }
        p {
            margin: 0;
            overflow-wrap: anywhere;
        }
        .save-error {
            color: var(--app-status-danger);
        }
    `,
})
export class FavoriteVodListDialogComponent {
    private readonly store = inject(FavoriteVodListsService);
    private readonly ref =
        inject<MatDialogRef<FavoriteVodListDialogComponent, string | true>>(
            MatDialogRef
        );
    private readonly injector = inject(Injector);
    private readonly nameInput =
        viewChild<ElementRef<HTMLInputElement>>('nameInput');
    private readonly confirm = viewChild.required('confirm', {
        read: ElementRef,
    });

    protected readonly data =
        inject<FavoriteVodListDialogData>(MAT_DIALOG_DATA);
    protected readonly pending = signal(false);
    protected readonly nameError = signal<string | null>(null);
    protected readonly saveError = signal(false);
    protected readonly errorMatcher: ErrorStateMatcher = {
        isErrorState: () => this.nameError() !== null,
    };
    protected readonly name = new FormControl(
        this.data.action === 'rename' ? this.data.list.name : '',
        { nonNullable: true }
    );
    protected readonly labels = {
        create: {
            icon: 'playlist_add',
            title: LABELS + '.NEW_LIST',
            confirm: 'WORKSPACE.FAVORITE_FOLDERS.CREATE_CONFIRM',
        },
        rename: {
            icon: 'edit',
            title: LABELS + '.RENAME_TITLE',
            confirm: 'SETTINGS.UNSAVED_DIALOG_SAVE',
        },
        remove: {
            icon: 'delete',
            title: LABELS + '.DELETE_TITLE',
            confirm: 'PORTALS.ERROR_VIEW.DELETE',
        },
    }[this.data.action];

    protected clearErrors(): void {
        this.nameError.set(null);
        this.saveError.set(false);
    }

    protected closeForProfileSwitch(): void {
        this.ref.close();
    }

    protected cancel(): void {
        if (!this.pending()) this.ref.close();
    }

    protected async submit(event: SubmitEvent): Promise<void> {
        event.preventDefault();
        if (this.ref.getState() !== MatDialogState.OPEN || this.pending())
            return;

        this.clearErrors();
        this.pending.set(true);
        this.ref.disableClose = true;
        try {
            const result = await this.save();
            if (this.ref.getState() === MatDialogState.OPEN)
                this.ref.close(result);
        } catch (error) {
            if (this.ref.getState() !== MatDialogState.OPEN) return;
            if (error instanceof FavoriteFolderNameError) {
                this.nameError.set(NAME_ERRORS[error.reason]);
                afterNextRender(() => this.nameInput()?.nativeElement.focus(), {
                    injector: this.injector,
                });
            } else {
                this.saveError.set(true);
                afterNextRender(() => this.confirm().nativeElement.focus(), {
                    injector: this.injector,
                });
            }
            this.pending.set(false);
            this.ref.disableClose = false;
        }
    }

    private async save(): Promise<string | true> {
        const data = this.data;
        switch (data.action) {
            case 'create':
                if (data.beforeSave && !(await data.beforeSave()))
                    throw new Error('List items could not be prepared');
                return this.store.create(this.name.value, data.items);
            case 'rename':
                await this.store.rename(data.list.id, this.name.value);
                return true;
            case 'remove':
                await this.store.remove(data.list.id);
                return true;
        }
    }
}

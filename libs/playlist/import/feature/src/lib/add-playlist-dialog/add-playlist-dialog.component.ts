import { NgTemplateOutlet } from '@angular/common';
import {
    afterRenderEffect,
    afterNextRender,
    Injector,
    Component,
    computed,
    DestroyRef,
    ElementRef,
    effect,
    inject,
    signal,
    untracked,
    ViewEncapsulation,
    viewChild,
    ChangeDetectionStrategy,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationStart, Router } from '@angular/router';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatButtonModule } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import {
    MAT_DIALOG_DATA,
    MatDialogModule,
    MatDialogRef,
} from '@angular/material/dialog';
import { NotificationService } from '@iptvnator/services/notifications';
import { Store } from '@ngrx/store';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    DialogFooterDirective,
    DialogFooterStartDirective,
    DialogShellComponent,
} from '@iptvnator/ui/components';
import {
    RadioGroupDirective,
    RadioOptionDirective,
} from '@iptvnator/ui/components/radio-group';
import { PlaylistType } from '@iptvnator/playlist/shared/ui';
import { PlaylistActions } from '@iptvnator/m3u-state';
import { EpgPreferencesService } from '@iptvnator/services';
import {
    AutoImportComponent,
    type ManualSourceKind,
} from '../auto-import/auto-import.component';
import { FileUploadComponent } from '../file-upload/file-upload.component';
import { StalkerPortalImportComponent } from '../stalker-portal-import/stalker-portal-import.component';
import { TextImportComponent } from '../text-import/text-import.component';
import { UrlUploadComponent } from '../url-upload/url-upload.component';
import { UrlXtreamSuggestion } from '../url-upload/url-xtream-suggestion';
import { XtreamCodeImportComponent } from '../xtream-code-import/xtream-code-import.component';
import { createUrlPlaylistImport } from './url-playlist-import';
import { createImportDrafts } from './import-drafts';
import {
    METHOD_BY_CANDIDATE_KIND,
    prefillFromCandidate,
} from './candidate-prefill';
import { createQuickAdd } from './quick-add';
import { createSourceListAdd } from '../source-list/source-list-add';
import { SourceListActionsComponent } from '../source-list/source-list-actions.component';

/** The source types the manual view offers side by side. */
type SourceKind = ManualSourceKind;

/** How an M3U playlist is handed over: a link, a file or pasted text. */
type M3uWay = Extract<PlaylistType, 'url' | 'file' | 'text'>;

const SOURCE_KINDS: { value: SourceKind; labelKey: string }[] = [
    { value: 'm3u', labelKey: 'DIALOGS.SOURCE_KIND.M3U' },
    { value: 'xtream', labelKey: 'DIALOGS.SOURCE_KIND.XTREAM' },
    { value: 'stalker', labelKey: 'DIALOGS.SOURCE_KIND.STALKER' },
];

const M3U_WAYS: { value: M3uWay; labelKey: string }[] = [
    { value: 'url', labelKey: 'HOME.ADD_PLAYLIST.WAY_URL' },
    { value: 'file', labelKey: 'HOME.ADD_PLAYLIST.WAY_FILE' },
    { value: 'text', labelKey: 'HOME.ADD_PLAYLIST.WAY_TEXT' },
];

interface AddPlaylistDialogData {
    /** The method to open on. */
    type?: PlaylistType;
    /** Pasted text to detect a source in (the first-run welcome field). */
    paste?: string;
}

@Component({
    imports: [
        RadioGroupDirective,
        RadioOptionDirective,
        AutoImportComponent,
        DialogFooterDirective,
        DialogFooterStartDirective,
        DialogShellComponent,
        FileUploadComponent,
        MatButtonModule,
        MatCheckboxModule,
        MatDialogModule,
        MatIcon,
        NgTemplateOutlet,
        SourceListActionsComponent,
        StalkerPortalImportComponent,
        TextImportComponent,
        TranslateModule,
        UrlUploadComponent,
        XtreamCodeImportComponent,
    ],
    selector: 'app-add-playlist',
    templateUrl: './add-playlist-dialog.component.html',
    styleUrl: './add-playlist-dialog.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    encapsulation: ViewEncapsulation.None,
})
export class AddPlaylistDialogComponent {
    private readonly injector = inject(Injector);
    private dialogRef = inject(MatDialogRef<AddPlaylistDialogComponent>);
    private store = inject(Store);
    private readonly notifications = inject(NotificationService);
    private translateService = inject(TranslateService);
    private data = inject<AddPlaylistDialogData | null>(MAT_DIALOG_DATA, {
        optional: true,
    });

    readonly urlUpload = viewChild(UrlUploadComponent);
    readonly fileUpload = viewChild(FileUploadComponent);
    readonly textImport = viewChild(TextImportComponent);
    readonly xtreamImport = viewChild(XtreamCodeImportComponent);
    readonly stalkerImport = viewChild(StalkerPortalImportComponent);
    readonly autoImport = viewChild(AutoImportComponent);
    private readonly drafts = createImportDrafts({
        url: this.urlUpload,
        xtream: this.xtreamImport,
        stalker: this.stalkerImport,
        text: this.textImport,
        file: this.fileUpload,
    });

    /**
     * The mounted view: `auto` is the paste field the dialog opens on, every
     * other value is one of the forms of the manual view.
     */
    readonly method = signal<PlaylistType>('auto');
    readonly urlImport = createUrlPlaylistImport();
    readonly autoImportEpg = signal(true);
    readonly epgEnabled = inject(EpgPreferencesService).enabled;
    readonly kindOptions = SOURCE_KINDS;
    /** The chosen source type; none in the paste view. */
    readonly kind = computed<SourceKind | null>(() => {
        const method = this.method();
        if (method === 'auto') return null;
        return method === 'xtream' || method === 'stalker' ? method : 'm3u';
    });
    readonly isM3uImport = computed(() => this.kind() === 'm3u');
    private readonly quick = createQuickAdd({
        children: {
            url: this.urlUpload,
            xtream: this.xtreamImport,
            stalker: this.stalkerImport,
            text: this.textImport,
        },
        urlImport: this.urlImport,
        submitUrl: () => this.submitUrlPlaylist(),
        submitText: (text) => this.uploadAsText(text),
    });
    readonly quickStatus = this.quick.status;
    readonly quickBusy = this.quick.busy;
    /**
     * The paste field is in view: either nothing else is mounted, or a
     * recognized source is being added through its form, kept out of sight.
     */
    readonly pasteView = computed(
        () => this.method() === 'auto' || this.quick.kind() !== null
    );
    /** Several sources in one paste are checked and added as a list. */
    readonly listView = computed(
        () => this.pasteView() && this.sourceList.active()
    );
    /** The EPG option applies to whatever is about to be added. */
    readonly showsEpgOption = computed(() => {
        if (!this.pasteView()) return this.isM3uImport();
        if (!this.sourceList.active())
            return !!this.autoImport()?.current()?.kind.startsWith('m3u');
        return (
            this.sourceList.phase() !== 'done' &&
            this.sourceList
                .ticked()
                .some((row) => row.candidate.kind === 'm3u-url')
        );
    });
    readonly otherM3uWays = computed(() =>
        M3U_WAYS.filter((way) => way.value !== this.method())
    );
    /** The way to return to when the user comes back to M3U. */
    private lastM3uWay: PlaylistType = 'url';
    readonly canReturnToM3u = signal(false);
    private readonly urlFeedback =
        viewChild<ElementRef<HTMLElement>>('urlFeedback');
    private readonly formArea = viewChild<ElementRef<HTMLElement>>('formArea');

    /**
     * Candidate picked in the auto-detect surface, waiting for its target
     * form to exist. Selecting a candidate switches `method`, which only
     * instantiates the target child on the NEXT change-detection pass — so
     * the prefill is applied by an effect that re-runs once the child's
     * viewChild signal resolves, then clears this.
     */
    private readonly pendingPrefill = signal<UrlXtreamSuggestion | null>(null);
    /** The pending prefill is to be added at once, from the paste view. */
    private quickPending = false;
    private pendingFiles: FileList | null = null;

    /**
     * Survives the auto-detect surface being destroyed by a method switch, so
     * returning to it after inspecting a prefilled form keeps the paste.
     */
    readonly autoDetectText = signal('');
    readonly sourceList = createSourceListAdd({
        text: this.autoDetectText,
        autoImportEpg: this.autoImportEpg,
    });

    /**
     * Backwards-compatible alias. The template's @switch and the action
     * buttons key off this; keeping the name avoids churn in 5 case branches.
     */
    readonly playlistType = computed<PlaylistType>(() => this.method());

    constructor() {
        if (this.data?.type) {
            this.method.set(this.data.type);
        }
        if (this.data?.paste) {
            this.autoDetectText.set(this.data.paste);
            this.method.set('auto');
        }
        if (this.method() === 'auto') this.focusPaste();
        effect(() => {
            this.drafts.restore();
            const filled = this.applyPendingPrefill();
            const files = this.pendingFiles;
            const fileUpload = this.fileUpload();
            untracked(() => {
                if (filled && this.quickPending) {
                    this.quickPending = false;
                    void this.quick.run(filled.kind);
                }
                if (files && fileUpload) {
                    this.pendingFiles = null;
                    fileUpload.onFilesDropped(files);
                }
            });
        });
        afterRenderEffect(() => {
            if (this.urlImport.errorKey())
                this.urlFeedback()?.nativeElement.scrollIntoView?.({
                    block: 'nearest',
                });
        });
        const cancel = () => {
            this.urlImport.cancel();
            this.stalkerImport()?.cancelPendingImport?.();
            this.drafts.clearAll();
        };
        inject(DestroyRef).onDestroy(cancel);
        this.dialogRef
            .beforeClosed()
            .pipe(takeUntilDestroyed())
            .subscribe(cancel);
        inject(Router, { optional: true })
            ?.events.pipe(takeUntilDestroyed())
            .subscribe((event) => {
                if (
                    event instanceof NavigationStart &&
                    (this.urlImport.pending() ||
                        this.sourceList.busy() ||
                        this.stalkerImport()?.isLoading())
                ) {
                    this.closeDialog();
                }
            });
    }

    /**
     * "Edit details": hands a detected source to the matching import form
     * for the user to review and submit there.
     */
    onCandidateSelected(candidate: UrlXtreamSuggestion, fromM3u = false): void {
        this.canReturnToM3u.set(fromM3u);
        if (this.quick.kind()) {
            // Its form is already mounted, with the failed check's message.
            this.quick.reset();
            this.focusForm();
            return;
        }
        this.quickPending = false;
        this.pendingPrefill.set(candidate);
        this.selectMethod(METHOD_BY_CANDIDATE_KIND[candidate.kind]);
        this.drafts.discard(METHOD_BY_CANDIDATE_KIND[candidate.kind]);
        if (candidate.kind === 'xtream') {
            afterNextRender(() => this.xtreamImport()?.focusTitle(), {
                injector: this.injector,
            });
        }
    }

    /**
     * Add in the paste view: the recognized source goes through its own
     * form, which stays out of sight unless the detected values need fixing.
     */
    addRecognized(): void {
        const candidate = this.autoImport()?.current();
        if (!candidate || this.quick.busy()) return;
        const method = METHOD_BY_CANDIDATE_KIND[candidate.kind];
        this.quick.kind.set(candidate.kind);
        this.quickPending = true;
        this.pendingPrefill.set({ ...candidate });
        this.selectMethod(method);
        this.drafts.discard(method);
    }

    addAnyway(): void {
        this.quick.addAnyway();
    }

    /** The picked source changed: its form and its check belong to the past. */
    leaveQuickAdd(): void {
        if (!this.quick.kind()) return;
        const method = this.method();
        this.quick.reset();
        this.selectMethod('auto');
        this.drafts.discard(method);
    }

    /**
     * A provider's message, pasted on the first-run welcome or into the
     * playlist link: the paste view opens on it and names what it found.
     */
    openWithPaste(text: string): void {
        this.onPasteChanged(text);
        this.switchForm('auto');
    }

    onPasteChanged(text: string): void {
        if (text === this.autoDetectText()) return;
        this.sourceList.reset();
        this.autoDetectText.set(text);
    }

    openManual(kind: SourceKind): void {
        this.switchForm(kind === 'm3u' ? this.lastM3uWay : kind);
    }

    /** A file from the paste view lands in the file form, picked. */
    openFile(files?: FileList): void {
        this.pendingFiles = files ?? null;
        this.switchForm('file');
    }

    selectKind(kind: SourceKind): void {
        if (kind === this.kind()) return;
        this.selectMethod(kind === 'm3u' ? this.lastM3uWay : kind);
    }

    /** Follows a link to another view; the link goes away with the switch. */
    switchForm(method: PlaylistType): void {
        this.quick.reset();
        this.selectMethod(method);
        if (method === 'auto') this.focusPaste();
        else this.focusForm();
    }

    private focusPaste(): void {
        afterNextRender(() => this.autoImport()?.focus(), {
            injector: this.injector,
        });
    }

    private focusForm(): void {
        afterNextRender(
            () =>
                this.formArea()
                    ?.nativeElement.querySelector<HTMLElement>(
                        'input:not([type=file]), textarea, button'
                    )
                    ?.focus(),
            { injector: this.injector }
        );
    }

    backToM3u(): void {
        this.selectMethod('url');
        afterNextRender(() => this.urlUpload()?.focusUrl(), {
            injector: this.injector,
        });
    }

    selectMethod(method: PlaylistType): void {
        if (method === this.method()) return;
        if (this.isM3uImport()) this.lastM3uWay = this.method();
        this.drafts.capture(this.method());
        this.urlImport.cancel();
        this.urlImport.clearError();
        this.stalkerImport()?.cancelPendingImport?.();
        this.method.set(method);
        this.drafts.request(method);
    }

    /** Returns the candidate once its form exists and holds its values. */
    private applyPendingPrefill(): UrlXtreamSuggestion | null {
        const candidate = this.pendingPrefill();
        if (!candidate) return null;
        // The user can click another source type before the target form
        // mounts; a candidate must not lie in wait and prefill a later visit
        // to its form. Only the method the selection itself switched to may
        // consume it.
        if (this.method() !== METHOD_BY_CANDIDATE_KIND[candidate.kind]) {
            this.pendingPrefill.set(null);
            return null;
        }
        const filled = prefillFromCandidate(candidate, {
            url: this.urlUpload,
            xtream: this.xtreamImport,
            stalker: this.stalkerImport,
            text: this.textImport,
        });
        if (!filled) return null;
        this.pendingPrefill.set(null);
        return candidate;
    }

    /**
     * Closes the dialog after a successful file import. The actual parse and
     * dispatch happens inside `PlaylistFileImportService` (called from the
     * `FileUploadComponent`).
     */
    onFileImported(): void {
        this.closeDialog();
    }

    rejectFile(filename: string): void {
        if (filename) {
            this.notifications.error('HOME.FILE_UPLOAD.REJECTED', { filename });
        } else {
            this.notifications.error('HOME.FILE_UPLOAD.REJECTED_UNNAMED');
        }
    }

    /**
     * Acquires a definition without import side effects. Only this dialog's
     * current operation may dispatch it; a failed acquisition keeps the draft.
     */
    async submitUrlPlaylist(): Promise<void> {
        const form = this.urlUpload()?.form;
        if (!form?.valid || this.urlImport.pending()) return;
        const draft = form.getRawValue();
        form.disable();
        await this.urlImport.submit(
            { ...draft, autoImportEpg: this.autoImportEpg() },
            () => this.closeDialog(),
            () => {
                void this.submitUrlPlaylist();
            }
        );
        form.enable();
    }

    /**
     * Sends IPC event to the renderer process to parse playlist
     * @param text playlist as string
     */
    uploadAsText(playlist: string): void {
        this.store.dispatch(
            PlaylistActions.parsePlaylist({
                uploadType: 'TEXT',
                ...(this.autoImportEpg() ? {} : { autoImportEpg: false }),
                playlist,
                title: this.translateService.instant('HOME.IMPORTED_AS_TEXT'),
            })
        );
        this.closeDialog();
    }

    closeDialog(): void {
        this.drafts.clearAll();
        this.urlImport.cancel();
        this.stalkerImport()?.cancelPendingImport?.();
        this.dialogRef.close();
    }
}

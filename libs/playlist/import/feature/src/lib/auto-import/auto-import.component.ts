import {
    afterNextRender,
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    ElementRef,
    inject,
    Injector,
    input,
    OnInit,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { NgTemplateOutlet } from '@angular/common';
import { MatButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import {
    detectProviderImportCandidates,
    type ProviderImportCandidate,
    type ProviderImportConfidence,
    type ProviderImportKind,
} from '@iptvnator/shared/interfaces/provider-import';
import { SOURCE_TYPE_ICONS } from '@iptvnator/shared/interfaces';
import {
    FieldComponent,
    FieldControlDirective,
} from '@iptvnator/ui/components/form-field';
import {
    RadioGroupDirective,
    RadioOptionDirective,
} from '@iptvnator/ui/components/radio-group';
import { DragDropFileUploadDirective } from '../file-upload/drag-drop-file-upload.directive';
import type { SourceListAdd } from '../source-list/source-list-add';
import { SourceListComponent } from '../source-list/source-list.component';
import { maskUrlPasswords } from './mask-url-passwords';

interface CandidateSummaryRow {
    labelKey: string;
    value: string;
}

/** The source type a "fill in by hand" link opens. */
export type ManualSourceKind = 'm3u' | 'xtream' | 'stalker';

/** What the dialog reports about the source being checked and added. */
export interface AutoImportStatus {
    state: 'running' | 'failed';
    messages: { key: string; params?: Record<string, unknown> }[];
    /** A diagnostic identifier, shown after the text. */
    code?: string | null;
    /** The source can be stored although its check failed. */
    canAddAnyway?: boolean;
    /** What the user can approve to try again, such as a certificate. */
    recovery?: { actionKey: string; run: () => void } | null;
}

/** Far more than the longest list; a larger file is not one. */
const MAX_TEXT_FILE_BYTES = 1024 * 1024;

const KIND_ICONS: Record<ProviderImportKind, string> = {
    xtream: SOURCE_TYPE_ICONS.xtream,
    stalker: SOURCE_TYPE_ICONS.stalker,
    'm3u-url': SOURCE_TYPE_ICONS['m3u-url'],
    'm3u-text': SOURCE_TYPE_ICONS['m3u-text'],
};

const KIND_LABEL_KEYS: Record<ProviderImportKind, string> = {
    xtream: 'HOME.ADD_PLAYLIST.METHOD_XTREAM_LABEL',
    stalker: 'WORKSPACE.SHELL.STALKER_PORTAL',
    'm3u-url': 'HOME.ADD_PLAYLIST.METHOD_URL_LABEL',
    'm3u-text': 'HOME.ADD_PLAYLIST.METHOD_TEXT_LABEL',
};

/** A confident match needs no badge; the weaker two say so. */
const CONFIDENCE_LABEL_KEYS: Record<ProviderImportConfidence, string | null> = {
    high: null,
    medium: 'HOME.AUTO_DETECT.CONFIDENCE_MEDIUM',
    low: 'HOME.AUTO_DETECT.CONFIDENCE_LOW',
};

const MANUAL_KINDS: {
    value: ManualSourceKind;
    labelKey: string;
    icon: string;
}[] = [
    {
        value: 'm3u',
        labelKey: 'DIALOGS.SOURCE_KIND.M3U',
        icon: SOURCE_TYPE_ICONS.m3u,
    },
    {
        value: 'xtream',
        labelKey: 'DIALOGS.SOURCE_KIND.XTREAM',
        icon: SOURCE_TYPE_ICONS.xtream,
    },
    {
        value: 'stalker',
        labelKey: 'DIALOGS.SOURCE_KIND.STALKER',
        icon: SOURCE_TYPE_ICONS.stalker,
    },
];

/**
 * The add-source dialog's first view: one field that takes a link, a
 * provider's message or playlist text and runs it through the deterministic
 * `detectProviderImportCandidates` on every edit. A recognized source renders
 * as a card with its name; one source offered in several forms renders as a
 * choice of one, and a list of sources as a checklist (`source-list/`).
 *
 * Detection is local and adds nothing. The dialog's Add button hands the
 * picked candidate to the matching import form, which checks and stores it,
 * so the forms (and their behavioral probes) stay the single path into the
 * store. This view only shows what the dialog reports back in `status`.
 */
@Component({
    selector: 'app-auto-import',
    templateUrl: './auto-import.component.html',
    styleUrl: './auto-import.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        DragDropFileUploadDirective,
        FieldComponent,
        FieldControlDirective,
        MatButton,
        MatIcon,
        NgTemplateOutlet,
        RadioGroupDirective,
        RadioOptionDirective,
        ReactiveFormsModule,
        SourceListComponent,
        TranslatePipe,
    ],
})
export class AutoImportComponent implements OnInit {
    /** "Edit details": open the candidate's form, prefilled. */
    readonly candidateSelected = output<ProviderImportCandidate>();
    readonly manualRequested = output<ManualSourceKind>();
    readonly fileRequested = output<void>();
    readonly filesDropped = output<FileList>();
    readonly addAnywayRequested = output<void>();
    /** Another candidate, name or text: an earlier check no longer applies. */
    readonly selectionChanged = output<void>();

    /**
     * The pasted text lives in the DIALOG, not here: opening a form destroys
     * this component, and coming back to compare or pick another candidate
     * must not cost the user their paste. The dialog feeds the last text back
     * in and listens for edits.
     */
    readonly initialText = input('');
    readonly textChanged = output<string>();
    readonly status = input<AutoImportStatus | null>(null);
    /** Set while the paste holds several sources to go through as a list. */
    readonly list = input<SourceListAdd | null>(null);

    readonly manualKinds = MANUAL_KINDS;
    private readonly injector = inject(Injector);
    readonly textControl = new FormControl('', { nonNullable: true });
    readonly dragging = signal(false);
    private readonly textArea =
        viewChild<ElementRef<HTMLTextAreaElement>>('textArea');
    private readonly statusLine =
        viewChild<ElementRef<HTMLElement>>('statusLine');

    private readonly textValue = toSignal(this.textControl.valueChanges, {
        initialValue: '',
    });
    private readonly pickedIndex = signal(0);
    /** Names the user typed, by candidate position; a new paste drops them. */
    private readonly names = signal<Record<number, string>>({});

    readonly candidates = computed(() =>
        detectProviderImportCandidates(this.textValue())
    );
    readonly hasText = computed(() => this.textValue().trim().length > 0);
    readonly several = computed(() => this.candidates().length > 1);
    /**
     * An Xtream playlist link is one source the detector offers twice: as the
     * account behind it and as the plain playlist it downloads.
     */
    readonly sameLink = computed(() => {
        const [first, second, ...rest] = this.candidates();
        return (
            rest.length === 0 &&
            first?.kind === 'xtream' &&
            second?.kind === 'm3u-url' &&
            !!first.serverUrl &&
            !!second.url?.startsWith(first.serverUrl)
        );
    });
    readonly picked = computed(() =>
        Math.min(this.pickedIndex(), Math.max(this.candidates().length - 1, 0))
    );
    readonly busy = computed(
        () => this.status()?.state === 'running' || !!this.list()?.busy()
    );
    readonly listDone = computed(() => this.list()?.phase() === 'done');

    /** The candidate Add would store, under the name shown on its card. */
    readonly current = computed<ProviderImportCandidate | null>(() => {
        const candidate = this.candidates()[this.picked()];
        if (!candidate) return null;
        const name = this.names()[this.picked()]?.trim();
        return name ? { ...candidate, suggestedTitle: name } : candidate;
    });

    constructor() {
        this.textControl.valueChanges
            .pipe(takeUntilDestroyed())
            .subscribe((value) => {
                this.pickedIndex.set(0);
                this.names.set({});
                this.textChanged.emit(value);
                this.selectionChanged.emit();
            });
        // The field is locked while its source is being checked: an edit
        // could not reach the request that is already on the wire.
        effect(() => {
            if (this.busy()) this.textControl.disable({ emitEvent: false });
            else this.textControl.enable({ emitEvent: false });
        });
        // Add sits in the dialog footer, so on a short window the result
        // could land out of view.
        effect(() => {
            if (this.status())
                this.statusLine()?.nativeElement.scrollIntoView?.({
                    block: 'nearest',
                });
        });
    }

    ngOnInit(): void {
        const initial = this.initialText();
        if (initial) {
            this.textControl.setValue(initial);
        }
    }

    /** A text file holds what would be pasted; a playlist has its own form. */
    async onFilesDropped(files: FileList): Promise<void> {
        if (this.busy()) return;
        const file = files[0];
        if (!/\.txt$/i.test(file.name) || file.size > MAX_TEXT_FILE_BYTES) {
            this.filesDropped.emit(files);
            return;
        }
        this.textControl.setValue(await file.text());
    }

    /** Empties the field for the next paste. */
    clear(): void {
        this.textControl.setValue('');
        afterNextRender(() => this.focus(), { injector: this.injector });
    }

    focus(): void {
        this.textArea()?.nativeElement.focus();
    }

    pick(index: number): void {
        if (this.busy() || index === this.picked()) return;
        this.pickedIndex.set(index);
        this.selectionChanged.emit();
    }

    nameOf(index: number): string {
        return (
            this.names()[index] ??
            this.candidates()[index]?.suggestedTitle ??
            ''
        );
    }

    rename(index: number, event: Event): void {
        const value = (event.target as HTMLInputElement).value;
        this.names.update((names) => ({ ...names, [index]: value }));
        this.selectionChanged.emit();
    }

    editDetails(): void {
        const candidate = this.current();
        if (candidate) this.candidateSelected.emit(candidate);
    }

    kindIcon(kind: ProviderImportKind): string {
        return KIND_ICONS[kind];
    }

    kindLabelKey(kind: ProviderImportKind): string {
        return KIND_LABEL_KEYS[kind];
    }

    confidenceLabelKey(confidence: ProviderImportConfidence): string | null {
        return CONFIDENCE_LABEL_KEYS[confidence];
    }

    /**
     * Rows shown on a candidate card. Labels reuse the import forms' own
     * translation keys so the card vocabulary matches the form it prefills.
     * The password is never rendered — its presence is stated with a mask.
     */
    summaryRows(candidate: ProviderImportCandidate): CandidateSummaryRow[] {
        const rows: CandidateSummaryRow[] = [];
        const push = (labelKey: string, value: string | undefined) => {
            if (value) {
                rows.push({ labelKey, value });
            }
        };
        switch (candidate.kind) {
            case 'm3u-url':
                // get.php links carry the password in their query — the card
                // must not show it while every other password here is masked.
                // The candidate keeps the untouched URL for prefilling.
                push(
                    'HOME.URL_UPLOAD.PLAYLIST_URL',
                    candidate.url && maskUrlPasswords(candidate.url)
                );
                break;
            case 'xtream':
                push('HOME.XTREAM_PLAYLIST.SERVER_URL', candidate.serverUrl);
                push('HOME.XTREAM_PLAYLIST.USERNAME', candidate.username);
                push(
                    'HOME.XTREAM_PLAYLIST.PASSWORD',
                    candidate.password ? '••••••' : undefined
                );
                break;
            case 'stalker':
                push('HOME.STALKER_PORTAL.SERVER_URL', candidate.portalUrl);
                push('HOME.STALKER_PORTAL.MAC_ADDRESS', candidate.macAddress);
                push(
                    'HOME.STALKER_PORTAL.SERIAL_NUMBER',
                    candidate.serialNumber
                );
                push('HOME.STALKER_PORTAL.DEVICE_ID_1', candidate.deviceId1);
                push('HOME.STALKER_PORTAL.DEVICE_ID_2', candidate.deviceId2);
                push('HOME.STALKER_PORTAL.SIGNATURE_1', candidate.signature1);
                push('HOME.STALKER_PORTAL.SIGNATURE_2', candidate.signature2);
                push('HOME.XTREAM_PLAYLIST.USERNAME', candidate.username);
                push(
                    'HOME.XTREAM_PLAYLIST.PASSWORD',
                    candidate.password ? '••••••' : undefined
                );
                break;
            case 'm3u-text':
                break;
        }
        return rows;
    }
}

import {
    Component,
    inject,
    computed,
    output,
    ElementRef,
    viewChild,
    ChangeDetectionStrategy,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import {
    FormBuilder,
    FormControl,
    FormGroup,
    ReactiveFormsModule,
    Validators,
} from '@angular/forms';
import { TranslatePipe } from '@ngx-translate/core';
import { detectProviderImportCandidates } from '@iptvnator/shared/interfaces/provider-import';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import {
    FieldComponent,
    FieldControlDirective,
} from '@iptvnator/ui/components/form-field';
import { RevealDetailsDirective } from '@iptvnator/ui/components/reveal-details';
import {
    suggestXtreamFromUrl,
    UrlXtreamSuggestion,
} from './url-xtream-suggestion';

@Component({
    selector: 'app-url-upload',
    templateUrl: './url-upload.component.html',
    styleUrl: './url-upload.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        FieldComponent,
        FieldControlDirective,
        MatButtonModule,
        ReactiveFormsModule,
        TranslatePipe,
        RevealDetailsDirective,
    ],
})
export class UrlUploadComponent {
    private readonly fb = inject(FormBuilder);
    private readonly runtime = inject(RuntimeCapabilitiesService);

    readonly form: FormGroup<{
        playlistName: FormControl<string>;
        playlistUrl: FormControl<string>;
        userAgent: FormControl<string>;
    }> = this.fb.nonNullable.group({
        playlistUrl: [
            '',
            [
                Validators.required,
                (control) => {
                    try {
                        const url = new URL(control.value.trim());
                        return /^https?:\/\//i.test(control.value.trim()) &&
                            /^https?:$/.test(url.protocol) &&
                            url.hostname
                            ? null
                            : { url: true };
                    } catch {
                        return { url: true };
                    }
                },
            ],
        ],
        playlistName: [''],
        userAgent: [''],
    });
    readonly isDesktop = this.runtime.isElectron;
    readonly userAgent = toSignal(this.form.controls.userAgent.valueChanges, {
        initialValue: '',
    });
    private readonly urlInput =
        viewChild<ElementRef<HTMLInputElement>>('urlInput');
    readonly xtreamSelected = output<UrlXtreamSuggestion>();
    /** More than a link was pasted: a message or a whole playlist. */
    readonly messagePasted = output<string>();
    private readonly playlistUrl = toSignal(
        this.form.controls.playlistUrl.valueChanges,
        {
            initialValue: '',
        }
    );
    readonly xtreamSuggestion = computed(() =>
        suggestXtreamFromUrl(this.playlistUrl())
    );

    focusUrl(): void {
        this.urlInput()?.nativeElement.focus();
    }

    /**
     * A one-line field would strip the line breaks of a provider's message
     * and keep an unusable link, so a paste with a source in it goes to the
     * dialog whole. A plain link stays a normal paste.
     */
    onPaste(event: ClipboardEvent): void {
        const text = event.clipboardData?.getData('text/plain').trim() ?? '';
        if (!/\s/.test(text) || !detectProviderImportCandidates(text).length)
            return;
        event.preventDefault();
        this.messagePasted.emit(text);
    }

    useXtream(): void {
        const candidate = this.xtreamSuggestion();
        if (!candidate || this.form.disabled) return;
        const draft = this.form.getRawValue();
        this.xtreamSelected.emit({
            ...candidate,
            suggestedTitle:
                draft.playlistName.trim() || candidate.suggestedTitle,
            userAgent: draft.userAgent.trim() || undefined,
        });
    }

    clearForm(): void {
        this.form.reset({
            playlistName: '',
            playlistUrl: '',
            userAgent: '',
        });
    }
}

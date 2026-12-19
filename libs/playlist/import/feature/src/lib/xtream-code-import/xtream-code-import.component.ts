import {
    afterRenderEffect,
    Component,
    EventEmitter,
    Output,
    inject,
    viewChild,
    ChangeDetectionStrategy,
    ElementRef,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
    AbstractControl,
    FormControl,
    FormGroup,
    FormsModule,
    ReactiveFormsModule,
    ValidationErrors,
    Validators,
} from '@angular/forms';
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { Store } from '@ngrx/store';
import { TranslatePipe } from '@ngx-translate/core';
import { PlaylistActions } from '@iptvnator/m3u-state';
import {
    createXtreamConnectionTestState,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import { XtreamContentSelectionComponent } from '@iptvnator/ui/components';
import { PasswordVisibilityToggleDirective } from '@iptvnator/ui/components/password-visibility-toggle';
import {
    createRandomId,
    extractXtreamCredentialsFromUrl,
    normalizeXtreamServerUrl,
    XtreamContentType,
    XTREAM_CONTENT_TYPES,
    Playlist,
} from '@iptvnator/shared/interfaces';
import {
    FieldComponent,
    FieldControlDirective,
} from '@iptvnator/ui/components/form-field';
import { RevealDetailsDirective } from '@iptvnator/ui/components/reveal-details';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('XtreamImport');

function xtreamServerUrlValidator(
    control: AbstractControl
): ValidationErrors | null {
    const value = control.value;
    if (typeof value !== 'string' || value.trim().length === 0) {
        return null;
    }

    try {
        normalizeXtreamServerUrl(value);
        return null;
    } catch {
        return { xtreamServerUrl: true };
    }
}

@Component({
    imports: [
        XtreamContentSelectionComponent,
        FieldComponent,
        FieldControlDirective,
        FormsModule,
        MatIcon,
        MatIconButton,
        PasswordVisibilityToggleDirective,
        ReactiveFormsModule,
        TranslatePipe,
        RevealDetailsDirective,
    ],
    selector: 'app-xtream-code-import',
    templateUrl: './xtream-code-import.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
    styles: [
        `
            :host {
                display: flex;
                margin: 10px;
                justify-content: center;
            }

            /* Outranks the dialog's 4px form gap, sized for Material fields. */
            :host form {
                display: flex;
                flex-direction: column;
                gap: var(--app-space-3);
                width: 100%;
            }
        `,
    ],
})
export class XtreamCodeImportComponent {
    @Output() addClicked = new EventEmitter<void>();
    URL_REGEX = /^\s*https?:\/\/[^ "]+\s*$/;

    form = new FormGroup({
        _id: new FormControl(createRandomId()),
        title: new FormControl('', [Validators.required]),
        password: new FormControl('', [Validators.required]),
        username: new FormControl('', [Validators.required]),
        userAgent: new FormControl(''),
        serverUrl: new FormControl('', [
            Validators.required,
            Validators.pattern(this.URL_REGEX),
            xtreamServerUrlValidator,
        ]),
        importDate: new FormControl(new Date().toISOString()),
        xtreamContentTypes: new FormControl<XtreamContentType[]>(
            [...XTREAM_CONTENT_TYPES],
            { nonNullable: true }
        ),
    });

    readonly store = inject(Store);
    readonly userAgent = toSignal(this.form.controls.userAgent.valueChanges, {
        initialValue: '',
    });
    readonly runtime = inject(RuntimeCapabilitiesService);
    readonly connectionTest = createXtreamConnectionTestState(this.form);
    private readonly testStatus =
        viewChild<ElementRef<HTMLElement>>('testStatus');
    private readonly passwordToggle = viewChild(
        PasswordVisibilityToggleDirective
    );
    private readonly titleInput =
        viewChild<ElementRef<HTMLInputElement>>('titleInput');

    constructor() {
        // The result renders under the server URL while Test sits in the
        // dialog footer, so on a short window (a TV, or with the on-screen
        // keyboard up) it lands out of view. Same as the Stalker feedback.
        afterRenderEffect(() => {
            const status = this.testStatus();
            if (this.connectionTest.result() && status) {
                status.nativeElement.scrollIntoView?.({ block: 'nearest' });
            }
        });
    }

    focusTitle(): void {
        this.titleInput()?.nativeElement.focus();
    }

    get isTestingConnection(): boolean {
        return this.connectionTest.testing();
    }

    testConnection(allowHttpFallback = false): Promise<void> {
        return this.connectionTest.test(allowHttpFallback);
    }

    clearForm(): void {
        // A cleared form is a fresh entry: the next password starts masked.
        this.passwordToggle()?.hide();
        this.form.reset({
            _id: createRandomId(),
            title: '',
            password: '',
            username: '',
            userAgent: '',
            serverUrl: '',
            importDate: new Date().toISOString(),
            xtreamContentTypes: [...XTREAM_CONTENT_TYPES],
        });
    }

    addPlaylist() {
        if (!this.form.valid || this.isTestingConnection) return;

        const connection = this.getNormalizedConnection();
        if (!connection) {
            return;
        }

        this.store.dispatch(
            PlaylistActions.addPlaylist({
                playlist: {
                    ...this.form.value,
                    password: connection.password,
                    serverUrl: connection.serverUrl,
                    username: connection.username,
                    userAgent:
                        this.form.controls.userAgent.value?.trim() || undefined,
                } as Playlist,
            })
        );
        this.addClicked.emit();
    }

    extractParams(urlAsString: string): void {
        if (
            this.form.get('username')?.value !== '' ||
            this.form.get('password')?.value !== ''
        )
            return;
        try {
            const credentials = extractXtreamCredentialsFromUrl(urlAsString);
            if (!credentials) {
                return;
            }

            this.form.get('username')?.setValue(credentials.username);
            this.form.get('password')?.setValue(credentials.password);
        } catch (error) {
            logger.error('Invalid URL', error);
        }
    }

    private getNormalizedConnection(): {
        password: string;
        serverUrl: string;
        username: string;
    } | null {
        try {
            return {
                password: (this.form.value.password as string).trim(),
                serverUrl: normalizeXtreamServerUrl(
                    this.form.value.serverUrl as string
                ),
                username: (this.form.value.username as string).trim(),
            };
        } catch {
            return null;
        }
    }
}

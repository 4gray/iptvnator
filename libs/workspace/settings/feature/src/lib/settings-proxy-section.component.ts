import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    OnInit,
    signal,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { TranslateModule } from '@ngx-translate/core';
import {
    FieldComponent,
    FieldControlDirective,
} from '@iptvnator/ui/components/form-field';
import { provideFormFieldDefaults } from '@iptvnator/ui/components/form-field-defaults';
import type { ProxyConfig, ProxyMode } from '@iptvnator/shared/interfaces';
import { SettingsProxyFacade } from './settings-proxy.facade';

/** A manual proxy URL: http(s) or socks, `scheme://host[:port]`. */
const PROXY_URL_PATTERN = /^(https?|socks|socks5|socks5h):\/\/[^\s/]+$/i;

/** A SOCKS proxy URL (socks/socks5/socks5h), for the in-app-auth warning. */
const SOCKS_URL_PATTERN = /^socks(5h?)?:\/\//i;

@Component({
    selector: 'app-settings-proxy-section',
    templateUrl: './settings-proxy-section.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [provideFormFieldDefaults()],
    imports: [
        FieldComponent,
        FieldControlDirective,
        ReactiveFormsModule,
        MatButtonModule,
        MatFormFieldModule,
        MatIconModule,
        MatProgressSpinnerModule,
        MatSelectModule,
        TranslateModule,
    ],
    styles: [
        `
            :host {
                display: contents;
            }

            .proxy-note {
                margin: 0 16px 16px;
            }

            .proxy-actions {
                display: flex;
                flex-wrap: wrap;
                gap: 8px;
                justify-content: flex-end;
            }

            .proxy-result {
                align-items: flex-start;
                display: flex;
                font-size: var(--app-text-sm);
                gap: 6px;
                margin: 12px 0 0;
                overflow-wrap: anywhere;

                mat-icon {
                    color: var(--app-selection-color);
                    flex-shrink: 0;
                    font-size: 18px;
                    height: 18px;
                    width: 18px;
                }
            }

            .proxy-result--error mat-icon {
                color: var(--mat-sys-error);
            }
        `,
    ],
})
export class SettingsProxySectionComponent implements OnInit {
    private readonly fb = inject(FormBuilder);
    protected readonly facade = inject(SettingsProxyFacade);

    protected readonly form = this.fb.nonNullable.group({
        mode: this.fb.nonNullable.control<ProxyMode>('system'),
        url: this.fb.nonNullable.control(''),
        username: this.fb.nonNullable.control(''),
        password: this.fb.nonNullable.control(''),
        bypass: this.fb.nonNullable.control(''),
    });

    private readonly mode = toSignal(this.form.controls.mode.valueChanges, {
        initialValue: this.form.controls.mode.value,
    });
    protected readonly isManual = computed(() => this.mode() === 'manual');

    private readonly url = toSignal(this.form.controls.url.valueChanges, {
        initialValue: this.form.controls.url.value,
    });
    private readonly username = toSignal(
        this.form.controls.username.valueChanges,
        { initialValue: this.form.controls.username.value }
    );

    /** Whether a password is already stored, so the field can say so. */
    protected readonly passwordSet = computed(
        () => this.facade.state()?.passwordSet ?? false
    );

    /**
     * An error from reading the saved proxy file at startup: the file was
     * present but unreadable, so it was not applied. The banner tells the user
     * and invites a re-save to repair it; this is distinct from the facade's
     * `error` signal, which reports a failed save/test (issue #153, point 2).
     */
    protected readonly storedError = computed(
        () => this.facade.state()?.error ?? null
    );

    /**
     * Whether the password field was edited this session. The store removes a
     * saved password only when handed `''`, and keeps it on `undefined`, so a
     * cleared-but-untouched field must stay `undefined` (issue #153, point 8c).
     */
    private readonly passwordDirty = signal(false);

    /**
     * A SOCKS proxy with a username set: the in-app player (Chromium) cannot
     * authenticate SOCKS5 yet, so warn without blocking the save (issue #153,
     * point 3 — a later PR adds a local bridge; playlist/EPG requests already
     * use the credentials through the main-process agent).
     */
    protected readonly socksAuthWarning = computed(
        () =>
            this.isManual() &&
            this.username().trim().length > 0 &&
            SOCKS_URL_PATTERN.test(this.url().trim())
    );

    /**
     * Whether the saved settings are in the form. Until then the fields and
     * buttons are locked, so an early Save cannot replace the stored proxy with
     * the defaults, and the draft/dirty listeners stay quiet.
     */
    protected readonly ready = signal(false);

    constructor() {
        // URL validators apply only in Manual mode: a stale invalid URL must
        // not block saving Off/System (issue #153, point 8a).
        effect(() => this.applyUrlValidators(this.mode()));

        // Lock the fields while a save or test is in flight. Otherwise an edit
        // made during the store round-trip is silently dropped when the form
        // is reset on completion (issue #153). Driven by the facade's `busy`
        // signal; `emitEvent: false` keeps it out of the draft/dirty listeners.
        effect(() => {
            if (this.facade.busy() || !this.ready()) {
                this.form.disable({ emitEvent: false });
            } else {
                this.form.enable({ emitEvent: false });
            }
        });

        this.form.controls.password.valueChanges
            .pipe(takeUntilDestroyed())
            .subscribe(() => {
                if (this.ready()) this.passwordDirty.set(true);
            });

        // Persist every edit so it survives a switch to another settings
        // section and back (issue #153, point 8b).
        this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => {
            if (this.ready()) this.persistDraft();
        });
    }

    async ngOnInit(): Promise<void> {
        await this.facade.load();

        const draft = this.facade.draft();
        if (draft) {
            this.form.setValue({
                mode: draft.mode,
                url: draft.url,
                username: draft.username,
                password: draft.password,
                bypass: draft.bypass,
            });
            this.passwordDirty.set(draft.passwordDirty);
        } else {
            const config = this.facade.state()?.config;
            if (config) {
                this.form.patchValue({
                    mode: config.mode,
                    url: config.url ?? '',
                    username: config.username ?? '',
                    bypass: (config.bypass ?? []).join('\n'),
                });
            }
            this.passwordDirty.set(false);
        }

        // Validators depend on the now-hydrated mode; the constructor effect
        // ran once against the default before the value was applied.
        this.applyUrlValidators(this.form.controls.mode.value);
        this.ready.set(true);
    }

    private applyUrlValidators(mode: ProxyMode): void {
        const url = this.form.controls.url;
        if (mode === 'manual') {
            url.setValidators([
                Validators.required,
                Validators.pattern(PROXY_URL_PATTERN),
            ]);
        } else {
            url.clearValidators();
            url.setErrors(null);
        }
        url.updateValueAndValidity({ emitEvent: false });
    }

    private persistDraft(): void {
        const value = this.form.getRawValue();
        this.facade.draft.set({
            mode: value.mode,
            url: value.url,
            username: value.username,
            password: value.password,
            bypass: value.bypass,
            passwordDirty: this.passwordDirty(),
        });
    }

    protected buildConfig(): ProxyConfig {
        const value = this.form.getRawValue();
        if (value.mode !== 'manual') {
            return { mode: value.mode };
        }
        const bypass = value.bypass
            .split(/[\n,]/)
            .map((entry) => entry.trim())
            .filter(Boolean);
        return {
            mode: 'manual',
            url: value.url.trim(),
            username: value.username.trim() || undefined,
            // Untouched keeps the saved password (`undefined`); an edited field
            // sends its value, which is `''` when cleared so the store removes
            // the saved password (issue #153, point 8c).
            password: this.passwordDirty() ? value.password : undefined,
            bypass,
            scope: 'global',
        };
    }

    protected async save(): Promise<void> {
        if (this.form.invalid) return;
        await this.facade.save(this.buildConfig());
        // A failed save keeps the form and the typed password so the user can
        // retry; the facade exposes the error for the template.
        if (this.facade.error()) return;
        this.form.controls.password.reset('', { emitEvent: false });
        this.passwordDirty.set(false);
    }

    protected test(): void {
        if (this.form.invalid) return;
        void this.facade.test(this.buildConfig());
    }
}

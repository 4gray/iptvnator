import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    OnInit,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
    FormBuilder,
    ReactiveFormsModule,
    Validators,
} from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatRadioModule } from '@angular/material/radio';
import { TranslateModule } from '@ngx-translate/core';
import { provideFormFieldDefaults } from '@iptvnator/ui/components/form-field-defaults';
import type { ProxyConfig, ProxyMode } from '@iptvnator/shared/interfaces';
import { SettingsProxyFacade } from './settings-proxy.facade';

/** A manual proxy URL: http(s) or socks, `scheme://host[:port]`. */
const PROXY_URL_PATTERN = /^(https?|socks|socks5|socks5h):\/\/[^\s/]+$/i;

@Component({
    selector: 'app-settings-proxy-section',
    templateUrl: './settings-proxy-section.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [provideFormFieldDefaults(), SettingsProxyFacade],
    imports: [
        ReactiveFormsModule,
        MatButtonModule,
        MatFormFieldModule,
        MatIconModule,
        MatInputModule,
        MatProgressSpinnerModule,
        MatRadioModule,
        TranslateModule,
    ],
    styles: [':host { display: contents; }'],
})
export class SettingsProxySectionComponent implements OnInit {
    private readonly fb = inject(FormBuilder);
    protected readonly facade = inject(SettingsProxyFacade);

    protected readonly form = this.fb.nonNullable.group({
        mode: this.fb.nonNullable.control<ProxyMode>('system'),
        url: this.fb.nonNullable.control('', {
            validators: [Validators.pattern(PROXY_URL_PATTERN)],
        }),
        username: this.fb.nonNullable.control(''),
        password: this.fb.nonNullable.control(''),
        bypass: this.fb.nonNullable.control(''),
    });

    private readonly mode = toSignal(this.form.controls.mode.valueChanges, {
        initialValue: this.form.controls.mode.value,
    });
    protected readonly isManual = computed(() => this.mode() === 'manual');

    /** Whether a password is already stored, so the field can say so. */
    protected readonly passwordSet = computed(
        () => this.facade.state()?.passwordSet ?? false
    );

    async ngOnInit(): Promise<void> {
        await this.facade.load();
        const config = this.facade.state()?.config;
        if (config) {
            this.form.patchValue({
                mode: config.mode,
                url: config.url ?? '',
                username: config.username ?? '',
                bypass: (config.bypass ?? []).join('\n'),
            });
        }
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
            // Empty keeps the stored password; a typed value replaces it.
            password: value.password ? value.password : undefined,
            bypass,
            scope: 'global',
        };
    }

    protected async save(): Promise<void> {
        if (this.form.invalid) return;
        await this.facade.save(this.buildConfig());
        this.form.controls.password.reset('');
    }

    protected test(): void {
        if (this.form.invalid) return;
        void this.facade.test(this.buildConfig());
    }
}

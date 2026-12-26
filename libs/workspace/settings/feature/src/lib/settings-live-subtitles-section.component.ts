import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    computed,
    effect,
    inject,
    signal,
} from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import type { ErrorStateMatcher } from '@angular/material/core';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import {
    MatSlideToggleChange,
    MatSlideToggleModule,
} from '@angular/material/slide-toggle';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    normalizeLiveSubtitleEngineUrl,
    probeLiveSubtitleEngine,
} from '@iptvnator/playback/util';
import {
    DEFAULT_LIVE_SUBTITLES_ENGINE_URL,
    LIVE_SUBTITLES_LAB,
    LIVE_SUBTITLES_LANGUAGES,
} from '@iptvnator/shared/interfaces';
import {
    FieldComponent,
    FieldControlDirective,
} from '@iptvnator/ui/components/form-field';
import { provideFormFieldDefaults } from '@iptvnator/ui/components/form-field-defaults';
import { LabRequirementsComponent } from './lab-requirements.component';
import { SettingsLabsFacade } from './settings-labs.facade';

type EngineState =
    | { kind: 'checking' }
    | { kind: 'found'; name: string }
    | { kind: 'missing' };

const PROBE_EVERY_MS = 5000;

/**
 * Settings → Labs → Live subtitles: where the engine is, which language the
 * subtitles are written in, whether a live picture is held back and whether
 * the translation is spoken. The
 * page exists only while the lab is on and writes at once.
 */
@Component({
    selector: 'app-settings-live-subtitles-section',
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [SettingsLabsFacade, provideFormFieldDefaults()],
    imports: [
        FieldComponent,
        FieldControlDirective,
        LabRequirementsComponent,
        MatFormFieldModule,
        MatSelectModule,
        MatSlideToggleModule,
        ReactiveFormsModule,
        TranslatePipe,
    ],
    templateUrl: './settings-live-subtitles-section.component.html',
    styles: [':host { display: contents; }'],
})
export class SettingsLiveSubtitlesSectionComponent {
    readonly facade = inject(SettingsLabsFacade);
    private readonly translate = inject(TranslateService);
    readonly lab = LIVE_SUBTITLES_LAB;
    readonly defaultEngineUrl = DEFAULT_LIVE_SUBTITLES_ENGINE_URL;
    readonly options = computed(() => this.facade.labs().liveSubtitlesOptions);
    readonly engineUrl = new FormControl('', { nonNullable: true });
    readonly engineUrlInvalid = signal(false);
    /** The address is checked on save, not by a validator. */
    readonly engineUrlError: ErrorStateMatcher = {
        isErrorState: () => this.engineUrlInvalid(),
    };
    readonly engine = signal<EngineState>({ kind: 'checking' });
    readonly languages = computed(() => {
        const names = languageNames(this.translate.currentLang);
        return LIVE_SUBTITLES_LANGUAGES.map((code) => ({
            code,
            name: names(code),
        })).sort((a, b) => a.name.localeCompare(b.name));
    });
    private probeToken = 0;

    constructor() {
        effect(() => {
            const url = this.options().engineUrl;
            if (!this.engineUrl.dirty) {
                this.engineUrl.setValue(url, { emitEvent: false });
            }
            this.engine.set({ kind: 'checking' });
            void this.probe(url);
        });
        const timer = setInterval(
            () => void this.probe(this.options().engineUrl),
            PROBE_EVERY_MS
        );
        inject(DestroyRef).onDestroy(() => {
            clearInterval(timer);
            this.probeToken += 1;
        });
    }

    async saveEngineUrl(): Promise<void> {
        const typed = this.engineUrl.value.trim();
        const url = typed
            ? normalizeLiveSubtitleEngineUrl(typed)
            : this.defaultEngineUrl;
        this.engineUrlInvalid.set(!url);
        if (!url) {
            return;
        }
        this.engineUrl.reset(url);
        if (url !== this.options().engineUrl) {
            await this.facade.setOptions('liveSubtitles', { engineUrl: url });
        }
    }

    setTargetLanguage(targetLanguage: string): void {
        void this.facade.setOptions('liveSubtitles', { targetLanguage });
    }

    setSourceLanguage(sourceLanguage: string): void {
        void this.facade.setOptions('liveSubtitles', { sourceLanguage });
    }

    async onToggleHold(event: MatSlideToggleChange): Promise<void> {
        const saved = await this.facade.setOptions('liveSubtitles', {
            holdLivePicture: event.checked,
        });
        if (!saved) {
            event.source.checked = this.options().holdLivePicture;
        }
    }

    async onToggleVoice(event: MatSlideToggleChange): Promise<void> {
        const saved = await this.facade.setOptions('liveSubtitles', {
            voiceOver: event.checked,
        });
        if (!saved) {
            event.source.checked = this.options().voiceOver;
        }
    }

    private async probe(url: string): Promise<void> {
        const token = ++this.probeToken;
        const hello = await probeLiveSubtitleEngine(url);
        if (token !== this.probeToken) {
            return;
        }
        this.engine.set(
            hello ? { kind: 'found', name: hello.engine } : { kind: 'missing' }
        );
    }
}

/**
 * `Intl.DisplayNames` is ES2021 and the app compiles against the es2018
 * lib, so it is reached through a narrow shim.
 */
const DisplayNames = (
    Intl as unknown as {
        DisplayNames?: new (
            locales: string[],
            options: { type: 'language' }
        ) => { of(code: string): string | undefined };
    }
).DisplayNames;

/** Language names in the interface language, falling back to the code. */
function languageNames(locale: string | undefined): (code: string) => string {
    try {
        if (!DisplayNames) {
            return (code) => code;
        }
        const display = new DisplayNames([locale || 'en', 'en'], {
            type: 'language',
        });
        return (code) => {
            const name = display.of(code) ?? code;
            return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
        };
    } catch {
        return (code) => code;
    }
}

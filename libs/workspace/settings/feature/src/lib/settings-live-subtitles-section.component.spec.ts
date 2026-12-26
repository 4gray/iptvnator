import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import {
    DEFAULT_LABS_SETTINGS,
    type LiveSubtitlesLabOptions,
} from '@iptvnator/shared/interfaces';
import { LabRequirementsComponent } from './lab-requirements.component';
import { SettingsLabsFacade } from './settings-labs.facade';
import { SettingsLiveSubtitlesSectionComponent } from './settings-live-subtitles-section.component';

/** A WebSocket whose engine answers, or not, as the spec says. */
class ProbeSocket {
    static engines = new Set<string>();
    private readonly handlers = new Map<string, (event: unknown) => void>();

    constructor(url: string) {
        setTimeout(() => {
            if (ProbeSocket.engines.has(url)) {
                this.handlers.get('message')?.({
                    data: '{"type":"hello","protocol":1,"engine":"Stand-in engine"}',
                });
            } else {
                this.handlers.get('error')?.({});
            }
        }, 1);
    }

    addEventListener(type: string, handler: (event: unknown) => void): void {
        this.handlers.set(type, handler);
    }

    close(): void {
        // Nothing to release.
    }
}

describe('SettingsLiveSubtitlesSectionComponent', () => {
    let fixture: ComponentFixture<SettingsLiveSubtitlesSectionComponent>;

    function setup(saved = true) {
        const options = signal<LiveSubtitlesLabOptions>(
            DEFAULT_LABS_SETTINGS.liveSubtitlesOptions
        );
        const facade = {
            busy: signal(false),
            labs: () => ({
                ...DEFAULT_LABS_SETTINGS,
                liveSubtitlesOptions: options(),
            }),
            setOptions: vi.fn(
                async (
                    _id: string,
                    patch: Partial<LiveSubtitlesLabOptions>
                ) => {
                    if (saved) options.update((old) => ({ ...old, ...patch }));
                    return saved;
                }
            ),
        };
        TestBed.configureTestingModule({
            imports: [
                SettingsLiveSubtitlesSectionComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
        }).overrideComponent(SettingsLiveSubtitlesSectionComponent, {
            // The checklist has its own spec; here it is an inert element.
            remove: {
                imports: [LabRequirementsComponent],
                providers: [SettingsLabsFacade],
            },
            add: {
                schemas: [CUSTOM_ELEMENTS_SCHEMA],
                providers: [{ provide: SettingsLabsFacade, useValue: facade }],
            },
        });
        fixture = TestBed.createComponent(
            SettingsLiveSubtitlesSectionComponent
        );
        fixture.detectChanges();
        const element: HTMLElement = fixture.nativeElement;
        const byTestId = <T extends HTMLElement>(id: string) =>
            element.querySelector<T>(`[data-test-id="${id}"]`) as T;
        const typeAddress = (value: string) => {
            const input = byTestId<HTMLInputElement>(
                'live-subtitles-engine-url'
            );
            input.value = value;
            input.dispatchEvent(new Event('input'));
            input.dispatchEvent(new Event('blur'));
        };
        const settle = async (milliseconds = 10) => {
            await vi.advanceTimersByTimeAsync(milliseconds);
            fixture.detectChanges();
        };
        return { facade, options, byTestId, typeAddress, settle };
    }

    beforeEach(() => {
        vi.useFakeTimers();
        vi.stubGlobal('WebSocket', ProbeSocket);
        ProbeSocket.engines = new Set();
    });

    afterEach(() => {
        fixture?.destroy();
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it('shows the saved address and whether an engine answers there', async () => {
        const { byTestId, settle } = setup();
        const status = byTestId('live-subtitles-engine-status');
        expect(
            byTestId<HTMLInputElement>('live-subtitles-engine-url').value
        ).toBe('ws://127.0.0.1:8765');
        expect(status.dataset['state']).toBe('checking');
        await settle();
        expect(status.dataset['state']).toBe('missing');

        // The engine is started while the page is open.
        ProbeSocket.engines.add('ws://127.0.0.1:8765');
        await settle(5100);
        expect(status.dataset['state']).toBe('found');
    });

    it('saves a typed address as a WebSocket URL and checks it', async () => {
        const { facade, byTestId, typeAddress, settle } = setup();
        ProbeSocket.engines.add('ws://192.168.1.20:9000');
        typeAddress(' 192.168.1.20:9000 ');
        await settle();
        expect(facade.setOptions).toHaveBeenCalledWith('liveSubtitles', {
            engineUrl: 'ws://192.168.1.20:9000',
        });
        expect(
            byTestId<HTMLInputElement>('live-subtitles-engine-url').value
        ).toBe('ws://192.168.1.20:9000');
        expect(byTestId('live-subtitles-engine-status').dataset['state']).toBe(
            'found'
        );
    });

    it('refuses an address that is not one and goes back to the default for none', async () => {
        const { facade, byTestId, typeAddress, settle, options } = setup();
        typeAddress('ftp://engine.example.test');
        await settle();
        expect(facade.setOptions).not.toHaveBeenCalled();
        expect(byTestId('live-subtitles-engine-error')).not.toBeNull();

        options.update((old) => ({ ...old, engineUrl: 'ws://10.0.0.2:1' }));
        typeAddress('');
        await settle();
        expect(facade.setOptions).toHaveBeenCalledWith('liveSubtitles', {
            engineUrl: 'ws://127.0.0.1:8765',
        });
    });

    it('offers the languages by name and saves the choices', () => {
        const { facade } = setup();
        const component = fixture.componentInstance;
        const names = component.languages().map((language) => language.name);
        expect(names).toContain('German');
        expect([...names].sort((a, b) => a.localeCompare(b))).toEqual(names);
        component.setTargetLanguage('ru');
        component.setSourceLanguage('de');
        expect(facade.setOptions).toHaveBeenCalledWith('liveSubtitles', {
            targetLanguage: 'ru',
        });
        expect(facade.setOptions).toHaveBeenCalledWith('liveSubtitles', {
            sourceLanguage: 'de',
        });
    });

    it('puts the hold switch back when saving fails', async () => {
        const { facade } = setup(false);
        const source = { checked: false };
        await fixture.componentInstance.onToggleHold({
            checked: false,
            source,
        } as never);
        expect(facade.setOptions).toHaveBeenCalledWith('liveSubtitles', {
            holdLivePicture: false,
        });
        expect(source.checked).toBe(true);
    });

    it('saves the voice-over switch and puts it back when saving fails', async () => {
        const { facade } = setup(false);
        const source = { checked: true };
        await fixture.componentInstance.onToggleVoice({
            checked: true,
            source,
        } as never);
        expect(facade.setOptions).toHaveBeenCalledWith('liveSubtitles', {
            voiceOver: true,
        });
        expect(source.checked).toBe(false);
    });
});

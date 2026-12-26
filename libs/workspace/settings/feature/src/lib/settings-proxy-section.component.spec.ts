import { TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import type { ProxyConfigState } from '@iptvnator/shared/interfaces';
import { SettingsProxyFacade } from './settings-proxy.facade';
import { SettingsProxySectionComponent } from './settings-proxy-section.component';

describe('SettingsProxySectionComponent', () => {
    const original = window.electron;

    afterEach(() => {
        window.electron = original;
    });

    it('locks the form until the saved settings are loaded', async () => {
        let finish!: (state: ProxyConfigState) => void;
        const setProxyConfig = vi.fn();
        window.electron = {
            getProxyConfig: () =>
                new Promise<ProxyConfigState>((resolve) => {
                    finish = resolve;
                }),
            setProxyConfig,
        } as unknown as typeof original;
        TestBed.configureTestingModule({
            imports: [
                SettingsProxySectionComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
        });
        const load = vi.spyOn(TestBed.inject(SettingsProxyFacade), 'load');
        const fixture = TestBed.createComponent(SettingsProxySectionComponent);
        const query = <T extends Element>(id: string) =>
            fixture.nativeElement.querySelector(
                `[data-test-id="${id}"]`
            ) as T | null;
        fixture.detectChanges();

        const save = query<HTMLButtonElement>('proxy-save');
        expect(save?.disabled).toBe(true);
        expect(query<HTMLButtonElement>('proxy-test')?.disabled).toBe(true);
        expect(query('proxy-mode')?.getAttribute('aria-disabled')).toBe('true');
        save?.click();
        expect(setProxyConfig).not.toHaveBeenCalled();

        finish({
            config: { mode: 'manual', url: 'http://proxy.example:8080' },
            passwordSet: false,
        });
        // The native bridge promise is outside Angular's stability tracking.
        await load.mock.results[0].value;
        await fixture.whenStable();
        fixture.detectChanges();

        const url = query<HTMLInputElement>('proxy-url');
        expect(url?.value).toBe('http://proxy.example:8080');
        expect(url?.disabled).toBe(false);
        expect(save?.disabled).toBe(false);
    });
});

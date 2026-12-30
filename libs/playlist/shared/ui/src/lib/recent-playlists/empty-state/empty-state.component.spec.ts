import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { EmptyStateComponent } from './empty-state.component';

describe('EmptyStateComponent', () => {
    let fixture: ComponentFixture<EmptyStateComponent>;
    let host: HTMLElement;
    const originalBridge = Object.getOwnPropertyDescriptor(window, '__tvShell');
    afterEach(() => {
        if (originalBridge)
            Object.defineProperty(window, '__tvShell', originalBridge);
        else Reflect.deleteProperty(window, '__tvShell');
    });

    const labels = (selector: string) =>
        Array.from(host.querySelectorAll<HTMLElement>(selector)).map(
            (element) => element.textContent?.replace(/\s+/g, ' ').trim()
        );

    beforeEach(() => {
        TestBed.configureTestingModule({
            imports: [EmptyStateComponent, TranslateModule.forRoot()],
        });
        fixture = TestBed.createComponent(EmptyStateComponent);
        host = fixture.nativeElement;
    });

    it('puts handheld home onboarding at the top with a native library connection and secondary Add source', () => {
        fixture.destroy();
        const openSettingsSection = jest.fn();
        Object.defineProperty(window, '__tvShell', {
            configurable: true,
            value: {
                handheld: true,
                openDeviceSettings: jest.fn(),
                openExternal: jest.fn(),
                openSettingsSection,
            },
        });
        fixture = TestBed.createComponent(EmptyStateComponent);
        host = fixture.nativeElement;
        fixture.componentRef.setInput('type', 'welcome-dashboard');
        const add = jest.fn();
        fixture.componentInstance.addPlaylistClicked.subscribe(add);
        fixture.detectChanges();
        expect(
            host
                .querySelector('app-standby-view')
                ?.classList.contains('app-standby-view--start')
        ).toBe(true);
        expect(labels('.standby__button--accent')).toEqual([
            'link HOME.PLAYLISTS.CONNECT_LIBRARY',
        ]);
        expect(labels('[data-standby-action=secondary]')).toEqual([
            'add WORKSPACE.SOURCES.ADD_SOURCE',
        ]);
        expect(host.querySelector('app-welcome-paste')).toBeNull();
        host.querySelector<HTMLButtonElement>(
            '[data-standby-action=action]'
        )?.click();
        expect(openSettingsSection).toHaveBeenCalledWith('server');
        host.querySelector<HTMLButtonElement>(
            '[data-standby-action=secondary]'
        )?.click();
        expect(add).toHaveBeenCalled();
    });

    it('keeps the established desktop welcome and does not expose the native library action', () => {
        fixture.componentRef.setInput('type', 'welcome-dashboard');
        fixture.detectChanges();
        expect(host.querySelector('.app-standby-view--start')).toBeNull();
        expect(host.querySelector('[data-standby-action=action]')).toBeNull();
        expect(host.querySelector('app-welcome-paste')).not.toBeNull();
    });

    it('welcomes on the dashboard with the waving mascot and the actions', () => {
        fixture.componentRef.setInput('type', 'welcome-dashboard');
        fixture.detectChanges();

        // The dashboard's own (hidden) h1 names the page.
        expect(host.querySelector('h1')).toBeNull();
        expect(host.querySelector('h2')?.textContent?.trim()).toBe(
            'HOME.PLAYLISTS.WELCOME_TITLE'
        );
        expect(host.querySelector('.standby__plate')?.textContent?.trim()).toBe(
            'HOME.PLAYLISTS.WELCOME_PLATE'
        );
        expect(
            host.querySelector('.standby__mascot-image')?.getAttribute('src')
        ).toContain('welcome.webp');
        expect(labels('.welcome__add')).toEqual([
            'add WORKSPACE.SOURCES.ADD_SOURCE',
        ]);
        // One short button per source type, named by the line before them.
        expect(labels('.welcome__link')).toEqual([
            'playlist_play DIALOGS.SOURCE_KIND.M3U',
            'cloud DIALOGS.SOURCE_KIND.XTREAM',
            'cast DIALOGS.SOURCE_KIND.STALKER',
        ]);
        const types = host.querySelector('.welcome__actions');
        const label = host.querySelector('.welcome__types-label');
        expect(label?.textContent?.trim()).toBe('HOME.PLAYLISTS.PASTE_OR_TYPE');
        expect(types?.getAttribute('aria-labelledby')).toBe(label?.id);
        // The description says what the app does; no feature list repeats it.
        expect(host.querySelector('.feature-card')).toBeNull();
        expect(host.querySelector('[data-standby-wire]')).toBeNull();
    });

    it('names the Sources page and wires one card per source type', () => {
        fixture.componentRef.setInput('type', 'welcome-sources');
        fixture.detectChanges();

        expect(host.querySelector('h1')?.textContent?.trim()).toBe(
            'HOME.PLAYLISTS.SOURCES_WELCOME_TITLE'
        );
        expect(
            host.querySelector('.standby__mascot-image')?.getAttribute('src')
        ).toContain('sources.webp');
        expect(
            host.querySelectorAll('.source-card[data-standby-wire]')
        ).toHaveLength(3);
        // The paste field above the cards; it is not a wire card itself.
        expect(host.querySelectorAll('app-welcome-paste')).toHaveLength(1);
        expect(
            host.querySelector('app-welcome-paste [data-standby-wire]')
        ).toBeNull();
    });

    it('hands text pasted into the field on', () => {
        const pasted: string[] = [];
        fixture.componentRef.setInput('type', 'welcome-dashboard');
        fixture.componentInstance.pasteSubmitted.subscribe((text) =>
            pasted.push(text)
        );
        fixture.detectChanges();

        const input = host.querySelector<HTMLTextAreaElement>(
            '.welcome-paste__input'
        )!;
        input.value = 'https://lists.example.test/channels.m3u';
        input.dispatchEvent(new Event('input'));
        host.querySelector<HTMLButtonElement>('.welcome__add')!.click();

        expect(pasted).toEqual(['https://lists.example.test/channels.m3u']);
    });

    it('emits the source type of the pressed action', () => {
        const emitted: unknown[] = [];
        fixture.componentRef.setInput('type', 'welcome-sources');
        fixture.componentInstance.addPlaylistClicked.subscribe((type) =>
            emitted.push(type)
        );
        fixture.detectChanges();

        host.querySelectorAll<HTMLButtonElement>(
            '.source-card__cta'
        )[1].click();

        expect(emitted).toEqual(['xtream']);
    });
});

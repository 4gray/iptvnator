import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { EmptyStateComponent } from './empty-state.component';

describe('EmptyStateComponent', () => {
    let fixture: ComponentFixture<EmptyStateComponent>;
    let host: HTMLElement;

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
        expect(host.querySelectorAll('.welcome__link')).toHaveLength(3);
        // Offline downloads is desktop-only.
        expect(host.querySelectorAll('.feature-card')).toHaveLength(3);
        expect(host.querySelector('[data-standby-wire]')).toBeNull();
    });

    it('lists the desktop-only feature where the host has it', () => {
        fixture.componentRef.setInput('type', 'welcome-dashboard');
        fixture.componentRef.setInput('showElectronOnlyValueProps', true);
        fixture.detectChanges();

        expect(host.querySelectorAll('.feature-card')).toHaveLength(4);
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

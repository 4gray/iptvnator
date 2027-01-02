import { Component, inject } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { MINI_PLAYER_HOST } from '../mini-player/mini-player-action';
import { PlayerFillWindow } from './player-fill-window';
import { stubPopover } from './player-fill-window.spec-helpers';

@Component({
    selector: 'app-fill-window-host',
    template: '',
    providers: [PlayerFillWindow],
})
class FillWindowHostComponent {
    readonly fillWindow = inject(PlayerFillWindow);
}

describe('PlayerFillWindow', () => {
    let fixture: ComponentFixture<FillWindowHostComponent>;
    let host: HTMLElement;
    let popover: ReturnType<typeof stubPopover>;

    function setup(
        options: { mini?: boolean; electron?: boolean } = {}
    ): PlayerFillWindow {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { isElectron: options.electron ?? false },
                },
                ...(options.mini
                    ? [{ provide: MINI_PLAYER_HOST, useValue: true }]
                    : []),
            ],
        });
        fixture = TestBed.createComponent(FillWindowHostComponent);
        host = fixture.nativeElement;
        fixture.detectChanges();
        return fixture.componentInstance.fillWindow;
    }

    beforeEach(() => {
        popover = stubPopover();
    });

    afterEach(() => {
        fixture?.destroy();
        popover.restore();
    });

    it('lifts the player over the page and puts it back', () => {
        const fillWindow = setup();

        fillWindow.toggle();
        expect(fillWindow.active()).toBe(true);
        expect(popover.isOpen(host)).toBe(true);
        expect(host.classList).toContain('web-player-view--fill-window');
        expect(document.documentElement.classList).toContain(
            'player-fills-window'
        );

        fillWindow.toggle();
        expect(fillWindow.active()).toBe(false);
        expect(popover.isOpen(host)).toBe(false);
        expect(host.hasAttribute('popover')).toBe(false);
        expect(host.classList).not.toContain('web-player-view--fill-window');
        expect(document.documentElement.classList).not.toContain(
            'player-fills-window'
        );
    });

    it('reserves room for the title bar buttons in the desktop app only', () => {
        setup({ electron: true }).enter();
        expect(host.style.getPropertyValue('--player-top-inset')).toBe('32px');

        fixture.componentInstance.fillWindow.exit();
        expect(host.style.getPropertyValue('--player-top-inset')).toBe('');
    });

    it('reserves nothing in the browser', () => {
        setup().enter();
        expect(host.style.getPropertyValue('--player-top-inset')).toBe('');
    });

    it('is unavailable in the mini player', () => {
        const fillWindow = setup({ mini: true });
        fillWindow.enter();
        expect(fillWindow.available).toBe(false);
        expect(fillWindow.active()).toBe(false);
    });

    it('is unavailable without the popover API', () => {
        popover.restore();
        const fillWindow = setup();
        fillWindow.enter();
        expect(fillWindow.available).toBe(false);
        expect(fillWindow.active()).toBe(false);
    });

    it('leaves nothing behind when the player goes away', () => {
        setup().enter();
        fixture.destroy();
        expect(document.documentElement.classList).not.toContain(
            'player-fills-window'
        );
    });

    it('stays on the page when the browser refuses', () => {
        const fillWindow = setup();
        popover.refuse();
        fillWindow.enter();
        expect(fillWindow.active()).toBe(false);
        expect(host.hasAttribute('popover')).toBe(false);
    });
});

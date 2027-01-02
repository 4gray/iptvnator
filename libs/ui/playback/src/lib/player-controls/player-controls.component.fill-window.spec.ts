import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import {
    DEFAULT_PLAYER_CAPABILITIES,
    createEmptyControlsState,
} from './player-controls-defaults';
import { PlayerControlsComponent } from './player-controls.component';
import type { PlayerController } from './player-controls.model';
import { PlayerFillWindow } from './player-fill-window';

describe('PlayerControlsComponent fill window action', () => {
    let fixture: ComponentFixture<PlayerControlsComponent>;
    const active = signal(false);
    const fillWindow = {
        available: true,
        active,
        toggle: vi.fn(() => active.update((value) => !value)),
        exit: vi.fn(() => {
            const wasActive = active();
            active.set(false);
            return wasActive;
        }),
    };

    const button = () =>
        fixture.nativeElement.querySelector(
            '[data-test-id="player-fill-window"]'
        ) as HTMLButtonElement | null;
    const title = () =>
        fixture.nativeElement.querySelector(
            '[data-test-id="player-controls-media-title"]'
        );
    const press = (key: string) => {
        const event = new KeyboardEvent('keydown', {
            key,
            bubbles: true,
            cancelable: true,
        });
        document.body.dispatchEvent(event);
        fixture.detectChanges();
        return event;
    };

    function setup(provided: Partial<typeof fillWindow> | null): void {
        TestBed.configureTestingModule({
            imports: [PlayerControlsComponent, TranslateModule.forRoot()],
            providers: provided
                ? [{ provide: PlayerFillWindow, useValue: provided }]
                : [],
        });
        fixture = TestBed.createComponent(PlayerControlsComponent);
        fixture.componentRef.setInput('controller', {
            capabilities: signal({
                ...DEFAULT_PLAYER_CAPABILITIES,
                fullscreen: true,
            }),
            state: signal(createEmptyControlsState()),
            commands: {},
        } as unknown as PlayerController);
        fixture.componentRef.setInput('mediaTitle', {
            primary: 'Sample Movie',
        });
        fixture.detectChanges();
    }

    beforeEach(() => {
        active.set(false);
        vi.clearAllMocks();
    });
    afterEach(() => fixture.destroy());

    it('offers the button only where the host can fill the window', () => {
        setup(null);
        expect(button()).toBeNull();
        fixture.destroy();
        TestBed.resetTestingModule();

        setup({ ...fillWindow, available: false });
        expect(button()).toBeNull();
        expect(press('t').defaultPrevented).toBe(false);
    });

    it('toggles from the button and names the next action', () => {
        setup(fillWindow);
        expect(button()?.getAttribute('aria-label')).toBe(
            'EMBEDDED_MPV.PLAYER.FILL_WINDOW'
        );

        button()?.click();
        fixture.detectChanges();

        expect(active()).toBe(true);
        expect(button()?.getAttribute('aria-label')).toBe(
            'EMBEDDED_MPV.PLAYER.EXIT_FILL_WINDOW'
        );
    });

    it('shows the media title, since the page header is covered', () => {
        setup(fillWindow);
        expect(title()).toBeNull();
        active.set(true);
        fixture.detectChanges();
        expect(title()?.textContent).toContain('Sample Movie');
    });

    it('toggles with T and leaves with Escape', () => {
        setup(fillWindow);
        expect(press('t').defaultPrevented).toBe(true);
        expect(active()).toBe(true);
        expect(press('Escape').defaultPrevented).toBe(true);
        expect(active()).toBe(false);
        expect(press('Escape').defaultPrevented).toBe(false);
    });

    it('leaves with Escape even when a tooltip would take the key', () => {
        setup(fillWindow);
        document.body.appendChild(fixture.nativeElement);
        // CDK overlays handle keys on the body and stop them there.
        const tooltip = (event: Event) => event.stopPropagation();
        document.body.addEventListener('keydown', tooltip);
        active.set(true);

        press('Escape');

        document.body.removeEventListener('keydown', tooltip);
        expect(active()).toBe(false);
    });

    it('leaves the window before entering fullscreen', async () => {
        setup(fillWindow);
        const order: string[] = [];
        const target = document.createElement('div');
        target.requestFullscreen = vi.fn(async () => {
            order.push(active() ? 'filled' : 'fullscreen');
        });
        const original = document.exitFullscreen;
        document.exitFullscreen = vi.fn(async () => undefined);
        fixture.componentRef.setInput('fullscreenTarget', target);
        active.set(true);
        fixture.detectChanges();

        await fixture.componentInstance.toggleFullscreen();

        document.exitFullscreen = original;
        expect(order).toEqual(['fullscreen']);
    });
});

import { FocusMonitor } from '@angular/cdk/a11y';
import { OverlayContainer } from '@angular/cdk/overlay';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import {
    ANDROID_PLAYBACK_ACTIONS,
    type AndroidPlaybackActions,
} from '../player-controls/android-playback-actions';
import { AndroidPlayerMenuComponent } from './android-player-menu.component';

describe('Android player menu pointer dismissal', () => {
    let fixture: ComponentFixture<AndroidPlayerMenuComponent>;
    let actions: AndroidPlaybackActions;

    beforeEach(async () => {
        actions = {
            visible: signal(true),
            pending: signal(false),
            builtInStatus: signal('ready'),
            externalStatus: signal('ready'),
            controlsVisible: signal(true),
            menuOpen: signal(false),
            engaged: signal(false),
            revealPulse: signal(0),
            openBuiltIn: vi.fn(),
            openSettings: vi.fn(),
            openExternal: vi.fn(),
        };
        await TestBed.configureTestingModule({
            imports: [AndroidPlayerMenuComponent, TranslateModule.forRoot()],
            providers: [
                { provide: ANDROID_PLAYBACK_ACTIONS, useValue: actions },
            ],
        }).compileComponents();
        fixture = TestBed.createComponent(AndroidPlayerMenuComponent);
        fixture.detectChanges();
    });

    afterEach(() => fixture.destroy());

    it.each(['mouse', 'touch'] as const)(
        'releases pointer focus after %s backdrop dismissal',
        async (origin) => {
            const trigger = fixture.nativeElement.querySelector(
                '[data-tv-player-menu]'
            ) as HTMLButtonElement;
            trigger.dispatchEvent(
                origin === 'touch'
                    ? new Event('touchstart', { bubbles: true })
                    : new MouseEvent('mousedown', {
                          bubbles: true,
                          button: 0,
                          buttons: 1,
                          detail: 1,
                      })
            );
            TestBed.inject(FocusMonitor).focusVia(trigger, origin);
            trigger.click();
            fixture.detectChanges();
            expect(actions.menuOpen()).toBe(true);
            const backdrop = TestBed.inject(OverlayContainer)
                .getContainerElement()
                .querySelector<HTMLElement>('.cdk-overlay-backdrop');
            expect(backdrop).not.toBeNull();
            backdrop?.click();
            fixture.detectChanges();
            await fixture.whenStable();
            expect(actions.menuOpen()).toBe(false);
            expect(actions.engaged()).toBe(false);
            expect(document.activeElement).not.toBe(trigger);
        }
    );
});

describe('Android player menu on a no-hover remote', () => {
    let fixture: ComponentFixture<AndroidPlayerMenuComponent>;
    let actions: AndroidPlaybackActions;

    beforeEach(async () => {
        vi.stubGlobal('matchMedia', (query: string) => ({
            matches: query.includes('hover: none'),
            media: query,
            onchange: null,
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
            addListener: vi.fn(),
            removeListener: vi.fn(),
            dispatchEvent: vi.fn(),
        }));
        actions = {
            visible: signal(true),
            pending: signal(false),
            builtInStatus: signal('ready'),
            externalStatus: signal('ready'),
            controlsVisible: signal(true),
            menuOpen: signal(false),
            engaged: signal(false),
            revealPulse: signal(0),
            openBuiltIn: vi.fn(),
            openSettings: vi.fn(),
            openExternal: vi.fn(),
        };
        await TestBed.configureTestingModule({
            imports: [AndroidPlayerMenuComponent, TranslateModule.forRoot()],
            providers: [
                { provide: ANDROID_PLAYBACK_ACTIONS, useValue: actions },
            ],
        }).compileComponents();
        fixture = TestBed.createComponent(AndroidPlayerMenuComponent);
        fixture.detectChanges();
    });

    afterEach(() => {
        fixture.destroy();
        vi.unstubAllGlobals();
    });

    it('keyboard focus reveals and re-arms instead of pinning the controls', async () => {
        const before = actions.revealPulse();
        const trigger = fixture.nativeElement.querySelector(
            '[data-tv-player-menu]'
        ) as HTMLButtonElement;
        TestBed.inject(FocusMonitor).focusVia(trigger, 'keyboard');
        fixture.detectChanges();
        await fixture.whenStable();
        expect(actions.engaged()).toBe(false);
        expect(actions.revealPulse()).toBe(before + 1);
    });

    it('a remote key press reveals, re-arms and clears a stale engaged latch', () => {
        actions.engaged.set(true);
        const before = actions.revealPulse();
        const event = pressEnter();
        expect(event.defaultPrevented).toBe(false);
        expect(actions.engaged()).toBe(false);
        expect(actions.revealPulse()).toBe(before + 1);
    });

    it('a key on hidden controls only reveals and never opens the menu', () => {
        actions.controlsVisible.set(false);
        const before = actions.revealPulse();
        const event = pressEnter();
        expect(event.defaultPrevented).toBe(true);
        expect(actions.revealPulse()).toBe(before + 1);
    });

    function pressEnter(): KeyboardEvent {
        const event = new KeyboardEvent('keydown', {
            key: 'Enter',
            bubbles: true,
            cancelable: true,
        });
        (
            fixture.nativeElement.querySelector(
                '[data-tv-player-menu]'
            ) as HTMLButtonElement
        ).dispatchEvent(event);
        return event;
    }
});

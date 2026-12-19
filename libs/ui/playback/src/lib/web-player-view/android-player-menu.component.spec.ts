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
            openBuiltIn: jest.fn(),
            openSettings: jest.fn(),
            openExternal: jest.fn(),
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

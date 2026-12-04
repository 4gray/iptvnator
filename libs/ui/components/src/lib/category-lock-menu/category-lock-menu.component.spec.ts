import { Component, viewChild } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import {
    CategoryLockMenuComponent,
    CategoryMenuState,
} from './category-lock-menu.component';

@Component({
    imports: [CategoryLockMenuComponent],
    template: `<app-category-lock-menu
        (toggleRequested)="requested.push($event)"
        (hideRequested)="hides = hides + 1"
    />`,
})
class HostComponent {
    readonly menu = viewChild.required(CategoryLockMenuComponent);
    readonly requested: boolean[] = [];
    hides = 0;
}

const HIDE = '[data-test-id="category-menu-hide"]';
const LOCK = '[data-test-id="category-lock-menu-toggle"]';

describe('CategoryLockMenuComponent', () => {
    let fixture: ComponentFixture<HostComponent>;
    let host: HostComponent;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [
                HostComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
        }).compileComponents();
        fixture = TestBed.createComponent(HostComponent);
        fixture.detectChanges();
        host = fixture.componentInstance;
    });

    function contextMenu(): MouseEvent {
        return new MouseEvent('contextmenu', {
            clientX: 40,
            clientY: 60,
            cancelable: true,
        });
    }

    async function open(
        event: MouseEvent,
        state: CategoryMenuState
    ): Promise<boolean> {
        const opened = host.menu().open(event, state);
        await Promise.resolve();
        fixture.detectChanges();
        return opened;
    }

    function items(): HTMLButtonElement[] {
        return Array.from(
            document.querySelectorAll<HTMLButtonElement>('[mat-menu-item]')
        );
    }

    it('opens at the pointer and requests the opposite lock state', async () => {
        const event = contextMenu();

        expect(await open(event, { locked: true, canHide: false })).toBe(true);

        expect(event.defaultPrevented).toBe(true);
        expect(host.menu().position()).toEqual({ x: '40px', y: '60px' });
        expect(document.querySelector(HIDE)).toBeNull();
        const item = document.querySelector<HTMLButtonElement>(LOCK);
        expect(item?.textContent).toContain('PARENTAL_LOCK.UNLOCK_CATEGORY');
        item?.click();
        expect(host.requested).toEqual([false]);
    });

    it('offers only Hide while the parental lock is off', async () => {
        const event = contextMenu();

        expect(await open(event, { locked: null, canHide: true })).toBe(true);

        expect(event.defaultPrevented).toBe(true);
        expect(document.querySelector(LOCK)).toBeNull();
        const hide = document.querySelector<HTMLButtonElement>(HIDE);
        expect(hide?.textContent).toContain('CATEGORY_ACTIONS.HIDE_CATEGORY');
        hide?.click();
        expect(host.hides).toBe(1);
        expect(host.requested).toEqual([]);
    });

    it('lists Hide before Lock when both apply', async () => {
        await open(contextMenu(), { locked: false, canHide: true });

        const rendered = items();
        expect(rendered.map((item) => item.dataset['testId'])).toEqual([
            'category-menu-hide',
            'category-lock-menu-toggle',
        ]);
        expect(rendered[1].textContent).toContain(
            'PARENTAL_LOCK.LOCK_CATEGORY'
        );
    });

    it('stays closed and leaves the event alone when nothing applies', async () => {
        const event = contextMenu();

        expect(await open(event, { locked: null, canHide: false })).toBe(false);

        expect(event.defaultPrevented).toBe(false);
        expect(items()).toEqual([]);
    });
});

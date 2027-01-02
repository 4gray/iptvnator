import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import {
    injectViewportBelow,
    SearchFilterMenuChange,
    SearchFilterMenuItem,
    SearchFilterMenusComponent,
} from './search-filter-menus.component';

const TYPES: SearchFilterMenuItem[] = [
    { key: 'live', labelKey: 'LIVE', checked: true },
    { key: 'movie', labelKey: 'MOVIES', checked: true },
    { key: 'series', labelKey: 'SERIES', checked: true },
];
const OPTIONS: SearchFilterMenuItem[] = [
    { key: 'visible', labelKey: 'VISIBLE', checked: false },
    { key: 'group', labelKey: 'GROUP', checked: true },
];

describe('SearchFilterMenusComponent', () => {
    let fixture: ComponentFixture<SearchFilterMenusComponent>;

    const button = (id: string): HTMLButtonElement =>
        fixture.nativeElement.querySelector(`[data-test-id="${id}"]`);
    const label = () =>
        button('search-filter-types').textContent?.replace(/\s+/g, ' ').trim();
    const items = (): HTMLButtonElement[] =>
        Array.from(document.querySelectorAll('[role="menuitemcheckbox"]'));
    const setTypes = (checked: boolean[]): void => {
        fixture.componentRef.setInput(
            'types',
            TYPES.map((type, index) => ({ ...type, checked: checked[index] }))
        );
        fixture.detectChanges();
    };

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [SearchFilterMenusComponent, TranslateModule.forRoot()],
        }).compileComponents();
        fixture = TestBed.createComponent(SearchFilterMenusComponent);
        fixture.componentRef.setInput('types', TYPES);
        fixture.componentRef.setInput('options', OPTIONS);
        fixture.detectChanges();
    });

    it('names the chosen types on the button', () => {
        expect(label()).toContain('PORTALS.SEARCH_VIEW.ALL_TYPES');

        setTypes([false, true, true]);
        expect(label()).toContain('MOVIES, SERIES');

        setTypes([false, true, false]);
        expect(label()).toContain('MOVIES');
        expect(label()).not.toContain(',');
    });

    it('toggles a type and keeps the last checked one', () => {
        const changes: SearchFilterMenuChange[] = [];
        fixture.componentInstance.typeChange.subscribe((change) =>
            changes.push(change)
        );
        setTypes([false, true, false]);
        button('search-filter-types').click();
        fixture.detectChanges();

        const [live, movie] = items();
        expect(movie.getAttribute('aria-checked')).toBe('true');
        expect(movie.disabled).toBe(true);
        expect(live.disabled).toBe(false);
        live.click();

        expect(changes).toEqual([{ key: 'live', value: true }]);
    });

    it('toggles an option from the second menu', () => {
        const changes: SearchFilterMenuChange[] = [];
        fixture.componentInstance.optionChange.subscribe((change) =>
            changes.push(change)
        );
        button('search-filter-options').click();
        fixture.detectChanges();

        const group = items().find((item) =>
            item.textContent?.includes('GROUP')
        );
        expect(group?.getAttribute('aria-checked')).toBe('true');
        group?.click();

        expect(changes).toEqual([{ key: 'group', value: false }]);
    });
});

describe('injectViewportBelow', () => {
    const original = window.matchMedia;
    afterEach(() => (window.matchMedia = original));

    it('is false where there is no matchMedia', () => {
        window.matchMedia = undefined as unknown as typeof window.matchMedia;
        const phone = TestBed.runInInjectionContext(() =>
            injectViewportBelow('phone')
        );
        expect(phone()).toBe(false);
    });

    it('follows the phone width and stops listening when destroyed', () => {
        const listeners = new Set<() => void>();
        const query = {
            matches: true,
            addEventListener: (_: string, fn: () => void) => listeners.add(fn),
            removeEventListener: (_: string, fn: () => void) =>
                listeners.delete(fn),
        };
        window.matchMedia = (() =>
            query) as unknown as typeof window.matchMedia;
        const phone = TestBed.runInInjectionContext(() =>
            injectViewportBelow('phone')
        );
        expect(phone()).toBe(true);

        query.matches = false;
        listeners.forEach((listener) => listener());
        expect(phone()).toBe(false);

        TestBed.resetTestingModule();
        expect(listeners.size).toBe(0);
    });
});

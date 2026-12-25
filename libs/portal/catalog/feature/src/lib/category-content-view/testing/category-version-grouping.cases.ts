import { signal } from '@angular/core';
import { ComponentFixture } from '@angular/core/testing';
import { CategoryContentViewComponent } from '../category-content-view.component';

/** The switch as a facade offers it; unsupported until a case says so. */
export function createVersionGrouping() {
    const enabled = signal(false);
    return {
        supported: signal(false),
        enabled,
        setEnabled: (value: boolean) => enabled.set(value),
    };
}

export function registerVersionGroupingCases({
    getFixture,
    catalog,
}: {
    getFixture(): ComponentFixture<CategoryContentViewComponent>;
    catalog: { versionGrouping: ReturnType<typeof createVersionGrouping> };
}) {
    it('switches one card per film from the menu', () => {
        const { enabled, supported } = catalog.versionGrouping;
        supported.set(true);
        const key = getFixture().componentInstance.gridResetKey();
        getFixture().detectChanges();
        getFixture().nativeElement.querySelector('.refine-action').click();
        getFixture().detectChanges();
        const checkbox = document.querySelector<HTMLButtonElement>(
            '[data-test-id="refine-group-versions"]'
        );
        expect(checkbox?.getAttribute('aria-checked')).toBe('false');
        checkbox?.click();
        expect(enabled()).toBe(true);
        expect(getFixture().componentInstance.gridResetKey()).not.toBe(key);
        // A view setting, not a filter: nothing to count or to clear.
        expect(getFixture().componentInstance.activeRefinementCount()).toBe(0);
    });
}

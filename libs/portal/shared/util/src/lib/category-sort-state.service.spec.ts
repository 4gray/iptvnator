/**
 * @jest-environment jsdom
 */
import { TestBed } from '@angular/core/testing';
import {
    PortalCategorySortStateService,
    WORKSPACE_CATEGORY_SORT_STORAGE_KEY,
} from './category-sort-state.service';

describe('PortalCategorySortStateService', () => {
    beforeEach(() => {
        localStorage.clear();
        TestBed.resetTestingModule();
    });

    it('restores the stored mode and persists a new one', () => {
        localStorage.setItem(WORKSPACE_CATEGORY_SORT_STORAGE_KEY, 'name-desc');
        const service = TestBed.inject(PortalCategorySortStateService);
        expect(service.mode()).toBe('name-desc');

        service.setMode('name-asc');

        expect(service.mode()).toBe('name-asc');
        expect(localStorage.getItem(WORKSPACE_CATEGORY_SORT_STORAGE_KEY)).toBe(
            'name-asc'
        );
    });

    it('starts in source order without a stored mode', () => {
        expect(TestBed.inject(PortalCategorySortStateService).mode()).toBe(
            'server'
        );
    });
});

import { computed, Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { setActivePersonalScope } from '../profiles/active-scope';
import {
    invalidateSourceVerification,
    onSourceVerificationInvalidated,
} from '../source-sync/source-connection';
import {
    CategorySelectionService,
    categoryHeadOwnerStamp,
} from './category-selection.service';

jest.mock('../source-sync/source-connection', () => {
    const actual = jest.requireActual('../source-sync/source-connection');
    return {
        ...actual,
        onSourceVerificationInvalidated: jest.fn(
            actual.onSourceVerificationInvalidated
        ),
    };
});

it('imports without registering, lazily observes one owner per injector, and removes the listener on destroy', () => {
    const subscribe = jest.mocked(onSourceVerificationInvalidated);
    expect(CategorySelectionService).toBeDefined();
    expect(subscribe).not.toHaveBeenCalled();

    const actual = jest.requireActual('../source-sync/source-connection');
    const observed = jest.fn();
    const dispose = jest.fn();
    subscribe.mockImplementation((listener) => {
        const stop = actual.onSourceVerificationInvalidated((epoch: number) => {
            observed(epoch);
            listener(epoch);
        });
        return () => {
            dispose();
            stop();
        };
    });

    TestBed.configureTestingModule({});
    const injector = TestBed.inject(Injector);
    const first = computed(() => categoryHeadOwnerStamp(injector));
    const second = computed(() => categoryHeadOwnerStamp(injector));
    expect(subscribe).not.toHaveBeenCalled();
    try {
        const current = first();
        expect(second()).toBe(current);
        expect(subscribe).toHaveBeenCalledTimes(1);
        invalidateSourceVerification();
        expect(observed).toHaveBeenCalledTimes(1);
        expect(first()).not.toBe(current);
        expect(second()).toBe(first());
        const verified = first();
        setActivePersonalScope('profile:11111111-2222-3333-4444-555555555555');
        expect(first()).not.toBe(verified);
        setActivePersonalScope('shared');
        expect(first()).not.toBe(verified);
        expect(subscribe).toHaveBeenCalledTimes(1);
    } finally {
        setActivePersonalScope('shared');
        TestBed.resetTestingModule();
    }
    expect(dispose).toHaveBeenCalledTimes(1);
    invalidateSourceVerification();
    expect(observed).toHaveBeenCalledTimes(1);

    TestBed.configureTestingModule({});
    expect(categoryHeadOwnerStamp(TestBed.inject(Injector))).toBeDefined();
    expect(subscribe).toHaveBeenCalledTimes(2);
    TestBed.resetTestingModule();
    expect(dispose).toHaveBeenCalledTimes(2);
});

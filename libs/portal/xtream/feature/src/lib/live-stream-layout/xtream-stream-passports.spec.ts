import { TestBed } from '@angular/core/testing';
import type {
    StreamPassport,
    StreamPassportUpdate,
} from '@iptvnator/shared/interfaces';
import {
    livePassportKey,
    XtreamStreamPassports,
} from './xtream-stream-passports';

describe('XtreamStreamPassports', () => {
    const key = livePassportKey('harbor', 7);
    let saved: StreamPassportUpdate[];
    let stored: StreamPassport[];
    let passports: XtreamStreamPassports;
    const settle = () => new Promise((resolve) => setTimeout(resolve));

    beforeEach(() => {
        saved = [];
        stored = [];
        window.electron = {
            dbSaveStreamPassport: async (update: StreamPassportUpdate) => {
                saved.push(update);
                return { success: true };
            },
            dbGetStreamPassports: async () => stored,
        } as unknown as typeof window.electron;
        TestBed.configureTestingModule({ providers: [XtreamStreamPassports] });
        passports = TestBed.inject(XtreamStreamPassports);
        jest.spyOn(Date, 'now').mockReturnValue(1000);
    });

    afterEach(() => jest.restoreAllMocks());

    it('records a start with its wait, then a drop, then the return', () => {
        passports.begin(key);
        (Date.now as jest.Mock).mockReturnValue(2800);
        passports.started();
        passports.started();
        passports.dropped();
        passports.failed();
        passports.failed();
        passports.started();

        expect(saved).toEqual([
            { ...key, start: { at: 2800, ok: true, startMs: 1800 } },
            { ...key, dropped: true },
            { ...key, dropped: true },
            { ...key, start: { at: 2800, ok: true, startMs: null } },
        ]);
    });

    it('records a start that never showed a picture', () => {
        passports.begin(key);
        passports.dropped();
        passports.facts({ height: 720 } as never);
        passports.failed();
        expect(saved).toEqual([
            { ...key, start: { at: 1000, ok: false, startMs: null } },
        ]);
    });

    it('keeps facts only of a stream that plays and shows what is stored', async () => {
        const facts = { height: 1080 } as never;
        stored = [{ ...key, facts, starts: [] }];
        passports.begin(key);
        passports.started();
        passports.facts(facts);
        await settle();

        expect(saved.at(-1)).toEqual({ ...key, facts });
        expect(passports.of(key)?.facts).toBe(facts);
        expect(passports.of(livePassportKey('north', 7))).toBeUndefined();
    });

    it('records nothing without a stream or without the desktop bridge', async () => {
        passports.started();
        passports.failed();
        passports.begin(null);
        passports.started();
        expect(saved).toEqual([]);

        window.electron = {} as typeof window.electron;
        passports.begin(key);
        passports.started();
        await passports.load([key]);
        expect(saved).toEqual([]);
        expect(passports.of(key)).toBeUndefined();
    });
});

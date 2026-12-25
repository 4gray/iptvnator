import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RecentlyAddedLiveEpg } from '../recently-added/recently-added-live-epg';
import { XtreamLiveRootOverview } from './xtream-live-root-overview.service';

describe('XtreamLiveRootOverview', () => {
    const program = { title: 'Morning Desk' };
    const liveEpg = {
        enabled: signal(true),
        program: jest.fn((item: { xtream_id?: number }) =>
            item.xtream_id === 1 ? program : null
        ),
        view: jest.fn((item: { xtream_id?: number }) => ({
            progress: item.xtream_id === 1 ? 40 : null,
            pending: item.xtream_id === 2,
        })),
        setVisible: jest.fn(),
    };

    function create(): XtreamLiveRootOverview {
        TestBed.configureTestingModule({
            providers: [
                XtreamLiveRootOverview,
                { provide: RecentlyAddedLiveEpg, useValue: liveEpg },
            ],
        });
        return TestBed.inject(XtreamLiveRootOverview);
    }

    beforeEach(() => {
        localStorage.clear();
        jest.clearAllMocks();
    });

    it('starts as a grid and remembers the list choice', () => {
        const overview = create();
        expect(overview.viewMode()).toBe('grid');

        overview.setViewMode('list');
        overview.setViewMode('columns');

        expect(overview.viewMode()).toBe('list');
        TestBed.resetTestingModule();
        expect(create().viewMode()).toBe('list');
    });

    it('adds the programme on air, its progress and the waiting mark', () => {
        const [answered, waiting] = create().withPrograms([
            { xtream_id: 1, title: 'Aurora News' },
            { xtream_id: 2, title: 'Civic One' },
        ]);

        expect(answered).toMatchObject({
            title: 'Aurora News',
            epgProgram: program,
            epgProgress: 40,
            epgPending: false,
        });
        expect(waiting).toMatchObject({
            epgProgram: undefined,
            epgProgress: 0,
            epgPending: true,
        });
    });

    it('asks the guide only for the channels whose cards are on screen', () => {
        const items = [{ xtream_id: 1 }, { id: 20, xtream_id: 2 }];
        const overview = create();
        expect(overview.keyOf(items[1])).toBe('20');

        overview.setVisible(items, ['20', '1', '9']);

        expect(liveEpg.setVisible).toHaveBeenCalledWith([items[1], items[0]]);
    });

    it('stops refreshing once the overview is gone, and asks nothing if it never showed', () => {
        const overview = create();
        overview.clearVisible();
        expect(liveEpg.setVisible).not.toHaveBeenCalled();

        overview.setVisible([{ xtream_id: 1 }], ['1']);
        overview.clearVisible();

        expect(liveEpg.setVisible).toHaveBeenLastCalledWith([]);
    });
});

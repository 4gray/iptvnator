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

    it('asks the guide only for the channels on screen', () => {
        const items = [{ xtream_id: 1 }, { xtream_id: 2 }, { xtream_id: 3 }];

        create().setVisible(items, [2, 0, 9]);

        expect(liveEpg.setVisible).toHaveBeenCalledWith([items[2], items[0]]);
    });
});

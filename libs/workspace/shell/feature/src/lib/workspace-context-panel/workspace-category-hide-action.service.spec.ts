import { TestBed } from '@angular/core/testing';
import { NotificationService } from '@iptvnator/services/notifications';
import { CategoryActionTarget } from './category-quick-hide-handler';
import { StalkerCategoryQuickHide } from './stalker-category-quick-hide';
import { WorkspaceCategoryHideActionService } from './workspace-category-hide-action.service';
import { XtreamCategoryQuickHide } from './xtream-category-quick-hide';

describe('WorkspaceCategoryHideActionService', () => {
    const notifications = { info: jest.fn() };
    const xtreamHandler = {
        hide: jest.fn<Promise<boolean>, [CategoryActionTarget]>(
            async () => true
        ),
        restore: jest.fn<Promise<boolean>, [CategoryActionTarget]>(
            async () => true
        ),
    };
    const news: CategoryActionTarget = {
        provider: 'xtreams',
        playlistId: 'p',
        section: 'live',
        item: { category_id: 7, category_name: 'Example News' },
    };
    /**
     * A handler that offers neither method. Spelled out here rather than
     * taken from a real provider's class, so that wiring a provider up does
     * not turn the stub cases into wired ones.
     */
    const stubHandler = {};
    let service: WorkspaceCategoryHideActionService;

    /** Xtream wired with the fake handler; Stalker the stub by default. */
    function setUp(
        xtream: object = xtreamHandler,
        stalker: object = stubHandler
    ): void {
        TestBed.configureTestingModule({
            providers: [
                { provide: NotificationService, useValue: notifications },
                { provide: XtreamCategoryQuickHide, useValue: xtream },
                { provide: StalkerCategoryQuickHide, useValue: stalker },
            ],
        });
        service = TestBed.inject(WorkspaceCategoryHideActionService);
    }

    beforeEach(() => {
        jest.clearAllMocks();
        xtreamHandler.hide.mockResolvedValue(true);
    });

    it('builds no target for the Stalker "All" genre', () => {
        setUp();
        expect(
            service.target('stalker', 'p', 'itv', { category_id: '*' })
        ).toBeNull();
        expect(service.target('xtreams', 'p', 'live', news.item)).toEqual(news);
    });

    it('cannot hide the Stalker "All" genre', () => {
        setUp(xtreamHandler, xtreamHandler);
        const genre = (id: string): CategoryActionTarget => ({
            provider: 'stalker',
            playlistId: 'p',
            section: 'itv',
            item: { id },
        });
        expect(service.canHide(genre('*'))).toBe(false);
        expect(service.canHide(genre('9'))).toBe(true);
    });

    it('cannot hide while the provider handler is a stub', async () => {
        setUp(stubHandler);
        expect(service.canHide(news)).toBe(false);
        expect(
            service.canHide({ ...news, provider: 'stalker', section: 'itv' })
        ).toBe(false);
        await expect(service.hide(news)).resolves.toBe(false);
        expect(notifications.info).not.toHaveBeenCalled();
    });

    it('hides through the provider, then offers Undo that restores', async () => {
        setUp();
        expect(service.canHide(news)).toBe(true);

        await expect(service.hide(news)).resolves.toBe(true);

        expect(xtreamHandler.hide).toHaveBeenCalledWith(news);
        expect(notifications.info).toHaveBeenCalledWith(
            'CATEGORY_ACTIONS.CATEGORY_HIDDEN',
            { name: 'Example News' },
            {
                action: {
                    labelKey: 'CATEGORY_ACTIONS.UNDO',
                    run: expect.any(Function),
                },
            }
        );
        expect(xtreamHandler.restore).not.toHaveBeenCalled();
        notifications.info.mock.calls[0][2].action.run();
        expect(xtreamHandler.restore).toHaveBeenCalledWith(news);
    });

    it('shows no toast when the provider refuses the hide', async () => {
        setUp();
        xtreamHandler.hide.mockResolvedValue(false);
        await expect(service.hide(news)).resolves.toBe(false);
        expect(notifications.info).not.toHaveBeenCalled();
    });
});

import {
    credentials,
    setupElectronXtreamDataSource,
} from './electron-xtream-data-source.test-helpers';
import { XtreamAccountNotActiveError } from './xtream-data-source.interface';

/** A start made ahead of the account check may only read the saved catalog. */
describe('reads gated by beforeRemote', () => {
    const refuse = jest.fn(async () => {
        throw new XtreamAccountNotActiveError();
    });
    const options = { sessionId: 'bootstrap', beforeRemote: refuse };

    beforeEach(() => refuse.mockClear());

    it('serves a completed catalog without asking the gate', async () => {
        const { dataSource, dbService, apiService } =
            setupElectronXtreamDataSource();
        dbService.getXtreamImportStatus.mockResolvedValue('completed');
        dbService.getXtreamCategories.mockResolvedValue([{ id: 1 }]);
        dbService.getXtreamContent.mockResolvedValue([{ id: 2 }]);

        await dataSource.getCategories('p', credentials, 'vod', options);
        await dataSource.getContent(
            'p',
            credentials,
            'movie',
            undefined,
            undefined,
            options
        );

        expect(refuse).not.toHaveBeenCalled();
        expect(apiService.getCategories).not.toHaveBeenCalled();
        expect(apiService.getStreams).not.toHaveBeenCalled();
    });

    it('keeps an unfinished catalog and the provider untouched when refused', async () => {
        const { dataSource, dbService, apiService } =
            setupElectronXtreamDataSource();
        dbService.getXtreamImportStatus.mockResolvedValue('failed');

        await expect(
            dataSource.getCategories('p', credentials, 'vod', options)
        ).rejects.toBeInstanceOf(XtreamAccountNotActiveError);
        await expect(
            dataSource.getContent(
                'p',
                credentials,
                'movie',
                undefined,
                undefined,
                options
            )
        ).rejects.toBeInstanceOf(XtreamAccountNotActiveError);

        expect(dbService.clearXtreamImportCache).not.toHaveBeenCalled();
        expect(apiService.getCategories).not.toHaveBeenCalled();
        expect(apiService.getStreams).not.toHaveBeenCalled();
    });

    it('does not ask the provider for a cold type when refused', async () => {
        const { dataSource, apiService } = setupElectronXtreamDataSource();

        await expect(
            dataSource.getCategories('p', credentials, 'live', options)
        ).rejects.toBeInstanceOf(XtreamAccountNotActiveError);
        expect(apiService.getCategories).not.toHaveBeenCalled();
    });
});

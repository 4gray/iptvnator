import { sourceConnection } from '../source-sync/source-connection';
import { loadCategorySelectionRuntime } from './category-selection-loader';

jest.mock('../source-sync/source-connection', () => ({
    ...jest.requireActual('../source-sync/source-connection'),
    sourceConnection: jest.fn(),
}));

describe('lazy category selection runtime', () => {
    const connection = {
        instanceId: 'synthetic',
        apiUrl: 'https://example.test/api',
    };

    it('does not load the source runtime for a standalone client', async () => {
        jest.mocked(sourceConnection).mockReturnValue(null);
        await expect(loadCategorySelectionRuntime()).resolves.toBeUndefined();
    });

    it('loads the runtime for a stable connected source', async () => {
        jest.mocked(sourceConnection).mockReturnValue(connection);
        const runtime = await loadCategorySelectionRuntime();
        expect(runtime?.linkedCategorySelection).toEqual(expect.any(Function));
        expect(runtime?.compileCategorySelection).toEqual(expect.any(Function));
        expect(runtime?.requestSourceServer).toEqual(expect.any(Function));
        expect(runtime?.getSelectedContent).toEqual(expect.any(Function));
    });

    it('does not fall back to standalone if the source changes while loading', async () => {
        jest.mocked(sourceConnection).mockReturnValue(connection);
        const pending = loadCategorySelectionRuntime();
        jest.mocked(sourceConnection).mockReturnValue(null);
        await expect(pending).rejects.toThrow(
            'Category selection owner changed'
        );
    });
});

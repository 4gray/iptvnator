import { TestBed } from '@angular/core/testing';
import { WorkspaceContextPanelLoader } from './workspace-context-panel-loader.service';
import { WorkspaceContextPanelComponent } from '../../../workspace-context-panel/workspace-context-panel.component';

describe('WorkspaceContextPanelLoader', () => {
    it('loads the route context panel once and exposes it', async () => {
        const loader = TestBed.inject(WorkspaceContextPanelLoader);
        expect(loader.component()).toBeNull();

        const first = loader.load();
        expect(loader.load()).toBe(first);
        await first;

        expect(loader.component()).toBe(WorkspaceContextPanelComponent);
    });
});

describe('WorkspaceContextPanelLoader after a failed load', () => {
    afterEach(() =>
        jest.dontMock(
            '../../../workspace-context-panel/workspace-context-panel.component'
        )
    );

    it('resolves without a panel and tries again on the next call', async () => {
        jest.resetModules();
        jest.doMock(
            '../../../workspace-context-panel/workspace-context-panel.component',
            () => {
                throw new Error('chunk failed');
            }
        );
        const { WorkspaceContextPanelLoader: Loader } =
            await import('./workspace-context-panel-loader.service');
        const loader = new Loader();

        const first = loader.load();
        await expect(first).resolves.toBeUndefined();
        expect(loader.component()).toBeNull();
        expect(loader.load()).not.toBe(first);
    });
});

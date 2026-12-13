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

import { registerWorkspaceBack } from './lib/register-workspace-back';
import { WorkspaceBackNavigationService } from './lib/workspace-back-navigation.service';
import * as workspaceBack from './workspace-back';

it('exposes only the back registration helper and its existing service token', () => {
    expect(Object.keys(workspaceBack).sort()).toEqual([
        'WorkspaceBackNavigationService',
        'registerWorkspaceBack',
    ]);
    expect(workspaceBack.registerWorkspaceBack).toBe(registerWorkspaceBack);
    expect(workspaceBack.WorkspaceBackNavigationService).toBe(
        WorkspaceBackNavigationService
    );
});

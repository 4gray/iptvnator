import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

/**
 * The smallest window the app allows (`minWidth` and `minHeight` in
 * `apps/electron-backend/src/app/app.ts`). At that size the catalog still
 * shows a row of posters, nothing scrolls sideways, the header's search and
 * actions stay clear of each other and of the window controls, and the
 * settings link stays on screen.
 */
const MIN_WIDTH = 720;
const MIN_HEIGHT = 500;

test('@electron @xtream the smallest window keeps the shell usable', async ({
    dataDir,
    request,
}) => {
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await addXtreamPortal(page, {
            name: 'Smallest Window',
            username: 'marketing',
            password: 'marketing',
        });
        await waitForXtreamWorkspaceReady(page);
        await openWorkspaceSection(page, 'Movies');
        const cards = page.locator('mat-card[data-catalog-focus-key]');
        await expect(cards.first()).toBeVisible();

        const minimum = await app.electronApp.evaluate(({ BrowserWindow }) => {
            const window = BrowserWindow.getAllWindows()[0];
            const [width, height] = window.getMinimumSize();
            // A request below the minimum is clamped to it.
            window.setContentSize(320, 240);
            return { width, height };
        });
        expect(minimum).toEqual({ width: MIN_WIDTH, height: MIN_HEIGHT });
        await expect
            .poll(() => page.evaluate(() => window.innerWidth))
            .toBeLessThanOrEqual(MIN_WIDTH);
        // Windows and Linux give the window controls 196px of the header;
        // every platform is measured against that tightest case.
        await page.evaluate(() =>
            document.body.classList.add('frameless-platform')
        );

        // The categories rail is folded, so the posters get the width.
        await expect(
            page.locator(
                'app-workspace-shell-context-sidebar .context-panel--route'
            )
        ).toHaveClass(/context-panel--collapsed/);
        await expect
            .poll(async () => {
                const tops = await cards.evaluateAll((elements) =>
                    elements.map((element) =>
                        Math.round(element.getBoundingClientRect().top)
                    )
                );
                return tops.filter((top) => top === tops[0]).length;
            })
            .toBeGreaterThanOrEqual(3);

        const layout = await page.evaluate(() => {
            const box = (selector: string) => {
                const element = document.querySelector<HTMLElement>(selector);
                if (!element) return null;
                const rect = element.getBoundingClientRect();
                return {
                    left: rect.left,
                    right: rect.right,
                    bottom: rect.bottom,
                    width: rect.width,
                };
            };
            const header = document.querySelector<HTMLElement>(
                'app-workspace-shell-header .workspace-header'
            );
            const content = document.querySelector('.workspace-content');
            return {
                viewport: { width: innerWidth, height: innerHeight },
                pageOverflow: document.documentElement.scrollWidth - innerWidth,
                contentOverflow:
                    (content?.scrollWidth ?? 0) - (content?.clientWidth ?? 0),
                headerContentRight: header
                    ? header.getBoundingClientRect().right -
                      parseFloat(getComputedStyle(header).paddingRight)
                    : 0,
                input: box('app-workspace-shell-header .search-field input'),
                field: box('app-workspace-shell-header .search-field'),
                actions: box(
                    'app-workspace-shell-header .header-actions-cluster'
                ),
                settings: box(
                    'app-workspace-shell-rail a[href$="/workspace/settings"]'
                ),
            };
        });
        expect(layout.pageOverflow).toBeLessThanOrEqual(0);
        expect(layout.contentOverflow).toBeLessThanOrEqual(0);
        expect(layout.input?.width ?? 0).toBeGreaterThanOrEqual(64);
        expect(layout.field?.right ?? Infinity).toBeLessThanOrEqual(
            (layout.actions?.left ?? 0) + 1
        );
        expect(layout.actions?.right ?? Infinity).toBeLessThanOrEqual(
            layout.headerContentRight + 1
        );
        expect(layout.settings?.bottom ?? Infinity).toBeLessThanOrEqual(
            layout.viewport.height
        );
    } finally {
        await closeElectronApp(app);
    }
});

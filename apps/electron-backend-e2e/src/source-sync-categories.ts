import { expect, type Page, type TestInfo } from '@playwright/test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    addXtreamPortal,
    closeElectronApp,
    launchElectronApp,
    openSettingsSection,
    openSources,
    openWorkspaceSection,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

const categoryHeading = /Save the default selection for this source/;
const xtreamName = 'Synthetic catalog';
const m3uName = 'Synthetic grouped playlist';

async function openChoices(page: Page, name: string) {
    await page.getByRole('button', { name, exact: true }).click();
    const dialog = page.locator('mat-dialog-container').last();
    await expect(dialog.getByText(categoryHeading)).toBeVisible({
        timeout: 15000,
    });
    await expect(dialog.locator('.category-item').first()).toBeVisible();
    return dialog;
}

async function editMovies(page: Page, testInfo: TestInfo) {
    await addXtreamPortal(page, {
        name: xtreamName,
        username: 'marketing',
        password: 'marketing',
    });
    await openWorkspaceSection(page, 'Movies');
    const dialog = await openChoices(page, 'Manage categories');
    const first = dialog.locator('.category-item').first();
    const name = (await first.locator('.category-name').innerText()).trim();
    expect(name).toBeTruthy();
    await first.getByRole('checkbox').uncheck();
    await dialog.screenshot({
        animations: 'disabled',
        path: testInfo.outputPath('xtream-categories.png'),
    });
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(
        page
            .locator('app-workspace-context-panel')
            .getByText(name, { exact: true })
    ).toHaveCount(0);
    return name;
}

async function editGroups(page: Page, testInfo: TestInfo) {
    await openSources(page);
    await page.locator('[data-test-id="header-add-source"]').click();
    const upload = page.locator('mat-dialog-container');
    await upload.locator('[data-test-id="add-source-file"]').click();
    const groups = ['Group A', 'Group B', 'Group C'];
    const entries = groups.map(
        (group, i) =>
            `#EXTINF:-1 group-title="${group}",Synthetic item ${i + 1}\nhttps://media.example.test/${i + 1}.ts`
    );
    await upload.locator('input[type="file"]').setInputFiles({
        name: m3uName + '.m3u',
        mimeType: 'audio/x-mpegurl',
        buffer: Buffer.from('#EXTM3U\n' + entries.join('\n')),
    });
    await upload
        .getByRole('button', { name: 'Add source', exact: true })
        .click();
    await expect(upload).toBeHidden();
    await openSources(page);
    await page
        .getByRole('main')
        .getByRole('button', { name: m3uName, exact: true })
        .click();
    await openWorkspaceSection(page, 'Groups');
    const labels = page.locator(
        'app-groups-view .group-nav-item .nav-item-label'
    );
    await expect(labels).toHaveText(groups);
    const dialog = await openChoices(page, 'Manage groups');
    await dialog
        .locator('.category-item')
        .filter({ hasText: groups[1] })
        .getByRole('checkbox')
        .uncheck();
    await dialog.screenshot({
        animations: 'disabled',
        path: testInfo.outputPath('m3u-groups.png'),
    });
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(labels).toHaveText([groups[0], groups[2]]);
    await page.reload();
    await expect(labels).toHaveText([groups[0], groups[2]]);

    const editor = await openChoices(page, 'Manage groups');
    await editor.locator('[data-test-id="category-edit-channels"]').click();
    await expect(
        page.locator('[data-test-id="channel-editor-total"]')
    ).toBeVisible();
    await expect(page.locator('.editor-rail__name')).toHaveText([
        groups[0],
        groups[2],
    ]);
    await expect(
        page.locator('[data-test-id="channel-editor-hide-categories"]')
    ).toBeDisabled();
    await page.screenshot({
        animations: 'disabled',
        path: testInfo.outputPath('linked-channels.png'),
    });
    await page.locator('[data-test-id="channel-editor-done"]').click();
}

export async function verifyCategorySync(
    page: Page,
    apiUrl: string,
    token: string,
    testInfo: TestInfo
) {
    const patches: URL[] = [];
    page.on('request', (request) => {
        if (
            request.method() === 'PATCH' &&
            request.url().includes('/category-selection?')
        )
            patches.push(new URL(request.url()));
    });
    const hidden = await editMovies(page, testInfo);
    await editGroups(page, testInfo);
    expect(patches.map((url) => url.searchParams.get('section'))).toEqual([
        'movie',
        'live',
    ]);
    const { instanceId } = await (await fetch(apiUrl + '/v1/instance')).json();
    const directory = mkdtempSync(
        join(tmpdir(), 'iptvnator-linked-categories-')
    );
    let desktop: Awaited<ReturnType<typeof launchElectronApp>> | undefined;
    try {
        writeFileSync(
            join(directory, 'source-server.json'),
            JSON.stringify({ apiUrl, instanceId })
        );
        desktop = await launchElectronApp(directory);
        const remote = desktop.mainWindow;
        await remote
            .getByRole('button', { name: 'Open settings', exact: true })
            .click();
        await openSettingsSection(remote, 'server');
        await remote.getByTestId('source-server-token').fill(token);
        await remote.getByTestId('source-server-connect').click();
        await expect(remote.getByTestId('source-server-state')).toHaveText(
            'Connected'
        );
        await openSources(remote);
        await remote.getByText(xtreamName, { exact: true }).first().click();
        await waitForXtreamWorkspaceReady(remote);
        await openWorkspaceSection(remote, 'Movies');
        await reviewImport(remote, patches[0], token, instanceId, testInfo);
        const dialog = await openChoices(remote, 'Manage categories');
        const row = dialog
            .locator('.category-item')
            .filter({ hasText: hidden })
            .first();
        await expect(row.getByRole('checkbox')).not.toBeChecked();
        await row.getByRole('checkbox').check();
        await dialog.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(dialog).toBeHidden();
        await openSources(page);
        await page.getByText(xtreamName, { exact: true }).first().click();
        await openWorkspaceSection(page, 'Movies');
        const updated = await openChoices(page, 'Manage categories');
        await expect(
            updated
                .locator('.category-item')
                .filter({ hasText: hidden })
                .first()
                .getByRole('checkbox')
        ).toBeChecked();
    } finally {
        if (desktop) await closeElectronApp(desktop);
        rmSync(directory, { recursive: true, force: true });
    }
}

async function reviewImport(
    remote: Page,
    movieSelection: URL,
    token: string,
    instanceId: string,
    testInfo: TestInfo
) {
    const readRevisions = () =>
        Promise.all(
            ['movie', 'live', 'series'].map(async (section) => {
                const url = new URL(movieSelection);
                url.searchParams.set('section', section);
                const response = await fetch(url, {
                    headers: {
                        authorization: 'Bearer ' + token,
                        'x-iptvnator-instance-id': instanceId,
                    },
                });
                expect(response.ok).toBe(true);
                return (await response.json()).baseline.revision;
            })
        );
    const dialog = await openChoices(remote, 'Manage categories');
    const action = dialog.getByTestId('import-existing-category-defaults');
    await action.click();
    const review = dialog.getByTestId('category-import-review');
    await expect(review).toContainText('Linked sources · 1');
    await expect(review).toContainText('Sections to update · 2');
    await expect(dialog.getByText(categoryHeading)).toHaveCount(0);
    await expect(review).not.toContainText('{{');
    expect(await readRevisions()).toEqual([1, 0, 0]);
    await dialog.screenshot({
        animations: 'disabled',
        path: testInfo.outputPath('import-review.png'),
    });
    await action.click();
    await expect(dialog).toBeHidden();
    expect(await readRevisions()).toEqual([1, 1, 1]);
}

import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { newServerPage } from './server-storage-pwa.helpers';
import { openAddSourceForm } from './add-source-form';

async function openSection(page: Page, section = 'appearance') {
    await page.goto(`/workspace/settings/${section}`);
    await expect(page.locator('.settings-container')).toBeVisible({
        timeout: 20000,
    });
}

async function expectRovingGroup(group: Locator, selected: Locator) {
    await expect(selected).toHaveAttribute('aria-checked', 'true');
    await expect(selected).toHaveAttribute('tabindex', '0');
    await expect(group.locator('[role="radio"][tabindex="0"]')).toHaveCount(1);
}

test('@settings @web radio choices follow arrows, Home/End and Discard', async ({
    page,
}) => {
    await openSection(page);
    const group = page.locator('[data-test-id="select-theme"]');
    const radio = (name: string) =>
        group.getByRole('radio', { name, exact: true });
    const light = radio('Light');
    const cream = radio('Cream');
    const system = radio('System');
    const highContrast = radio('High contrast');
    // One radiogroup in picker order: System, the light group, then dark and special.
    await light.click();
    await light.press('ArrowRight');
    await expectRovingGroup(group, cream);
    await expect(cream).toBeFocused();
    await cream.press('Home');
    await expectRovingGroup(group, system);
    await system.press('End');
    await expectRovingGroup(group, highContrast);
    await highContrast.press('ArrowRight');
    await expectRovingGroup(group, system);
    await system.press('ArrowRight');
    await expectRovingGroup(group, light);
    await page.locator('[data-test-id="discard-settings"]').click();
    await expectRovingGroup(group, system);

    const covers = page.locator('[data-test-id="select-cover-size"]');
    const medium = covers.getByRole('radio', { name: 'Medium', exact: true });
    await medium.press('ArrowDown');
    await expectRovingGroup(
        covers,
        covers.getByRole('radio', { name: 'Large', exact: true })
    );
    await page.locator('[data-test-id="discard-settings"]').click();
    await page.locator('[data-test-id="settings-section-epg"]').click();
    const guide = page.locator('[data-test-id="select-epg-view-mode"]');
    await guide
        .getByRole('radio', { name: 'Timeline', exact: true })
        .press('ArrowRight');
    await expectRovingGroup(
        guide,
        guide.getByRole('radio', { name: 'List', exact: true })
    );
});

test('@sources @web source types keep one tab stop and select with arrows', async ({
    page,
}) => {
    await page.goto('/');
    await page.locator('[data-test-id="header-add-source"]').click();
    await openAddSourceForm(page.getByRole('dialog'), 'url');
    const group = page.getByRole('radiogroup', { name: 'Connection method' });
    const first = group.getByRole('radio', { name: 'M3U playlist' });
    await first.press('ArrowRight');
    const xtream = group.getByRole('radio', { name: 'Xtream account' });
    await expectRovingGroup(group, xtream);
    await expect(xtream).toBeFocused();
    await xtream.press('End');
    const stalker = group.getByRole('radio', { name: 'Stalker portal' });
    await expectRovingGroup(group, stalker);
    await stalker.press('ArrowRight');
    await expectRovingGroup(group, first);
});

test('@settings @web parental switch has its visible action name', async ({
    page,
}) => {
    await openSection(page, 'parental');
    await expect(
        page.getByRole('switch', { name: 'Enable parental lock', exact: true })
    ).toBeVisible();
});

for (const theme of ['Light', 'Dark'] as const) {
    test(`@settings @web ${theme} ordinary actions share the kit, including disabled controls`, async ({
        page,
    }) => {
        await openSection(page);
        await page
            .locator('[data-test-id="select-theme"]')
            .getByRole('radio', { name: theme, exact: true })
            .click();
        await page.locator('[data-test-id="save-settings"]').click();
        await page.locator('[data-test-id="settings-section-backup"]').click();
        const importButton = page.getByRole('button', {
            name: 'Import',
            exact: true,
        });
        await expect(importButton).toHaveCSS('border-top-left-radius', '10px');
        await expect(importButton).toHaveCSS('height', '40px');
        await expect(importButton).toHaveCSS('border-top-style', 'none');
        await importButton.hover();
        await importButton.press('Tab');
        await expect(
            page.getByRole('button', { name: 'Export', exact: true })
        ).toBeFocused();
        await page.locator('[data-test-id="settings-section-tmdb"]').click();
        const clear = page.getByRole('button', {
            name: 'Clear cache',
            exact: true,
        });
        await expect(clear).toBeDisabled();
        await expect(clear).toHaveCSS('border-top-left-radius', '10px');
        await expect(clear).toHaveCSS('opacity', '0.4');
    });
}

for (const theme of ['light', 'dark'] as const) {
    test(`@settings @self-hosted ${theme} shared-source actions use the kit primary, secondary and destructive roles`, async ({
        browser,
    }) => {
        const page = await newServerPage(browser);
        try {
            await page.emulateMedia({ colorScheme: theme });
            await openSection(page, 'server');
            const section = page.locator('#server');
            const active = section.locator(
                '[data-test-id="library-server"][aria-current="true"]'
            );
            await expect(
                active.getByText('Active', { exact: true })
            ).toBeVisible();
            const remove = active.getByRole('button', {
                name: 'Remove',
                exact: true,
            });
            await section
                .getByRole('button', { name: 'Add server', exact: true })
                .click();
            const connect = section.getByRole('button', {
                name: 'Connect',
                exact: true,
            });
            const check = section.getByRole('button', {
                name: 'Check connection',
                exact: true,
            });
            const importSources = section.getByRole('button', {
                name: 'Import local sources',
                exact: true,
            });
            await expect(connect).toBeDisabled();
            await expect(connect).toHaveCSS('opacity', '0.4');
            await expect(connect).toHaveClass(/settings-primary-button/);
            await expect(remove).toHaveClass(/app-destructive-button/);
            for (const button of [connect, check, importSources, remove]) {
                await expect(button).toHaveCSS('height', '40px');
                await expect(button).toHaveCSS(
                    'border-top-left-radius',
                    '10px'
                );
                await expect(button).toHaveCSS('border-top-style', 'none');
            }

            const background = (button: Locator) =>
                button.evaluate(
                    (element) => getComputedStyle(element).backgroundColor
                );
            const secondary = await background(check);
            expect(await background(importSources)).toBe(secondary);
            expect(await background(connect)).not.toBe(secondary);
            expect(await background(remove)).not.toBe(secondary);

            await check.press('Tab');
            await expect(importSources).toBeFocused();
            await check.press('Enter');
            await expect(check).toBeEnabled();
        } finally {
            await page.context().close();
        }
    });
}

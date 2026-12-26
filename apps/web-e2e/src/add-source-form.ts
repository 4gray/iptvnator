import type { Locator } from '@playwright/test';

export type AddSourceForm = 'url' | 'file' | 'text' | 'xtream' | 'stalker';

const KIND_NAMES = {
    m3u: 'M3U playlist',
    xtream: 'Xtream account',
    stalker: 'Stalker portal',
} as const;

/**
 * Opens one of the add-source dialog's forms. The dialog starts on its paste
 * field, where the forms are behind the "Fill in by hand" links; once a form
 * is open the source types are a row of radios, and an M3U playlist is handed
 * over as a link, a file or pasted text.
 */
export async function openAddSourceForm(
    dialog: Locator,
    form: AddSourceForm
): Promise<void> {
    const kind = form === 'xtream' || form === 'stalker' ? form : 'm3u';
    const type = dialog.getByRole('radio', {
        name: KIND_NAMES[kind],
        exact: true,
    });
    await dialog
        .locator(`[data-test-id="add-source-manual-${kind}"]`)
        .or(type)
        .click();
    await type.and(dialog.locator('[aria-checked="true"]')).waitFor();
    if (kind !== 'm3u') return;

    // The M3U form shows links to its other two ways, never to its own.
    const way = dialog.locator(`[data-test-id="m3u-way-${form}"]`);
    if ((await way.count()) > 0) await way.click();
    await way.waitFor({ state: 'detached' });
}

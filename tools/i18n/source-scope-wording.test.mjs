import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * The empty "This source" state of Favorites and Recently viewed tells the
 * user to switch to another scope; the button below it is labelled with
 * `PORTALS.ALL_PLAYLISTS`. The hint must name that button as it is written.
 */
const I18N_DIR = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../apps/web/src/assets/i18n'
);

const locales = readdirSync(I18N_DIR).filter((file) => file.endsWith('.json'));

test('every locale file is checked', () => {
    assert.ok(locales.includes('en.json'));
    assert.ok(locales.length > 1);
});

for (const file of locales) {
    test(`${file}: the empty-scope hints name the "All sources" button`, () => {
        const { PORTALS, WORKSPACE } = JSON.parse(
            readFileSync(path.join(I18N_DIR, file), 'utf8')
        );
        for (const collection of ['GLOBAL_FAVORITES', 'GLOBAL_RECENT']) {
            const body = WORKSPACE[collection].PLAYLIST_EMPTY_BODY;
            assert.ok(
                body.includes(PORTALS.ALL_PLAYLISTS),
                `${collection}: "${body}" does not contain "${PORTALS.ALL_PLAYLISTS}"`
            );
        }
    });
}

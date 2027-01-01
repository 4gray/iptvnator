import { CouchSelection } from './couch-selection';
import { CouchZones } from './couch-zones';

describe('CouchZones', () => {
    let zones: CouchZones;

    const element = <T extends HTMLElement = HTMLElement>(selector: string) =>
        document.querySelector<T>(selector) as T;
    const next = () => zones.selectNext(zones.zoneOf(document.activeElement));
    const walk = (steps: number) =>
        Array.from({ length: steps }, () => {
            next();
            return document.activeElement?.id;
        });

    // A block is a container: its buttons take the focus, as in the template.
    const programme = (id: string, when: string, replay = true) => `
        <div class="epg-timeline__block is-${when}" id="${id}-block">
            <button class="epg-timeline__block-main" id="${id}">main</button>
            ${replay ? `<button class="epg-timeline__watch" id="${id}-watch">w</button>` : ''}
        </div>`;

    beforeEach(() => {
        document.body.innerHTML = `
            <nav class="app-rail">
                <a class="portal-rail-link" href="#home">Home</a>
                <a class="portal-rail-link" href="#live" aria-current="page" id="rail">Live</a>
            </nav>
            <app-workspace-context-panel>
                <button class="category-item" id="first-category">All</button>
                <button class="category-item" aria-current="true" id="category">News</button>
            </app-workspace-context-panel>
            <div id="live-channels">
                <div class="channel-list-item">
                    <button class="channel-content" id="first">One</button>
                </div>
                <div class="channel-list-item active">
                    <button class="channel-content" id="playing">Two</button>
                </div>
            </div>
            <app-embedded-mpv-player>
                <div class="embedded-mpv-player__viewport" id="picture"></div>
            </app-embedded-mpv-player>
            <app-epg-timeline>
                ${programme('old', 'past')}
                ${programme('latest', 'past')}
                ${programme('gone', 'past', false)}
                ${programme('now', 'now')}
            </app-epg-timeline>
        `;
        zones = new CouchZones(document, new CouchSelection(document));
    });

    afterEach(() => {
        document.body.innerHTML = '';
    });

    it('walks the areas in a loop, on what is in use in each', () => {
        expect(walk(6)).toEqual([
            'rail',
            'category',
            'playing',
            'picture',
            'latest-watch',
            'rail',
        ]);
    });

    it('goes on from the area that holds the focus', () => {
        element('#first-category').focus();

        expect(walk(1)).toEqual(['playing']);
    });

    it('skips what the page does not have', () => {
        element('app-embedded-mpv-player').remove();
        element('app-epg-timeline').remove();

        expect(walk(4)).toEqual(['rail', 'category', 'playing', 'rail']);
    });

    it('skips programmes that cannot be replayed', () => {
        document
            .querySelectorAll('.epg-timeline__watch')
            .forEach((button) => button.remove());
        element('#picture').focus();
        element('app-embedded-mpv-player').setAttribute('tabindex', '-1');

        expect(walk(1)).toEqual(['rail']);
    });

    it('returns to the programme being replayed, or the one left', () => {
        zones.remember(element('#old'));
        element('#playing').focus();
        expect(walk(2)).toEqual(['picture', 'old']);

        element('#latest-block').classList.add('is-playing');
        element('#latest-watch').remove();
        element('#playing').focus();
        expect(walk(2)).toEqual(['picture', 'latest']);
    });

    it('falls back to an earlier programme when the latest cannot take the focus', () => {
        // A short block hides its button: the browser cannot focus it.
        element<HTMLButtonElement>('#latest-watch').disabled = true;
        element('#playing').focus();

        expect(walk(2)).toEqual(['picture', 'old-watch']);
    });

    it('returns to the channel left when none of the rows shown plays', () => {
        element('.channel-list-item.active').classList.remove('active');
        zones.remember(element('#playing'));
        element('#category').focus();

        expect(walk(1)).toEqual(['playing']);
    });

    it('reads the programme list view as well', () => {
        element('app-epg-timeline').outerHTML = `<app-epg-list-view>
            <app-epg-list-view-row data-when="past" tabindex="0" id="row">
                <button class="watch">w</button>
            </app-epg-list-view-row>
        </app-epg-list-view>`;
        element('#playing').focus();

        expect(walk(2)).toEqual(['picture', 'row']);
        expect(zones.zoneOf(element('#row'))).toBe('archive');
    });
});

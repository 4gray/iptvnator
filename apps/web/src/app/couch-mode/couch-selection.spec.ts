import { CouchSelection } from './couch-selection';

describe('CouchSelection', () => {
    let selection: CouchSelection;
    const element = (selector: string) =>
        document.querySelector<HTMLElement>(selector) as HTMLElement;

    beforeEach(() => {
        document.body.innerHTML = `
            <button class="category-item" aria-current="true" id="category">News</button>
            <div id="live-channels">
                <div class="channel-list-item active">
                    <button class="channel-content" id="playing">One</button>
                </div>
                <button class="channel-content" id="other">Two</button>
            </div>
            <main tabindex="-1"></main>
        `;
        selection = new CouchSelection(document);
    });

    afterEach(() => {
        document.body.innerHTML = '';
    });

    it('falls back to the playing channel, then the selected category', () => {
        selection.returnToList();
        expect(document.activeElement).toBe(element('#playing'));

        element('#live-channels').remove();
        selection.returnToList();
        expect(document.activeElement).toBe(element('#category'));
    });

    it('returns to the channel left in a playlist list, or the playing one', () => {
        document.body.innerHTML = `<app-channel-list-container>
            <div class="channel-list-item active">
                <button class="channel-content" id="on">One</button>
            </div>
            <div class="channel-list-item">
                <button class="channel-content" id="left">Two</button>
            </div>
        </app-channel-list-container>`;

        selection.returnToList();
        expect(document.activeElement).toBe(element('#on'));

        selection.remember(element('#left'));
        element('#on').focus();
        selection.returnToList();
        expect(document.activeElement).toBe(element('#left'));
    });

    it('finds a recycled row again by its text', () => {
        selection.remember(element('#other'));
        element('#other').remove();
        element('#live-channels').insertAdjacentHTML(
            'beforeend',
            '<button class="channel-content" id="again">Two</button>'
        );

        selection.returnToList();

        expect(document.activeElement).toBe(element('#again'));
    });

    it('does not remember what is outside the lists', () => {
        selection.remember(element('main'));

        selection.returnToList();

        expect(document.activeElement).toBe(element('#playing'));
    });

    it('selects the section on screen, not a stale workspace icon', () => {
        document.body.innerHTML = `<aside class="app-rail">
            <a class="portal-rail-link" href="#dashboard" aria-current="page">d</a>
            <div class="rail-context-region">
                <a class="portal-rail-link" href="#films">f</a>
                <a class="portal-rail-link is-active" href="#live" id="live">l</a>
            </div>
        </aside>`;

        selection.selectSectionIcon();

        expect(document.activeElement?.id).toBe('live');
    });

    it('selects the current workspace icon outside a provider', () => {
        document.body.innerHTML = `<aside class="app-rail">
            <a class="portal-rail-link" href="#dashboard">d</a>
            <a class="portal-rail-link is-active" href="#favorites" id="favorites">f</a>
        </aside>`;

        selection.selectSectionIcon();

        expect(document.activeElement?.id).toBe('favorites');
    });

    it('selects a web player video as the picture', () => {
        document.body.insertAdjacentHTML(
            'beforeend',
            '<app-web-player-view><video></video></app-web-player-view>'
        );

        expect(selection.selectPicture()).toBe(true);
        expect(selection.isPicture(element('video'))).toBe(true);
        expect(element('video').hasAttribute('data-tv-passthrough')).toBe(true);
    });

    it('reports that nothing can be selected without a player', () => {
        expect(selection.selectPicture()).toBe(false);
    });

    it('goes to the first section icon when there is no list at all', () => {
        document.body.innerHTML =
            '<nav class="app-rail"><a class="portal-rail-link" href="#a">A</a></nav>';

        selection.returnToList();

        expect(document.activeElement).toBe(element('.portal-rail-link'));
    });

    it('does not look for a recycled row that had no text', () => {
        element('#live-channels').insertAdjacentHTML(
            'beforeend',
            '<button class="channel-content" id="blank"></button>'
        );
        selection.remember(element('#blank'));
        element('#blank').remove();

        selection.returnToList();

        expect(document.activeElement).toBe(element('#playing'));
    });

    it('falls back when the remembered row is gone for good', () => {
        selection.remember(element('#other'));
        element('#other').remove();

        selection.returnToList();

        expect(document.activeElement).toBe(element('#playing'));
    });

    it('knows when the arrows would no longer move through a list', () => {
        expect(selection.isLost()).toBe(true);
        element('main').focus();
        expect(selection.isLost()).toBe(true);
        element('#other').focus();
        expect(selection.isLost()).toBe(false);
    });
});

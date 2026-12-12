import { CouchDetailFocus, DETAIL_HOLD_MS } from './couch-detail';

describe('CouchDetailFocus', () => {
    let detail: CouchDetailFocus;
    let free: boolean;

    const element = (selector: string) =>
        document.querySelector<HTMLElement>(selector) as HTMLElement;

    /** Lets the observer report, then the settling delay pass. */
    async function settle() {
        await Promise.resolve();
        jest.advanceTimersByTime(60);
    }

    function openPage(disabled = false) {
        document.body.insertAdjacentHTML(
            'beforeend',
            `<app-portal-detail-shell>
                <button id="back">Back</button>
                <app-detail-action-button>
                    <button class="play-btn" id="play" ${disabled ? 'disabled' : ''}>Play</button>
                </app-detail-action-button>
                <app-detail-action-button>
                    <button class="play-btn play-btn--secondary" id="trailer">Trailer</button>
                </app-detail-action-button>
            </app-portal-detail-shell>`
        );
    }

    beforeEach(() => {
        jest.useFakeTimers();
        document.body.innerHTML = '<button id="poster">Poster</button>';
        history.replaceState(null, '', '/movies');
        free = true;
        detail = new CouchDetailFocus(document, () => free);
        detail.attach();
        element('#poster').focus();
    });

    afterEach(() => {
        detail.detach();
        jest.useRealTimers();
        document.body.innerHTML = '';
    });

    it('selects Play when a page opens', async () => {
        openPage();
        await settle();

        expect(document.activeElement).toBe(element('#play'));
    });

    it('waits for Play to become available', async () => {
        openPage(true);
        await settle();
        expect(document.activeElement).toBe(element('#poster'));

        element('#play').removeAttribute('disabled');
        await settle();

        expect(document.activeElement).toBe(element('#play'));
    });

    it('takes the selection back while the page is still filling in', async () => {
        openPage();
        await settle();

        // The TV layer or a late part of the page moves it elsewhere.
        element('#back').focus();
        await settle();

        expect(document.activeElement).toBe(element('#play'));
    });

    it('lets go once the page has had time to fill in', async () => {
        openPage();
        await settle();
        jest.advanceTimersByTime(DETAIL_HOLD_MS);

        element('#back').focus();
        await settle();

        expect(document.activeElement).toBe(element('#back'));
    });

    it.each(['keydown', 'pointerdown'])(
        'leaves the selection where the user moves it with a %s',
        async (type) => {
            openPage();
            await settle();
            element('#play').dispatchEvent(new Event(type, { bubbles: true }));
            element('#trailer').focus();

            document.body.appendChild(document.createElement('div'));
            await settle();

            expect(document.activeElement).toBe(element('#trailer'));
        }
    );

    it('selects Play however late the page offers it', async () => {
        openPage(true);
        await settle();
        element('#back').focus();
        jest.advanceTimersByTime(DETAIL_HOLD_MS * 2);
        element('#play').removeAttribute('disabled');
        await settle();

        expect(document.activeElement).toBe(element('#play'));
    });

    it.each(['keydown', 'pointerdown'])(
        'does not take over after a %s on a page still loading',
        async (type) => {
            openPage(true);
            await settle();
            element('#back').focus();
            element('#back').dispatchEvent(new Event(type, { bubbles: true }));

            element('#play').removeAttribute('disabled');
            await settle();

            expect(document.activeElement).toBe(element('#back'));
        }
    );

    it('selects Play again for another title shown in the same page', async () => {
        openPage();
        await settle();
        element('#trailer').focus();

        jest.advanceTimersByTime(DETAIL_HOLD_MS + 1);
        history.replaceState(null, '', '/movies/2');
        document.body.appendChild(document.createElement('div'));
        await settle();

        expect(document.activeElement).toBe(element('#play'));
    });

    it('waits while something above the page owns the selection', async () => {
        free = false;
        openPage();
        await settle();
        expect(document.activeElement).toBe(element('#poster'));

        free = true;
        document.body.appendChild(document.createElement('div'));
        await settle();

        expect(document.activeElement).toBe(element('#play'));
    });

    it('stops once detached', async () => {
        detail.detach();

        openPage();
        await settle();

        expect(document.activeElement).toBe(element('#poster'));
    });
});

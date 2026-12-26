import { getChannelZapDirection } from './channel-zap-keys';

describe('getChannelZapDirection', () => {
    let host: HTMLElement;

    beforeEach(() => {
        host = document.createElement('div');
        document.body.appendChild(host);
    });

    afterEach(() => {
        document.body.innerHTML = '';
    });

    function press(
        target: Element | Document,
        init: KeyboardEventInit,
        prepare?: (event: KeyboardEvent) => void
    ) {
        let direction: ReturnType<typeof getChannelZapDirection> | undefined;
        const listener = (event: Event) => {
            prepare?.(event as KeyboardEvent);
            direction = getChannelZapDirection(event as KeyboardEvent, host);
        };
        document.addEventListener('keydown', listener);
        target.dispatchEvent(
            new KeyboardEvent('keydown', {
                bubbles: true,
                cancelable: true,
                ...init,
            })
        );
        document.removeEventListener('keydown', listener);
        return direction;
    }

    function add(tag: string, parent: Element = host): HTMLElement {
        const element = document.createElement(tag);
        parent.appendChild(element);
        return element;
    }

    function makeScrollable(element: HTMLElement, scrollHeight: number): void {
        element.style.overflowY = 'auto';
        Object.defineProperty(element, 'scrollHeight', { value: scrollHeight });
        Object.defineProperty(element, 'clientHeight', { value: 100 });
    }

    it('maps PageUp to the previous channel and PageDown to the next', () => {
        expect(press(document.body, { key: 'PageUp' })).toBe('up');
        expect(press(document.body, { key: 'PageDown' })).toBe('down');
    });

    it('handles a channel key sent directly to the document', () => {
        expect(press(document, { key: 'PageDown' })).toBe('down');
    });

    it('ignores other keys', () => {
        expect(press(document.body, { key: 'ArrowUp' })).toBeNull();
        expect(press(document.body, { key: 'Home' })).toBeNull();
    });

    it.each(['metaKey', 'ctrlKey', 'altKey'])(
        'leaves a %s chord alone',
        (modifier) => {
            expect(
                press(document.body, { key: 'PageDown', [modifier]: true })
            ).toBeNull();
        }
    );

    it('leaves a key another handler already took', () => {
        expect(
            press(document.body, { key: 'PageDown' }, (event) =>
                event.preventDefault()
            )
        ).toBeNull();
    });

    it('leaves text fields alone', () => {
        expect(press(add('input'), { key: 'PageDown' })).toBeNull();
    });

    it.each(['dialog', 'menu'])('leaves a %s its keys', (role) => {
        const surface = add('div');
        surface.setAttribute('role', role);
        expect(press(add('button', surface), { key: 'PageDown' })).toBeNull();
    });

    it('leaves an overlay pane its keys', () => {
        const pane = add('div');
        pane.className = 'cdk-overlay-pane';
        expect(press(add('button', pane), { key: 'PageUp' })).toBeNull();
    });

    it('keeps native paging for a focused row of a scrollable list', () => {
        const list = add('div');
        makeScrollable(list, 500);
        expect(press(add('button', list), { key: 'PageDown' })).toBeNull();
    });

    it('zaps from a scrollable list in couch mode', () => {
        const list = add('div');
        makeScrollable(list, 500);
        document.documentElement.classList.add('couch-mode');

        expect(press(add('button', list), { key: 'PageDown' })).toBe('down');

        document.documentElement.classList.remove('couch-mode');
    });

    it('zaps from a list that has nothing to scroll', () => {
        const list = add('div');
        makeScrollable(list, 100);
        expect(press(add('button', list), { key: 'PageDown' })).toBe('down');
    });

    it('does nothing while the view is inert behind a drawer', () => {
        host.setAttribute('inert', '');
        expect(press(document.body, { key: 'PageDown' })).toBeNull();
    });
});

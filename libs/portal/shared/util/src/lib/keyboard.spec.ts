import { isLiveSidebarShortcut } from './keyboard';

function keydown(init: KeyboardEventInit, target: EventTarget = document.body) {
    const event = new KeyboardEvent('keydown', init);
    Object.defineProperty(event, 'target', { value: target });
    return event;
}

describe('isLiveSidebarShortcut', () => {
    let host: HTMLElement;

    beforeEach(() => {
        host = document.createElement('div');
        document.body.appendChild(host);
    });

    afterEach(() => host.remove());

    it('matches Cmd+B and Ctrl+B in either case', () => {
        expect(
            isLiveSidebarShortcut(keydown({ key: 'b', metaKey: true }), host)
        ).toBe(true);
        expect(
            isLiveSidebarShortcut(keydown({ key: 'B', ctrlKey: true }), host)
        ).toBe(true);
    });

    it('ignores B without a modifier and other keys', () => {
        expect(isLiveSidebarShortcut(keydown({ key: 'b' }), host)).toBe(false);
        expect(
            isLiveSidebarShortcut(keydown({ key: 'n', ctrlKey: true }), host)
        ).toBe(false);
    });

    it('ignores the shortcut while typing', () => {
        const input = document.createElement('input');
        expect(
            isLiveSidebarShortcut(
                keydown({ key: 'b', ctrlKey: true }, input),
                host
            )
        ).toBe(false);
    });

    it('ignores the shortcut behind an inert drawer', () => {
        const drawer = document.createElement('div');
        drawer.setAttribute('inert', '');
        drawer.appendChild(host);
        document.body.appendChild(drawer);

        expect(
            isLiveSidebarShortcut(keydown({ key: 'b', ctrlKey: true }), host)
        ).toBe(false);

        drawer.remove();
    });
});

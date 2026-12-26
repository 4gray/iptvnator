import { editorKeyAction } from './editor-keys';

const press = (key: string, init: KeyboardEventInit = {}, onChannels = true) =>
    editorKeyAction(new KeyboardEvent('keydown', { key, ...init }), onChannels);

describe('editorKeyAction', () => {
    it('moves, picks and hides on the channels only', () => {
        expect(press('ArrowDown', { shiftKey: true })).toEqual({
            kind: 'move',
            step: 'down',
            extend: true,
        });
        expect(press(' ')).toEqual({ kind: 'select' });
        expect(press('ArrowDown', {}, false)).toBeNull();
        expect(press(' ', {}, false)).toBeNull();
    });

    it('reads letters by position, so other layouts work', () => {
        expect(press('р', { code: 'KeyH' })).toEqual({ kind: 'visibility' });
        expect(press('р', { code: 'KeyH', repeat: true })).toBeNull();
        expect(press('я', { code: 'KeyZ', ctrlKey: true }, false)).toEqual({
            kind: 'undo',
        });
        expect(press('a', { code: 'KeyA', metaKey: true })).toEqual({
            kind: 'select-all',
        });
        expect(press('a', { code: 'KeyA', metaKey: true }, false)).toBeNull();
        expect(
            press('z', { code: 'KeyZ', metaKey: true, shiftKey: true })
        ).toBeNull();
    });

    it('leaves text fields and handled keys alone', () => {
        const input = document.createElement('input');
        const event = new KeyboardEvent('keydown', { key: '/' });
        input.dispatchEvent(event);
        expect(editorKeyAction(event, false)).toBeNull();
        expect(press('/', {}, false)).toEqual({ kind: 'search' });
        expect(press('Escape', {}, false)).toEqual({ kind: 'escape' });
        expect(press('/', { altKey: true })).toBeNull();
    });
});

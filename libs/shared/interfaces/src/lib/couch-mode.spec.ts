/**
 * @jest-environment jsdom
 */
import { COUCH_MODE_CLASS, isCouchModeActive } from './couch-mode';

describe('isCouchModeActive', () => {
    afterEach(() => {
        document.documentElement.classList.remove(COUCH_MODE_CLASS);
    });

    it('follows the class on the document element', () => {
        expect(isCouchModeActive()).toBe(false);

        document.documentElement.classList.add(COUCH_MODE_CLASS);

        expect(isCouchModeActive(document)).toBe(true);
    });
});

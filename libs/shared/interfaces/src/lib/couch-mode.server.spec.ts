/**
 * @jest-environment node
 */
import { isCouchModeActive } from './couch-mode';

describe('isCouchModeActive without a page', () => {
    it('is off, as in a server', () => {
        expect(isCouchModeActive()).toBe(false);
    });
});

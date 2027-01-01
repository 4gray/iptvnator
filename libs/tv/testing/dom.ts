import type { TestContext } from 'node:test';
import { JSDOM } from 'jsdom';

/** A JSDOM page installed as the global window and document for one test. */
export function browser(t: TestContext) {
    const dom = new JSDOM('<button>Start</button><input>');
    const previous = {
        window: globalThis.window,
        document: globalThis.document,
        HTMLInputElement: globalThis.HTMLInputElement,
    };
    Object.assign(globalThis, {
        window: dom.window,
        document: dom.window.document,
        HTMLInputElement: dom.window.HTMLInputElement,
    });
    t.after(() => {
        dom.window.close();
        Object.assign(globalThis, previous);
    });
    return dom;
}

/**
 * Only fill missing browser APIs. The legacy AbortController cancels app
 * callbacks and native transport requests; it cannot cancel Chrome 53 fetch
 * itself. Existing request-generation checks still discard late results.
 */
export function installLegacyCapabilities(host: Window & typeof globalThis) {
    if (typeof host.AbortController !== 'function') {
        class LegacyAbortController {
            readonly signal =
                host.document.createDocumentFragment() as unknown as AbortSignal;
            constructor() {
                Object.defineProperties(this.signal, {
                    aborted: { value: false, writable: true },
                    reason: { value: undefined, writable: true },
                    throwIfAborted: {
                        value: () => {
                            if (this.signal.aborted) throw this.signal.reason;
                        },
                    },
                });
            }
            abort(
                reason = new DOMException(
                    'The operation was aborted.',
                    'AbortError'
                )
            ) {
                if (this.signal.aborted) return;
                Object.assign(this.signal, { aborted: true, reason });
                this.signal.dispatchEvent(new Event('abort'));
            }
        }
        host.AbortController =
            LegacyAbortController as unknown as typeof AbortController;
    }
    if (typeof Promise.prototype.finally !== 'function') {
        Object.defineProperty(Promise.prototype, 'finally', {
            configurable: true,
            writable: true,
            value<T>(this: Promise<T>, callback?: (() => unknown) | null) {
                if (typeof callback !== 'function') return this.then();
                return this.then(
                    (value) => Promise.resolve(callback()).then(() => value),
                    (error) =>
                        Promise.resolve(callback()).then(() => {
                            throw error;
                        })
                );
            },
        });
    }
    if (typeof Object.entries !== 'function')
        Object.defineProperty(Object, 'entries', {
            configurable: true,
            writable: true,
            value: (value: Record<string, unknown>) =>
                Object.keys(value).map((key) => [key, value[key]]),
        });
    if (typeof Object.values !== 'function')
        Object.defineProperty(Object, 'values', {
            configurable: true,
            writable: true,
            value: (value: Record<string, unknown>) =>
                Object.keys(value).map((key) => value[key]),
        });
    if (typeof Element.prototype.scrollTo !== 'function')
        Object.defineProperty(Element.prototype, 'scrollTo', {
            configurable: true,
            writable: true,
            value(this: Element, x: number | ScrollToOptions, y?: number) {
                if (typeof x === 'number') {
                    this.scrollLeft = x;
                    this.scrollTop = y ?? this.scrollTop;
                } else {
                    if (typeof x.left === 'number') this.scrollLeft = x.left;
                    if (typeof x.top === 'number') this.scrollTop = x.top;
                }
            },
        });
    installLegacyFocus(host.document);
}

/** The modern rail uses :focus-within. Only older engines track focus ancestors. */
function installLegacyFocus(doc: Document) {
    try {
        doc.querySelector(':focus-within');
        return;
    } catch {
        /* Selector is unsupported. */
    }
    doc.documentElement.classList.add('tv-legacy-focus');
    let focused: Element[] = [];
    const update = () => {
        const chain: Element[] = [];
        let next = doc.activeElement;
        while (next) {
            chain.push(next);
            next = next.parentElement;
        }
        for (const element of focused)
            if (!chain.includes(element))
                element.classList.remove('tv-focus-within');
        for (const element of chain)
            if (!focused.includes(element))
                element.classList.add('tv-focus-within');
        focused = chain;
    };
    doc.addEventListener('focusin', update);
    doc.addEventListener('focusout', () => Promise.resolve().then(update));
    update();
}

installLegacyCapabilities(window);

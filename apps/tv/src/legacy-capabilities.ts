/**
 * Only fill missing browser APIs. The legacy AbortController cancels app
 * callbacks and native transport requests. Legacy fetch and body reads also
 * reject on abort, although Chromium 53 may keep the network transfer alive.
 */
function installLegacyCapabilities(host: Window & typeof globalThis) {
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
        installLegacyFetch(host);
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
    if (typeof String.prototype.padStart !== 'function')
        Object.defineProperty(String.prototype, 'padStart', {
            configurable: true,
            writable: true,
            value(this: string, length: number, pad = ' ') {
                if (this == null)
                    throw new TypeError('Invalid string receiver');
                const value = String(this);
                const missing = Math.floor(Number(length)) - value.length;
                if (!(missing > 0)) return value;
                const filler = String(pad);
                return filler
                    ? filler
                          .repeat(Math.ceil(missing / filler.length))
                          .slice(0, missing) + value
                    : value;
            },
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

/**
 * Chrome 53 ignores RequestInit.signal. Reject the app's pending operation
 * on abort (including body reads) and remove the listener on either outcome.
 * Attach both handlers to consume a later network result or rejection.
 */
function abortable<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    if (signal.aborted) return Promise.reject(signal.reason);
    return new Promise<T>((resolve, reject) => {
        const cleanup = () => signal.removeEventListener('abort', cancel);
        const cancel = () => {
            cleanup();
            reject(signal.reason);
        };
        signal.addEventListener('abort', cancel);
        try {
            work().then(
                (value) => {
                    cleanup();
                    resolve(value);
                },
                (error) => {
                    cleanup();
                    reject(error);
                }
            );
        } catch (error) {
            cleanup();
            reject(error);
        }
    });
}

function installLegacyFetch(host: Window & typeof globalThis) {
    const fetch = host.fetch.bind(host);
    host.fetch = (input, init) => {
        const signal = init?.signal;
        if (!signal) return fetch(input, init);
        const options = { ...init };
        delete options.signal;
        return abortable(signal, () => fetch(input, options)).then(
            (response) => {
                for (const method of [
                    'json',
                    'text',
                    'arrayBuffer',
                    'blob',
                    'formData',
                ] as const) {
                    if (typeof response[method] !== 'function') continue;
                    const read = response[method].bind(response);
                    Object.defineProperty(response, method, {
                        configurable: true,
                        writable: true,
                        value: () => abortable<unknown>(signal, read),
                    });
                }
                return response;
            }
        );
    };
    // Pairing must use the native lane when the packaged webOS engine needs
    // this legacy transport. Publish actual startup state, not a test guess.
    Object.assign(host, { __IPTVNATOR_LEGACY_FETCH__: true });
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
        // A component that sets its own class drops ours: restore it on every move.
        for (const element of chain) element.classList.add('tv-focus-within');
        focused = chain;
    };
    let scheduled = false;
    const afterDispatch = () => {
        if (scheduled) return;
        scheduled = true;
        setTimeout(() => {
            scheduled = false;
            update();
        }, 0);
    };
    doc.addEventListener('focusin', update);
    doc.addEventListener('focusout', () => Promise.resolve().then(update));
    // Legacy inactive hosts may retain focus but omit focus events.
    doc.addEventListener('keydown', afterDispatch, true);
    update();
}

installLegacyCapabilities(window);

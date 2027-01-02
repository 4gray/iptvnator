/** jsdom has no popover API: a minimal top layer for the specs. */
export function stubPopover() {
    const open = new Set<Element>();
    let refused = false;
    const prototype = HTMLElement.prototype as Partial<HTMLElement>;
    const original = {
        showPopover: prototype.showPopover,
        hidePopover: prototype.hidePopover,
    };
    prototype.showPopover = function (this: HTMLElement) {
        if (refused || this.getAttribute('popover') !== 'manual') {
            throw new DOMException('Not a popover', 'NotSupportedError');
        }
        open.add(this);
    };
    prototype.hidePopover = function (this: HTMLElement) {
        open.delete(this);
    };
    return {
        isOpen: (element: Element) => open.has(element),
        refuse: () => {
            refused = true;
        },
        restore: () => {
            for (const name of ['showPopover', 'hidePopover'] as const) {
                if (original[name]) {
                    Object.assign(prototype, { [name]: original[name] });
                } else {
                    delete prototype[name];
                }
            }
        },
    };
}

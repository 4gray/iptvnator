// jsdom has no element scrolling. Keep the offsets observable after the
// timeline centres the current programme in an animation frame.
HTMLElement.prototype.scrollTo ??= function (
    this: HTMLElement,
    options?: ScrollToOptions | number,
    top?: number
) {
    const position =
        typeof options === 'number' ? { left: options, top } : options;
    if (position?.left !== undefined) this.scrollLeft = position.left;
    if (position?.top !== undefined) this.scrollTop = position.top;
};

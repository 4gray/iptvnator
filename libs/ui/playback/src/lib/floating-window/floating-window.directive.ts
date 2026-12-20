import { Directive, input } from '@angular/core';
import type { FloatingWindowPosition } from './floating-window-position';

/**
 * Moves a floating window: drag anywhere outside its buttons and resize
 * corners, or focus it and use the arrow keys.
 */
@Directive({
    selector: '[appFloatingWindowMove]',
    host: {
        '[class.floating-window--dragging]': 'position().dragging()',
        '[class.floating-window--resizing]': 'position().resizing()',
        '(pointerdown)': 'position().down($event)',
        '(pointermove)': 'position().move($event)',
        '(pointerup)': 'position().up($event)',
        '(pointercancel)': 'position().up($event)',
        '(lostpointercapture)': 'position().up($event)',
        '(keydown)': 'position().key($event)',
    },
})
export class FloatingWindowMoveDirective {
    readonly position = input.required<FloatingWindowPosition>({
        alias: 'appFloatingWindowMove',
    });
}

/** A bottom corner that resizes a floating window by pointer or keyboard. */
@Directive({
    selector: '[appFloatingWindowResize]',
    host: {
        role: 'slider',
        tabindex: '0',
        '[attr.data-floating-window-resize]': 'corner()',
        '[attr.aria-valuemin]': 'position().minimumWidth()',
        '[attr.aria-valuemax]': 'position().maximumWidth()',
        '[attr.aria-valuenow]': 'position().geometry().width',
        '(pointerdown)': 'position().down($event, corner())',
        '(pointermove)': 'position().move($event)',
        '(pointerup)': 'position().up($event)',
        '(pointercancel)': 'position().up($event)',
        '(lostpointercapture)': 'position().up($event)',
        '(keydown)': 'position().resizeKey($event, corner())',
    },
})
export class FloatingWindowResizeDirective {
    readonly corner = input.required<'left' | 'right'>({
        alias: 'appFloatingWindowResize',
    });
    readonly position = input.required<FloatingWindowPosition>({
        alias: 'floatingWindowPosition',
    });
}

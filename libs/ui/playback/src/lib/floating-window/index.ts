import {
    FloatingWindowMoveDirective,
    FloatingWindowResizeDirective,
} from './floating-window.directive';

export { FloatingWindowPosition } from './floating-window-position';
export { FloatingWindowMoveDirective, FloatingWindowResizeDirective };

/** Everything a template needs to make a window movable and resizable. */
export const FLOATING_WINDOW = [
    FloatingWindowMoveDirective,
    FloatingWindowResizeDirective,
] as const;

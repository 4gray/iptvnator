import { isTypingInInput } from '@iptvnator/portal/shared/util';

export type EditorKeyAction =
    | {
          readonly kind: 'move';
          readonly step: 'up' | 'down' | 'left' | 'right';
          readonly extend: boolean;
      }
    | {
          readonly kind:
              | 'escape'
              | 'search'
              | 'select'
              | 'select-all'
              | 'undo'
              | 'visibility';
      };

const STEPS = {
    ArrowUp: 'up',
    ArrowDown: 'down',
    ArrowLeft: 'left',
    ArrowRight: 'right',
} as const;

/**
 * What a key does on the page. Letters are read by position (`code`), so H
 * and Z work on a Cyrillic layout too. Moving and picking belong to the
 * channels only: elsewhere Space presses a button and arrows scroll.
 */
export function editorKeyAction(
    event: KeyboardEvent,
    onChannels: boolean
): EditorKeyAction | null {
    if (event.defaultPrevented || event.altKey || isTypingInInput(event))
        return null;
    if (event.key === 'Escape') return { kind: 'escape' };
    if (event.metaKey || event.ctrlKey) {
        if (event.shiftKey) return null;
        if (event.code === 'KeyZ') return { kind: 'undo' };
        return onChannels && event.code === 'KeyA'
            ? { kind: 'select-all' }
            : null;
    }
    if (event.key === '/') return { kind: 'search' };
    if (!onChannels) return null;
    if (event.key in STEPS) {
        return {
            kind: 'move',
            step: STEPS[event.key as keyof typeof STEPS],
            extend: event.shiftKey,
        };
    }
    if (event.key === ' ') return { kind: 'select' };
    return event.code === 'KeyH' && !event.repeat
        ? { kind: 'visibility' }
        : null;
}

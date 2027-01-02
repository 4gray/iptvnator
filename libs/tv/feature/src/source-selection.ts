import { restoreFocus } from '@iptvnator/tv/ui';
import type { firstRoute, View } from './navigation';
import type { useNotice } from './use-notice';
import type { Source, UserData } from '@iptvnator/tv/util';

export function createSourceSwitcher(options: {
    stop: () => void;
    owns: () => boolean;
    update: (change: (data: UserData) => UserData) => Promise<void>;
    manualSwitch: { current?: string };
    selected: () => void;
    clearError: (label: string) => void;
    setError: (message: string, retry?: () => void, label?: string) => void;
}) {
    return async function select(
        activeId: string,
        playbackOwns?: () => boolean
    ): Promise<boolean> {
        const owns = () => options.owns() && (playbackOwns?.() ?? true);
        if (!owns()) return false;
        options.stop();
        try {
            await options.update((data) => {
                if (!owns()) return data;
                if (!data.sources.some((source) => source.id === activeId))
                    throw new Error('Source unavailable');
                // Playback supplies its own cancellation owner. Only direct
                // choices in Sources or Active source belong to Home Back.
                if (activeId !== data.activeId)
                    options.manualSwitch.current = playbackOwns
                        ? undefined
                        : activeId;
                return { ...data, activeId };
            });
            if (!owns()) return false;
            options.clearError('Retry source selection');
            options.selected();
            return true;
        } catch {
            if (options.manualSwitch.current === activeId)
                options.manualSwitch.current = undefined;
            if (owns())
                options.setError(
                    'Source selection was not saved.',
                    () => void select(activeId),
                    'Retry source selection'
                );
            return false;
        }
    };
}

export function createSourceSaver(options: {
    owns: () => boolean;
    backend: {
        connect(address: string): Promise<boolean>;
        forget(): Promise<boolean>;
    };
    update: (change: (d: UserData) => UserData) => Promise<void>;
    finished: () => void;
    setError: (message: string, retry?: () => void, label?: string) => void;
}) {
    return async function save(source: Source, address: string) {
        if (!options.owns()) return;
        try {
            if (
                !(await (address
                    ? options.backend.connect(address)
                    : options.backend.forget()))
            )
                return;
            if (!options.owns()) return;
            await options.update((d) => ({
                ...d,
                sources: [
                    ...d.sources.filter((s) => s.id !== source.id),
                    source,
                ],
                activeId: source.id,
            }));
            if (options.owns()) options.finished();
        } catch {
            if (options.owns())
                options.setError(
                    'Source was not saved. Free TV storage and retry.',
                    () => void save(source, address),
                    'Retry saving source'
                );
        }
    };
}

export function onSourceSelected(
    route: ReturnType<typeof firstRoute>,
    navigate: (view: View) => void
) {
    if (route.view === 'sources') navigate('home');
    else if (route.view === 'detail' || route.view === 'person') {
        navigate(
            (route.item?.kind ?? route.kind) === 'movie' ? 'movies' : 'series'
        );
        restoreFocus('source-picker');
    }
}
export function onSourceSaved(
    retry: () => void,
    clearError: ReturnType<typeof useNotice>['clearError'],
    navigate: (view: View) => void
) {
    retry();
    clearError('Retry saving source');
    navigate('home');
}

export function resetSourceNavigation(
    stack: { current: unknown[] },
    focus: { current: string },
    scroll: { current?: number }
) {
    stack.current = [];
    focus.current = '';
    scroll.current = undefined;
}

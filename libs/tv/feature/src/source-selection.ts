import type { Source, UserData } from '@iptvnator/tv/util';

export function createSourceSwitcher(options: {
    stop: () => void;
    update: (change: (data: UserData) => UserData) => Promise<void>;
    selected: () => void;
    clearError: (label: string) => void;
    setError: (message: string, retry?: () => void, label?: string) => void;
}) {
    return async function select(
        activeId: string,
        owns = () => true
    ): Promise<boolean> {
        if (!owns()) return false;
        options.stop();
        try {
            await options.update((data) => {
                if (!owns()) return data;
                if (!data.sources.some((source) => source.id === activeId))
                    throw new Error('Source unavailable');
                return { ...data, activeId };
            });
            if (!owns()) return false;
            options.clearError('Retry source selection');
            options.selected();
            return true;
        } catch {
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

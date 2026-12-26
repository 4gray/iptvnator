import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { tvLog } from '@iptvnator/tv/data-access';
import type { Progress } from '@iptvnator/tv/util';

/** A notice owns its recovery action; a storage failure must never reconnect a portal. */
export function useNotice() {
    const [notice, setNotice] = useState<{
        message: string;
        retry?: () => void;
        label?: string;
    }>({ message: '' });
    const logged = useRef('');
    function setError(
        message: string,
        retry?: () => void,
        label = 'Retry',
        background = false
    ) {
        // Background retries repeat their notice; the log keeps one line.
        if (message && message !== logged.current)
            tvLog().warn('notice', `Shown: ${message}`);
        logged.current = message;
        setNotice((current) =>
            background && current.retry && current.label !== label
                ? current
                : { message, retry, label }
        );
    }
    return {
        clearError: (label: string) => {
            logged.current = '';
            setNotice((current) =>
                current.label === label ? { message: '' } : current
            );
        },
        error: notice.message,
        errorRetry: notice.retry,
        errorRetryLabel: notice.label,
        setError,
    };
}

/** Background connection checks cannot replace a foreground recovery action. */
export function connectionNotice(
    notice: Pick<ReturnType<typeof useNotice>, 'setError' | 'clearError'>,
    failed: (value: boolean) => void,
    retry: () => void
) {
    return (message: string, retryable = true) => {
        failed(!!message && retryable);
        if (message) notice.setError(message, retry, 'Retry connection', true);
        else notice.clearError('Retry connection');
    };
}

/** Keep the failed write available when playback has its own recovery action. */
export function useProgressSaveNotice(activeTitle?: string) {
    const [notice, setNotice] = useState<{
        message: string;
        save: () => Promise<void>;
        progress: Progress;
    }>();
    const [quietTitle, setQuietTitle] = useState<string>();
    const title = notice?.progress.item.id;
    const playing = activeTitle !== undefined;
    const hidden = playing && quietTitle === title;
    useLayoutEffect(() => {
        // Moving on must not make an older, silent failure pop up again.
        setQuietTitle((previous) =>
            activeTitle === undefined || activeTitle === previous
                ? undefined
                : previous
        );
    }, [activeTitle]);
    function dismiss() {
        setQuietTitle(title);
        setNotice(undefined);
    }
    // A timeout only hides the warning. Stopping a different title can
    // leave the original failed checkpoint blocking a profile switch.
    useLayoutEffect(() => {
        if (!playing || title === undefined || hidden) return;
        const timer = setTimeout(() => setQuietTitle(title), 8000);
        return () => clearTimeout(timer);
    }, [playing, title, hidden]);
    return {
        message: hidden ? undefined : notice?.message,
        report: (
            message: string,
            save: () => Promise<void>,
            progress: Progress
        ) => setNotice({ message, save, progress }),
        saved: (progress: Progress | undefined) => {
            if (!progress) return;
            setNotice((current) => {
                const failed = current?.progress;
                if (!failed || failed.item.id !== progress.item.id)
                    return current;
                const savedRevision = progress.revision ?? 0;
                const failedRevision = failed.revision ?? 0;
                return savedRevision > failedRevision ||
                    (savedRevision === failedRevision &&
                        progress.updated >= failed.updated)
                    ? undefined
                    : current;
            });
        },
        dismiss,
        retry: () => {
            if (!notice) return;
            void notice.save().then(
                () =>
                    setNotice((current) =>
                        current === notice ? undefined : current
                    ),
                () => undefined
            );
        },
    };
}

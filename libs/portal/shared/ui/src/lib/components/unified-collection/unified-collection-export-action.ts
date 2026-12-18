import { inject, Injector, signal, Signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import {
    createLogger,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { FavoriteChannelsM3uExportService } from '@iptvnator/portal/shared/data-access';

const logger = createLogger('Favorites export');
const LABELS = 'WORKSPACE.GLOBAL_FAVORITES';

type DesktopFileSaveBridge = Pick<
    typeof window.electron,
    'saveFileDialog' | 'writeFile'
>;

export interface ExportFavoritesAction {
    readonly busy: Signal<boolean>;
    /** Write the live favorites on screen to an `.m3u` file the user picks. */
    run(): Promise<void>;
}

/**
 * "Export as M3U playlist" for the live tab of Favorites. Desktop asks where
 * to save; the browser downloads the file. Must run in an injection context.
 */
export function createExportFavoritesAction(options: {
    /** Live favorites to write, in their saved order (the folder on screen). */
    items: () => readonly UnifiedCollectionItem[];
    /** Folder name that becomes the channel's group in the file. */
    groupOf: (item: UnifiedCollectionItem) => string | undefined;
    /** File name without extension, e.g. the folder on screen. */
    fileName: () => string | undefined;
}): ExportFavoritesAction {
    const injector = inject(Injector);
    const runtime = inject(RuntimeCapabilitiesService);
    const notifications = inject(NotificationService);
    const translate = inject(TranslateService);
    const busy = signal(false);

    const save = async (name: string, text: string): Promise<boolean> => {
        if (runtime.supportsDesktopFileSave && window.electron) {
            const bridge = window.electron as DesktopFileSaveBridge;
            const path = await bridge.saveFileDialog(name, [
                {
                    name: translate.instant(`${LABELS}.EXPORT_FILE_TYPE`),
                    extensions: ['m3u', 'm3u8'],
                },
            ]);
            if (!path) return false;
            await bridge.writeFile(path, text);
            return true;
        }
        const url = URL.createObjectURL(
            new Blob([text], { type: 'audio/x-mpegurl;charset=utf-8' })
        );
        const link = document.createElement('a');
        link.href = url;
        link.download = name;
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 0);
        return true;
    };

    return {
        busy,
        async run(): Promise<void> {
            const items = options.items();
            // Named now: the build can wait while the user opens another folder.
            const fileName = options.fileName();
            if (busy() || items.length === 0) return;
            busy.set(true);
            try {
                const result = await injector
                    .get(FavoriteChannelsM3uExportService)
                    .build(items, options.groupOf);
                if (result.exported === 0) {
                    notifications.error(`${LABELS}.EXPORT_NOTHING`);
                    return;
                }
                const base =
                    safeFileName(fileName) ||
                    translate.instant(`${LABELS}.EXPORT_FILE_NAME`);
                if (!(await save(`${base}.m3u`, result.text))) return;
                if (result.skipped > 0) {
                    notifications.info(`${LABELS}.EXPORT_DONE_SKIPPED`, {
                        count: result.exported,
                        skipped: result.skipped,
                    });
                } else {
                    notifications.success(`${LABELS}.EXPORT_DONE`, {
                        count: result.exported,
                    });
                }
            } catch (error) {
                logger.error('Failed to export favorites', error);
                notifications.error(`${LABELS}.EXPORT_FAILED`);
            } finally {
                busy.set(false);
            }
        },
    };
}

/** Drops characters that file systems reject in a name. */
function safeFileName(value: string | undefined): string {
    return [...(value ?? '')]
        .map((char) => (char.charCodeAt(0) < 32 ? ' ' : char))
        .join('')
        .replace(/[\\/:*?"<>|]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 80);
}

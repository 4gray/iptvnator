import {
    DOCUMENT,
    DestroyRef,
    effect,
    inject,
    Injector,
    signal,
} from '@angular/core';
import { MatDialog, type MatDialogRef } from '@angular/material/dialog';
import { ActivatedRoute } from '@angular/router';
import {
    SecondStreamCatalogService,
    type SecondStreamSelection,
} from '@iptvnator/portal/shared/data-access';
import { SourceActivityService } from '@iptvnator/services';
import { personalScopeGeneration } from '@iptvnator/services/profiles/active-scope';
import { channelFramePeekInjector } from '@iptvnator/ui/components';
import { dialogSize } from '@iptvnator/ui/dialog/dialog-size';
import { firstValueFrom } from 'rxjs';
import type {
    CompanionSlot,
    SecondStreamPickerData,
} from './second-stream-open-stream';
import type { SecondStreamPickerComponent } from './second-stream-picker.component';

type PickerRequest = Omit<SecondStreamPickerData, 'initialPlaylist'> & {
    current: () => boolean;
    accept: (
        selection: SecondStreamSelection,
        allowed: () => boolean
    ) => Promise<boolean>;
};

export class SecondStreamPickerRequest {
    private readonly dialog = inject(MatDialog);
    private readonly route = inject(ActivatedRoute, { optional: true });
    private readonly catalog = inject(SecondStreamCatalogService);
    private readonly activity = inject(SourceActivityService);
    /** Live rows in the picker show a channel's kept frame on hover. */
    private readonly peekInjector = channelFramePeekInjector(inject(Injector));
    private ref?: MatDialogRef<
        SecondStreamPickerComponent,
        SecondStreamSelection
    >;
    private epoch = 0;
    private current?: () => boolean;
    readonly editing = signal(false);

    constructor() {
        const window = inject(DOCUMENT).defaultView;
        const switched = () => this.cancel();
        window?.addEventListener('iptvnator-profile-switched', switched);
        inject(DestroyRef).onDestroy(() => {
            window?.removeEventListener('iptvnator-profile-switched', switched);
            this.cancel();
        });
        effect(() => {
            if (this.editing() && this.current?.() === false) this.cancel();
        });
    }

    async open({
        current,
        accept,
        ...data
    }: PickerRequest): Promise<CompanionSlot | null> {
        if (this.editing()) return null;
        const route = this.route?.snapshot;
        const scopeGeneration = personalScopeGeneration();
        const epoch = ++this.epoch;
        const requestCurrent = () =>
            this.epoch === epoch &&
            personalScopeGeneration() === scopeGeneration &&
            current() &&
            this.route?.snapshot === route;
        this.current = requestCurrent;
        this.editing.set(true);
        try {
            const { SecondStreamPickerComponent } =
                await import('./second-stream-picker.component');
            if (!requestCurrent()) return null;
            this.ref = this.dialog.open<
                SecondStreamPickerComponent,
                SecondStreamPickerData,
                SecondStreamSelection
            >(SecondStreamPickerComponent, {
                ...dialogSize('lg'),
                width: '1040px',
                height: 'min(760px, calc(100dvh - 32px))',
                ariaModal: true,
                autoFocus: 'input[type="search"]',
                restoreFocus: false,
                backdropClass: 'second-stream-picker-backdrop',
                injector: this.peekInjector,
                data: {
                    ...data,
                    initialPlaylist:
                        [...(route?.pathFromRoot ?? [])]
                            .reverse()
                            .find((entry) =>
                                /^(xtreams|stalker)\/:id$/.test(
                                    entry.routeConfig?.path ?? ''
                                )
                            )
                            ?.paramMap.get('id') ?? undefined,
                },
            });
            const selection = await firstValueFrom(this.ref.afterClosed(), {
                defaultValue: undefined,
            });
            if (this.epoch === epoch) this.ref = undefined;
            if (!selection) return null;
            const { item, catalogRevision } = selection;
            const allowed = () =>
                requestCurrent() &&
                (catalogRevision === undefined ||
                    catalogRevision ===
                        this.activity.liveCatalogRevision(item.playlistId)) &&
                this.catalog.isAllowed(item) &&
                data.findDuplicateSlot(selection.playback) === undefined;
            return allowed() && (await accept(selection, allowed))
                ? data.slot
                : null;
        } finally {
            if (this.epoch === epoch) {
                this.current = undefined;
                this.ref = undefined;
                this.editing.set(false);
            }
        }
    }

    cancel(): void {
        this.epoch++;
        const ref = this.ref;
        this.ref = undefined;
        this.current = undefined;
        this.editing.set(false);
        ref?.close();
    }
}

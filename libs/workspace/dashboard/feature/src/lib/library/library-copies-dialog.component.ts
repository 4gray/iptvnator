import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    effect,
    inject,
    signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { SourceChoiceService } from '@iptvnator/portal/shared/data-access';
import { ParentalLockService } from '@iptvnator/services';
import {
    buildVodSourceTags,
    DialogFooterDirective,
    DialogFooterStartDirective,
    DialogShellComponent,
    VodSourceTagListComponent,
    type VodSourceRowTag,
} from '@iptvnator/ui/components';
import type {
    LibraryCopy,
    LibraryKind,
    VodSourceProbeResult,
} from '@iptvnator/shared/interfaces';
import {
    LibraryCopyCheckService,
    type LibraryCopyCheck,
} from './library-copy-check.service';

export interface LibraryCopiesDialogData {
    readonly title: string;
    readonly kind: LibraryKind;
    /** Best copy first. */
    readonly copies: readonly LibraryCopy[];
    readonly languageName: (code: string) => string;
}

/**
 * The copies of one title: which source holds it, in what language and
 * quality, and on request whether it can be reached.
 */
@Component({
    selector: 'lib-library-copies-dialog',
    imports: [
        DialogFooterDirective,
        DialogFooterStartDirective,
        DialogShellComponent,
        MatButtonModule,
        MatIcon,
        TranslatePipe,
        VodSourceTagListComponent,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    styleUrl: './library-copies-dialog.component.scss',
    templateUrl: './library-copies-dialog.component.html',
})
export class LibraryCopiesDialogComponent {
    readonly data = inject<LibraryCopiesDialogData>(MAT_DIALOG_DATA);
    readonly ref =
        inject<MatDialogRef<LibraryCopiesDialogComponent, LibraryCopy>>(
            MatDialogRef
        );
    private readonly checker = inject(LibraryCopyCheckService);
    private readonly choice = inject(SourceChoiceService);
    private readonly closed = new AbortController();

    private readonly checks = signal<
        ReadonlyMap<LibraryCopy, LibraryCopyCheck>
    >(this.recentChecks());
    readonly checking = signal(false);
    readonly checked = computed(() => !this.checking() && !!this.checks().size);
    readonly available = computed(
        () => this.rows().filter((row) => row.status === 'ok').length
    );

    readonly rows = computed(() =>
        this.data.copies.map((copy) => {
            const check = this.checks().get(copy);
            const probe: VodSourceProbeResult =
                check?.probe ??
                (this.checking() ? { status: 'probing' } : { status: 'idle' });
            return {
                copy,
                status: probe.status,
                // What the source states about the picture beats its title.
                quality: check?.quality ?? copy.quality,
                tags: this.tags(copy, probe),
            };
        })
    );

    constructor() {
        inject(DestroyRef).onDestroy(() => this.closed.abort());
        // The copies were read for one lock state: a relock must not leave
        // withheld titles on screen.
        const { version } = inject(ParentalLockService);
        const opened = version();
        effect(() => {
            if (version() !== opened) this.ref.close();
        });
    }

    async checkAll(): Promise<void> {
        if (this.checking()) return;
        this.checks.set(new Map());
        this.checking.set(true);
        await this.checker.checkAll(
            this.data.kind,
            this.data.copies,
            this.closed.signal,
            (copy, result) =>
                this.checks.update((all) => new Map(all).set(copy, result))
        );
        this.checking.set(false);
    }

    private recentChecks(): Map<LibraryCopy, LibraryCopyCheck> {
        const recent = new Map<LibraryCopy, LibraryCopyCheck>();
        for (const copy of this.data.copies) {
            const check = this.checker.known(this.data.kind, copy);
            if (check) recent.set(copy, check);
        }
        return recent;
    }

    /** The film page's words for the same states. */
    private tags(
        copy: LibraryCopy,
        probe: VodSourceProbeResult
    ): VodSourceRowTag[] {
        if (probe.status === 'unknown') {
            return [
                {
                    id: 'probe',
                    tone: 'warn',
                    labelKey: 'LIBRARY.COPY_NOT_CHECKED',
                },
            ];
        }
        return buildVodSourceTags({
            id: '',
            playlistId: copy.playlistId,
            playlistName: copy.playlistName,
            portalType: copy.stalker ? 'stalker' : 'xtream',
            contentId: copy.xtreamId,
            rawTitle: copy.rawTitle,
            matchConfidence: 'exact',
            isActive: false,
            isPinned: false,
            isTried: false,
            probe,
            playlistStatus: this.choice.knownStatus(copy.playlistId),
        });
    }
}

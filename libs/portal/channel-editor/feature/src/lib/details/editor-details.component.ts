import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    linkedSignal,
    output,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslatePipe } from '@ngx-translate/core';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import { EpgMappingDialogComponent } from '@iptvnator/ui/components';
import { ChannelEditorView } from '../state/channel-editor-view';
import { similarNamesPattern } from '../state/channel-name-traits';
import { ChannelEditorStore } from '../state/channel-editor.store';

/** Everything about the one channel the keyboard or the pointer is on. */
@Component({
    selector: 'app-editor-details',
    imports: [
        MatButtonModule,
        MatIconModule,
        MatSlideToggleModule,
        TranslatePipe,
    ],
    templateUrl: './editor-details.component.html',
    styleUrl: './editor-details.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EditorDetailsComponent {
    private readonly dialog = inject(MatDialog);
    private readonly guide = inject(EpgRuntimeBridgeService);
    protected readonly store = inject(ChannelEditorStore);
    protected readonly view = inject(ChannelEditorView);

    readonly addToFolder = output<void>();

    protected readonly channel = this.view.active;
    protected readonly logo = linkedSignal(() => this.channel()?.logo);
    protected readonly categoryName = computed(
        () =>
            this.store
                .catalog()
                ?.categories.find(({ key }) => key === this.channel()?.category)
                ?.name
    );
    protected readonly isHidden = computed(() => {
        const channel = this.channel();
        return channel ? this.store.isHidden()(channel) : false;
    });
    protected readonly mappingKey = computed(() => {
        const channel = this.channel();
        return channel && this.guide.supportsEpgMapping
            ? (this.store.catalog()?.guideMappingKey(channel) ?? null)
            : null;
    });

    protected setVisible(visible: boolean): void {
        const channel = this.channel();
        if (channel) this.store.setHidden([channel], !visible);
    }

    protected mapGuide(channelKey: string): void {
        EpgMappingDialogComponent.open(this.dialog, {
            channelKey,
            channelName: this.channel()?.name ?? channelKey,
            playlistId: this.store.catalog()?.sourceId,
        });
    }

    protected findSimilar(name: string): void {
        this.view.search(similarNamesPattern(name));
    }
}

import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
    output,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { formatStreamQuality } from '@iptvnator/portal/shared/util';
import type { VodSourceField } from '@iptvnator/shared/interfaces';

/**
 * The button beside Play when its playlist lists the film more than once:
 * the quality Play starts and the number of versions. It leads to the list
 * of copies on the page.
 */
@Component({
    selector: 'app-vod-versions-button',
    imports: [TranslatePipe],
    template: `
        <button type="button" class="versions" (click)="pressed.emit()">
            @if (label(); as quality) {
                <span class="versions__quality">{{ quality }}</span>
            }
            <span class="versions__count">{{
                'PORTALS.MULTI_SOURCE.VERSIONS' | translate: { count: count() }
            }}</span>
        </button>
    `,
    styleUrl: './vod-versions-button.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VodVersionsButtonComponent {
    /** The quality of the copy Play starts, when known. */
    readonly quality = input<VodSourceField | undefined>();
    readonly count = input.required<number>();

    readonly pressed = output<void>();

    /** "4K", with `~` before a quality guessed from the title. */
    readonly label = computed(() => {
        const field = this.quality();
        const label = formatStreamQuality(field?.value, null);
        return label && field?.provenance === 'parsed' ? `~${label}` : label;
    });
}

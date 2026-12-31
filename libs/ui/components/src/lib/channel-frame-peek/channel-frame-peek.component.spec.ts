import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import {
    ChannelFramesService,
    ParentalLockService,
    SettingsStore,
} from '@iptvnator/services';
import {
    CHANNEL_FRAME_PEEK,
    ChannelFramePeekComponent,
} from './channel-frame-peek.component';

@Component({
    template: `<div class="row">
        <app-channel-frame-peek name="Sport 1" [playlistId]="rowSource" />
    </div>`,
    imports: [ChannelFramePeekComponent],
})
class RowComponent {
    rowSource: string | null = null;
}

describe('ChannelFramePeekComponent', () => {
    const lab = signal(true);
    const frame = {
        key: 'pl-1::sport 1',
        playlistId: 'pl-1',
        url: 'blob:frame-1',
        capturedAt: Date.now(),
        score: 10,
        bytes: 10,
    };
    const frames = { frameFor: vi.fn(() => frame) };

    const render = (peek: boolean, rowSource: string | null = null) => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                { provide: ChannelFramesService, useValue: frames },
                {
                    provide: SettingsStore,
                    useValue: { channelFramesLab: lab },
                },
                {
                    provide: ParentalLockService,
                    useValue: { active: signal(false) },
                },
                ...(peek
                    ? [
                          {
                              provide: CHANNEL_FRAME_PEEK,
                              useValue: { playlistId: () => 'pl-1' },
                          },
                      ]
                    : []),
            ],
        });
        const fixture = TestBed.createComponent(RowComponent);
        fixture.componentInstance.rowSource = rowSource;
        fixture.detectChanges();
        return fixture;
    };

    const hover = async (fixture: ReturnType<typeof render>) => {
        const row = fixture.nativeElement.querySelector('.row') as HTMLElement;
        row.dispatchEvent(new Event('pointerenter'));
        vi.advanceTimersByTime(300);
        fixture.detectChanges();
        return fixture.nativeElement.querySelector(
            '[data-test-id="channel-frame-peek"]'
        ) as HTMLElement | null;
    };

    beforeEach(() => {
        vi.useFakeTimers();
        lab.set(true);
        frames.frameFor.mockClear();
    });
    afterEach(() => vi.useRealTimers());

    it('shows the kept frame beside a hovered row in a list that asks for it', async () => {
        const fixture = render(true);
        const card = await hover(fixture);
        expect(card?.querySelector('img')?.getAttribute('src')).toBe(
            'blob:frame-1'
        );
        expect(frames.frameFor).toHaveBeenCalledWith('pl-1', 'Sport 1');
        fixture.nativeElement
            .querySelector('.row')
            .dispatchEvent(new Event('pointerleave'));
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="channel-frame-peek"]'
            )
        ).toBeNull();
    });

    it('stays away from ordinary lists and while the lab is off', async () => {
        expect(await hover(render(false))).toBeNull();
        TestBed.resetTestingModule();
        lab.set(false);
        expect(await hover(render(true))).toBeNull();
    });

    it("looks the frame up in the row's own source when it names one", async () => {
        await hover(render(true, 'pl-2'));
        expect(frames.frameFor).toHaveBeenCalledWith('pl-2', 'Sport 1');
    });
});

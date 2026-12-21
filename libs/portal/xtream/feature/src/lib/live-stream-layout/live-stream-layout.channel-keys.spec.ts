import { TestBed } from '@angular/core/testing';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { setupLiveStreamLayoutNativeFixture } from './live-stream-layout-native.test-fixture';
import { sampleChannel } from './live-stream-layout-stubs.spec-data';

describe('Xtream live channel keys', () => {
    const {
        emptyList,
        portalPlayer,
        publishExternalSession,
        restoreElectron,
        xtreamStore,
    } = setupLiveStreamLayoutNativeFixture();
    const channels = [1, 2, 3].map((position) => ({
        ...sampleChannel,
        xtream_id: 100 + position,
        name: `Channel ${100 + position}`,
        category_id: 1,
    }));

    afterEach(restoreElectron);

    function watching(position: number) {
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        const component = fixture.componentInstance;
        emptyList.set(channels);
        xtreamStore.selectedItem.set(channels[position]);
        component.playLive(channels[position], true, channels);
        fixture.detectChanges();
        return { fixture, component };
    }

    function pressKey(key: string, target: Element = document.body) {
        const event = new KeyboardEvent('keydown', {
            key,
            bubbles: true,
            cancelable: true,
        });
        target.dispatchEvent(event);
        return event;
    }

    it.each([
        ['PageUp', 0],
        ['PageDown', 2],
    ])('switches from the middle channel with %s', (key, expected) => {
        const { component } = watching(1);
        const play = jest.spyOn(component, 'playLive');

        const event = pressKey(key);

        expect(event.defaultPrevented).toBe(true);
        expect(play).toHaveBeenCalledTimes(1);
        expect(play.mock.calls[0][0].xtream_id).toBe(
            channels[expected].xtream_id
        );
    });

    it('wraps around at the end of the list', () => {
        const { component } = watching(2);
        const play = jest.spyOn(component, 'playLive');

        pressKey('PageDown');

        expect(play.mock.calls[0][0].xtream_id).toBe(channels[0].xtream_id);
    });

    it('consumes PageDown without jumping to another channel when the current one disappears', () => {
        const { component } = watching(1);
        emptyList.set([channels[0], channels[2]]);
        const play = jest.spyOn(component, 'playLive');

        expect(pressKey('PageDown').defaultPrevented).toBe(true);
        expect(play).not.toHaveBeenCalled();
    });

    it.each(['launching', 'playing'] as const)(
        'does not reopen the only channel while the external player is %s',
        (status) => {
            const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
            const component = fixture.componentInstance;
            const channel = channels[0];
            emptyList.set([channel]);
            portalPlayer.isEmbeddedPlayer.set(false);
            fixture.detectChanges();
            if (status === 'launching')
                xtreamStore.openPlayer.mockImplementationOnce(
                    () => new Promise(() => undefined)
                );
            component.playLive(channel, true, [channel]);
            publishExternalSession({
                id: 'synthetic-only-channel',
                player: 'mpv',
                status,
                mediaLoaded: status === 'playing',
                canClose: true,
                title: channel.name,
                streamUrl: component.activeStreamUrl(),
                startedAt: '2026-04-04T10:00:00Z',
                updatedAt: '2026-04-04T10:00:00Z',
            });
            fixture.detectChanges();

            expect(pressKey('PageUp').defaultPrevented).toBe(true);
            expect(xtreamStore.openPlayer).toHaveBeenCalledTimes(1);
        }
    );

    it('leaves PageDown to the browser while no channel is selected', () => {
        xtreamStore.selectedItem.set(null);
        emptyList.set(channels);
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        fixture.detectChanges();
        const play = jest.spyOn(fixture.componentInstance, 'playLive');

        const event = pressKey('PageDown');

        expect(event.defaultPrevented).toBe(false);
        expect(play).not.toHaveBeenCalled();
    });

    it('leaves the key to the programme guide while it is open', () => {
        const { fixture, component } = watching(1);
        component.guide.open();
        fixture.detectChanges();
        const play = jest.spyOn(component, 'playLive');

        pressKey('PageDown');

        expect(play).not.toHaveBeenCalled();
    });

    it('does not switch channels from a text field', () => {
        const { component } = watching(1);
        const play = jest.spyOn(component, 'playLive');
        const input = document.createElement('input');
        document.body.appendChild(input);

        const event = pressKey('PageDown', input);

        expect(event.defaultPrevented).toBe(false);
        expect(play).not.toHaveBeenCalled();
        input.remove();
    });
});

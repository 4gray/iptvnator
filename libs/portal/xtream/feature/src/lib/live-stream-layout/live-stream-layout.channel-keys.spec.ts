import { TestBed } from '@angular/core/testing';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { setupLiveStreamLayoutNativeFixture } from './live-stream-layout-native.test-fixture';
import { sampleChannel } from './live-stream-layout-stubs.spec-data';

describe('Xtream live channel keys', () => {
    const { emptyList, restoreElectron, xtreamStore } =
        setupLiveStreamLayoutNativeFixture();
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

    it('takes the key but stays when the channel left the list', () => {
        const { component } = watching(1);
        component.playLive({ ...channels[1], xtream_id: 999 }, true, channels);
        xtreamStore.selectedItem.set({ ...channels[1], xtream_id: 999 });
        const play = jest.spyOn(component, 'playLive');

        const event = pressKey('PageDown');

        expect(event.defaultPrevented).toBe(true);
        expect(play).not.toHaveBeenCalled();
    });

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

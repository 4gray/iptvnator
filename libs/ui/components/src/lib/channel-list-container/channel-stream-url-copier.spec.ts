import { TestBed } from '@angular/core/testing';
import { NotificationService } from '@iptvnator/services/notifications';
import { ChannelStreamUrlCopier } from './channel-stream-url-copier';

describe('ChannelStreamUrlCopier', () => {
    const notifications = { success: vi.fn(), error: vi.fn() };
    const writeText = vi.fn();
    let copier: ChannelStreamUrlCopier;

    beforeEach(() => {
        notifications.success.mockClear();
        notifications.error.mockClear();
        writeText.mockReset().mockResolvedValue(undefined);
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText },
        });
        TestBed.configureTestingModule({
            providers: [
                { provide: NotificationService, useValue: notifications },
            ],
        });
        copier = TestBed.inject(ChannelStreamUrlCopier);
    });

    it('copies an address a source resolves later and confirms it', async () => {
        await copier.copy(
            Promise.resolve(' http://portal.example.test/live/1.m3u8 ')
        );

        expect(writeText).toHaveBeenCalledWith(
            'http://portal.example.test/live/1.m3u8'
        );
        expect(notifications.success).toHaveBeenCalledWith(
            'PORTALS.STREAM_URL_COPIED'
        );
    });

    it.each([
        ['no address', () => undefined],
        [
            'a failed lookup',
            () => Promise.reject<string>(new Error('portal is down')),
        ],
    ])('reports %s instead of copying', async (_name, url) => {
        await copier.copy(url());

        expect(writeText).not.toHaveBeenCalled();
        expect(notifications.error).toHaveBeenCalledWith(
            'DOWNLOADS.URL_COPY_FAILED'
        );
    });
});

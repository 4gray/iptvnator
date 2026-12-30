import { provideHttpClient } from '@angular/common/http';
import {
    HttpTestingController,
    provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { SettingsAppVersionService } from './settings-app-version.service';

const LIST_URL = 'https://api.github.com/repos/4gray/iptvnator/releases';
const LATEST_URL = `${LIST_URL}/latest`;
const KILL_SWITCH_KEY = 'app-version:latest-release';
const TEN_MINUTES_MS = 10 * 60 * 1000;

describe('SettingsAppVersionService', () => {
    let service: SettingsAppVersionService;
    let http: HttpTestingController;
    let now: number;

    /** Subscribes like one Settings open; the result fills in on answer. */
    const open = () => {
        const result: { version?: string; failed: boolean } = { failed: false };
        service.getAppVersion().subscribe({
            next: (version) => (result.version = version),
            error: () => (result.failed = true),
        });
        return result;
    };

    beforeEach(() => {
        now = Date.UTC(2026, 0, 1);
        vi.spyOn(Date, 'now').mockImplementation(() => now);
        TestBed.configureTestingModule({
            providers: [provideHttpClient(), provideHttpClientTesting()],
        });
        service = TestBed.inject(SettingsAppVersionService);
        http = TestBed.inject(HttpTestingController);
    });

    afterEach(() => {
        localStorage.removeItem(KILL_SWITCH_KEY);
        vi.restoreAllMocks();
        http.verify();
    });

    it('shows the name of the latest release', () => {
        const result = open();
        http.expectOne(LATEST_URL).flush({
            name: 'Release v1.2.0',
            tag_name: 'v1.2.0',
        });

        expect(result.version).toBe('Release v1.2.0');
    });

    it.each([null, ''])('shows the tag when the name is %j', (name) => {
        const result = open();
        http.expectOne(LATEST_URL).flush({ name, tag_name: 'v1.2.0' });

        expect(result.version).toBe('v1.2.0');
    });

    it.each(['v1.3.0-beta.1', 'Release v1.3.0 RC', 'v1.3.0-7'])(
        'gives no version for the pre-release %s and asks again',
        (name) => {
            const result = open();
            http.expectOne(LATEST_URL).flush({ name, tag_name: 'v1.3.0' });

            expect(result).toEqual({ failed: true });

            open();
            http.expectOne(LATEST_URL);
        }
    );

    it('sends one request for five opens within 10 minutes', () => {
        open();
        http.expectOne(LATEST_URL).flush({
            name: 'v1.2.0',
            tag_name: 'v1.2.0',
        });

        now += TEN_MINUTES_MS - 1;
        const reopened = [open(), open(), open(), open()];

        http.expectNone(LATEST_URL);
        expect(reopened.map(({ version }) => version)).toEqual(
            Array(4).fill('v1.2.0')
        );
    });

    it('asks again once 10 minutes have passed', () => {
        open();
        http.expectOne(LATEST_URL).flush({
            name: 'v1.2.0',
            tag_name: 'v1.2.0',
        });

        now += TEN_MINUTES_MS;
        const result = open();
        http.expectOne(LATEST_URL).flush({
            name: 'v1.3.0',
            tag_name: 'v1.3.0',
        });

        expect(result.version).toBe('v1.3.0');
    });

    it('does not cache a failed request', () => {
        const failed = open();
        http.expectOne(LATEST_URL).flush('rate limit exceeded', {
            status: 403,
            statusText: 'Forbidden',
        });
        expect(failed).toEqual({ failed: true });

        const retried = open();
        http.expectOne(LATEST_URL).flush({
            name: 'v1.2.0',
            tag_name: 'v1.2.0',
        });
        expect(retried.version).toBe('v1.2.0');
    });

    it('reads the release list on every open when switched back', () => {
        localStorage.setItem(KILL_SWITCH_KEY, 'off');
        const releases = [
            { name: 'v1.3.0-beta.1', created_at: '2026-01-03T00:00:00Z' },
            { name: 'v1.1.0', created_at: '2026-01-01T00:00:00Z' },
            { name: 'v1.2.0', created_at: '2026-01-02T00:00:00Z' },
        ];

        for (let i = 0; i < 2; i += 1) {
            const result = open();
            http.expectOne(LIST_URL).flush(releases);
            expect(result.version).toBe('v1.2.0');
        }
    });

    it('still checks when localStorage cannot be read', () => {
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('storage is blocked');
        });

        open();
        http.expectOne(LATEST_URL);
    });
});

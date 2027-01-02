import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { AudioRelay } from '@iptvnator/services/audio-relay';
import { firstValueFrom } from 'rxjs';
import { getRuntimeBackendUrl } from './runtime-config';

/** The web version's client of the server's `/stream/audio` routes. */
@Injectable({ providedIn: 'root' })
export class PwaAudioRelay implements AudioRelay {
    private readonly http = inject(HttpClient);
    private status: Promise<boolean> | null = null;

    private get backend(): string {
        return getRuntimeBackendUrl().replace(/\/+$/, '');
    }

    isAvailable(): Promise<boolean> {
        // A server without the route (an older one) answers 404: unavailable.
        return (this.status ??= firstValueFrom(
            this.http.get<{ available?: boolean }>(
                `${this.backend}/stream/audio/status`,
                { timeout: 10_000 }
            )
        ).then(
            (body) => body?.available === true,
            () => {
                this.status = null;
                return false;
            }
        ));
    }

    async open(streamUrl: string): Promise<string> {
        const backend = this.backend;
        const { targetId } = await firstValueFrom(
            this.http.post<{ targetId: string }>(
                `${backend}/provider-targets`,
                { url: streamUrl },
                { timeout: 30_000 }
            )
        );
        const { ticket } = await firstValueFrom(
            this.http.post<{ ticket: string }>(
                `${backend}/stream/audio/tickets`,
                { targetId },
                { timeout: 30_000 }
            )
        );
        return `${backend}/stream/audio/play/${encodeURIComponent(ticket)}`;
    }
}

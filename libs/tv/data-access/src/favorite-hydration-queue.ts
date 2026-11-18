type Work = (signal: AbortSignal, refresh: boolean) => Promise<void>;
type Pending = {
    work: Work;
    refresh: boolean;
    resolve: (value: boolean) => void;
    reject: (failure: unknown) => void;
};

/** Membership polls replace waiting work without restarting an active playlist batch. */
export class FavoriteHydrationQueue {
    private active?: AbortController;
    private pending?: Pending;
    private scope?: string;

    run(scope: string, work: Work, refresh = false): Promise<boolean> {
        this.setScope(scope);
        return new Promise((resolve, reject) => {
            refresh ||= this.pending?.refresh ?? false;
            this.pending?.resolve(false);
            this.pending = { work, refresh, resolve, reject };
            if (!this.active) void this.drain();
        });
    }

    setScope(scope: string) {
        if (this.scope === scope) return;
        this.cancel();
        this.scope = scope;
    }

    cancel() {
        this.active?.abort();
        this.active = undefined;
        this.pending?.resolve(false);
        this.pending = undefined;
    }

    private async drain() {
        const controller = new AbortController();
        this.active = controller;
        while (!controller.signal.aborted && this.pending) {
            const pending = this.pending;
            this.pending = undefined;
            try {
                await pending.work(controller.signal, pending.refresh);
                pending.resolve(true);
            } catch (failure) {
                pending.reject(failure);
            }
        }
        if (this.active === controller) this.active = undefined;
    }
}

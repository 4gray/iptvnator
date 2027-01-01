/**
 * The backend request a viewer asked for: a setup or a discovery. Periodic
 * health checks are not one, so Back never cancels them.
 */
export class BackendSetup {
    private job?: AbortController;
    private committing = false;
    begin(job?: AbortController) {
        this.job = job;
        this.committing = false;
    }
    /** Verified settings are queued to storage: too late to cancel. */
    commit(job: AbortController) {
        if (this.job === job) this.committing = true;
    }
    end(job: AbortController) {
        if (this.job === job) this.begin();
    }
    get active() {
        return !!this.job && !this.job.signal.aborted;
    }
    get cancellable() {
        return this.active && !this.committing;
    }
}

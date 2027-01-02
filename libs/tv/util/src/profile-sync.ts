export interface ProfileSyncGrant {
    url: string;
    instanceId: string;
    generation: string;
    ownerBinding: string;
    choice: 'all' | 'local';
    verified: boolean;
}
export interface ProfileSyncPreferences {
    appliedGeneration?: string;
    favorites?: 'local' | 'shared';
    activity?: 'local' | 'server' | 'write';
    history?: 'local' | 'server' | 'write';
}

/** Separate opt-in for preparing unprotected profile resume pages before choice. */
export interface ResumePrefetchGrant {
    url: string;
    instanceId: string;
    ownerBinding: string;
    grantGeneration: string;
    generation: string;
}

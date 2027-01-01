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

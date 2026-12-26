// Dynamic-import target for `WorkspaceShellStalkerCatalogSyncService`: the
// crawl and the Stalker request layer load only for a source that uses them.
export {
    resolveStalkerWithheldCategoryIds,
    runDueStalkerCatalogChecks,
    StalkerCatalogChecksService,
    StalkerCatalogSyncService,
} from '@iptvnator/portal/stalker/data-access';
export { StalkerStore } from '@iptvnator/portal/stalker/data-access/store';

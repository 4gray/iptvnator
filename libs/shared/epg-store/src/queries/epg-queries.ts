import {
    type ElectronBridgeEpgLookupOptions,
    type EpgChannelMetadata,
    type ElectronBridgeEpgChannelListResult,
} from '@iptvnator/shared/interfaces';
import { type EpgReadOptions } from './read-context';
import {
    indexEpgChannelCandidates,
    resolveEpgChannelCandidate,
} from './epg-channel-candidate-index.util';
import { selectChannelMetadataCandidates } from './channel-candidates';
import { normalizeSourceUrls } from './read-scope';
import * as schema from '@iptvnator/shared/database/schema';
import { getChannelPrograms } from './channel-schedule';
import { getCurrentProgramsBatch } from './current-programs';

/** Shared guide reads. The host chooses the active guide and owns access checks. */
export class EpgQueries {
    constructor(private readonly context: EpgReadOptions) {}

    getChannelPrograms(
        channelId: string,
        options?: ElectronBridgeEpgLookupOptions
    ) {
        return getChannelPrograms(this.context, channelId, options);
    }

    getCurrentProgramsBatch(
        channelIds: string[],
        options?: { sourceUrls?: string[]; nowMs?: number },
        onFailure: 'partial' | 'throw' = 'partial'
    ) {
        return getCurrentProgramsBatch(
            this.context,
            channelIds,
            options,
            onFailure
        );
    }

    async getAllChannels(): Promise<ElectronBridgeEpgChannelListResult> {
        try {
            const db = await this.context.getDb();
            const channels = await db
                .select({
                    id: schema.epgChannels.id,
                    displayName: schema.epgChannels.displayName,
                })
                .from(schema.epgChannels)
                .orderBy(schema.epgChannels.displayName);
            const aliases = await db
                .select({
                    id: schema.epgChannelNames.channelId,
                    displayName: schema.epgChannelNames.displayName,
                })
                .from(schema.epgChannelNames)
                .orderBy(schema.epgChannelNames.displayName);
            const namesById = new Map<string, Set<string>>();
            for (const channel of [...channels, ...aliases]) {
                const names = namesById.get(channel.id) ?? new Set<string>();
                names.add(channel.displayName);
                namesById.set(channel.id, names);
            }
            const indexedChannels = [...namesById].flatMap(([id, names]) =>
                [...names].map((displayName) => ({ id, displayName }))
            );
            indexedChannels.sort(
                (left, right) =>
                    left.displayName.localeCompare(right.displayName) ||
                    left.id.localeCompare(right.id)
            );

            return { channels: indexedChannels, programs: [] };
        } catch (error) {
            this.context.logger?.error(
                this.context.loggerLabel ?? '[EPG]',
                'Error getting all channels:',
                error
            );
            return { channels: [], programs: [] };
        }
    }

    /**
     * Resolve channel lookup keys to XMLTV channel metadata. Throws on a
     * database failure so callers that must tell "no match" apart from "could
     * not look up" (the guide's coverage read) can fail open.
     */
    async resolveChannelMetadata(
        channelIds: string[],
        options: { sourceUrls?: string[] } = {}
    ): Promise<Record<string, EpgChannelMetadata | null>> {
        const normalizedChannelIds =
            this.normalizeChannelLookupKeys(channelIds);

        if (normalizedChannelIds.length === 0) {
            return {};
        }

        const db = await this.context.getDb();
        const sourceUrls = normalizeSourceUrls(options.sourceUrls);
        const candidates = await selectChannelMetadataCandidates(
            db,
            normalizedChannelIds,
            sourceUrls
        );
        let index = indexEpgChannelCandidates(candidates);
        if (sourceUrls.length > 0) {
            const missingChannelIds = normalizedChannelIds.filter(
                (channelId) => !resolveEpgChannelCandidate(index, channelId)
            );
            if (missingChannelIds.length > 0) {
                index = indexEpgChannelCandidates([
                    ...candidates,
                    ...(await selectChannelMetadataCandidates(
                        db,
                        missingChannelIds,
                        sourceUrls,
                        { legacyOnly: true }
                    )),
                ]);
            }
        }

        return Object.fromEntries(
            normalizedChannelIds.map((channelId) => {
                const match = resolveEpgChannelCandidate(index, channelId);
                if (!match) return [channelId, null];
                const { id, displayName, iconUrl } = match;
                return [channelId, { id, displayName, iconUrl }];
            })
        );
    }

    /** Fail-soft variant of `resolveChannelMetadata`: a failure logs and answers `{}`. */
    async getChannelMetadata(
        channelIds: string[],
        options: { sourceUrls?: string[] } = {}
    ): Promise<Record<string, EpgChannelMetadata | null>> {
        try {
            return await this.resolveChannelMetadata(channelIds, options);
        } catch (error) {
            this.context.logger?.error(
                this.context.loggerLabel ?? '[EPG]',
                'Error getting channel metadata:',
                error
            );
            return {};
        }
    }

    private normalizeChannelLookupKeys(channelIds: string[]): string[] {
        return Array.from(
            new Set(
                channelIds
                    .map((channelId) => channelId.trim())
                    .filter((channelId) => channelId.length > 0)
            )
        );
    }
}

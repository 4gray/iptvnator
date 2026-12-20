import { TmdbApiClient, isTmdbNotFound } from './tmdb-api-client';
import { TmdbClientCache, TmdbClientRuntime } from './tmdb-client-contracts';
import { TMDB_DETAILS_CACHE_TTL_MS } from './tmdb-config';
import { TmdbPersonDetails } from './tmdb.types';

/** Shared, opt-in person/combined-credits lookup with sanitized failures. */
export class TmdbPersonClient {
    constructor(
        private readonly runtime: TmdbClientRuntime,
        private readonly api: TmdbApiClient,
        private readonly cache: TmdbClientCache,
        private readonly report: (message: string) => void = () => undefined
    ) {}
    /**
     * Person with combined credits, in the app language unless `language`
     * names another TMDB language ("ru-RU"); cached per language. `rethrow`
     * lets a failed request (anything but a 404) reach the caller.
     */
    async getPersonDetails(
        personId: number,
        language?: string,
        rethrow = false
    ): Promise<TmdbPersonDetails | null> {
        if (
            !this.runtime.isEnabled() ||
            !Number.isInteger(personId) ||
            personId <= 0
        )
            return null;
        try {
            const requestLanguage = language || this.runtime.language();
            const lookupKey = `person:${personId}`;
            const cached = await this.cache.get(
                'person',
                lookupKey,
                requestLanguage
            );
            if (
                this.cache.isFresh(cached, TMDB_DETAILS_CACHE_TTL_MS) &&
                cached?.payload
            ) {
                try {
                    return JSON.parse(cached.payload) as TmdbPersonDetails;
                } catch {
                    /* Refetch corrupt cache rows. */
                }
            }
            const person = await this.api.getPersonDetails(
                personId,
                requestLanguage,
                this.runtime.apiKey()
            );
            await this.cache.set({
                mediaType: 'person',
                lookupKey,
                language: requestLanguage,
                tmdbId: personId,
                payload: JSON.stringify(person),
            });
            return person;
        } catch (error) {
            this.report('TMDB person enrichment failed.');
            if (rethrow && !isTmdbNotFound(error)) throw error;
            return null;
        }
    }
}

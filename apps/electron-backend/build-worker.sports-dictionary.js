const path = require('path');

/**
 * The Sports team dictionary is 3.7 MB of source. Inside the database worker
 * bundle every worker start read and scanned it, although only the sports
 * guide uses it. It is built as a file of its own beside the workers, and
 * `sports/match.ts` requires it on first use.
 */
const SPORTS_TEAM_DICTIONARY_FILE = 'sports-team-dictionary.js';

const sportsTeamDictionaryEntry = path.join(
    __dirname,
    'src/app/database/operations/sports/team-dictionary.data.ts'
);

/** Keeps the dictionary module out of a worker bundle. */
const externalSportsTeamDictionary = {
    name: 'external-sports-team-dictionary',
    setup(build) {
        build.onResolve({ filter: /[\\/]team-dictionary\.data$/ }, () => ({
            path: `./${SPORTS_TEAM_DICTIONARY_FILE}`,
            external: true,
        }));
    },
};

/** esbuild options for the dictionary file in a workers directory. */
function sportsTeamDictionaryBuild(workersDir, minify) {
    return {
        entryPoints: [sportsTeamDictionaryEntry],
        platform: 'node',
        target: 'node18',
        format: 'cjs',
        outfile: path.join(workersDir, SPORTS_TEAM_DICTIONARY_FILE),
        // The names stay as written: escaped to ASCII the file is 6 MB.
        charset: 'utf8',
        minify,
    };
}

module.exports = {
    SPORTS_TEAM_DICTIONARY_FILE,
    externalSportsTeamDictionary,
    sportsTeamDictionaryBuild,
};

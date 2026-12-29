/**
 * The words providers use for a language in titles and category names.
 *
 * Tags are not ISO codes: "UK" is Britain (ISO `uk` is Ukrainian), "GR" is
 * Greek, "SW" is Swedish at one provider and nothing at another. So every
 * tag is listed, and a tag with several meanings is resolved per source by
 * the categories it is used in (`createCatalogLabelReader`).
 */

/** Groups providers name in place of one language; not ISO codes. */
export const MULTI_LANGUAGE = 'mul';
export const NORDIC_LANGUAGES = 'nordic';
export const INDIAN_LANGUAGES = 'indian';

/** `code TAG TAG,code TAG` → tag to code. */
function lookup(table: string): ReadonlyMap<string, string> {
    return new Map(
        ([] as (readonly [string, string])[]).concat(
            ...table.split(',').map((line) => {
                const [code, ...tags] = line.trim().split(' ');
                return tags.map((tag) => [tag, code] as const);
            })
        )
    );
}

/** Tags with one meaning wherever they were seen. */
export const LANGUAGE_TAGS = /* @__PURE__ */ lookup(
    'en EN ENG US USA UK GB AU NZ,de DE GER DEU,fr FR FRA FRE QC QFR,' +
        'es ES ESP SPA MX LAT LATAM LATINO,pt PT POR BR,it IT ITA,nl NL NLD DUT,' +
        'pl PL POL,ru RU RUS РУ РУС,uk UA UKR УА УКР,tr TR TUR,ar ARA MA EG SY LB KW SA IQ,' +
        'el GR GRE,sq ALB SQ,sv SE SWE,da DK DAN,no NO NOR,fi FI FIN,is IS,' +
        'cs CZ CZE,sk SK SVK,hu HU HUN,ro RO ROM,bg BG BUL,mk MK,mt MT,' +
        'sh EXYU EX-YU YU,sr SRB RS,hr HR CRO,sl SI SLO,bs BIH,' +
        'he IL HEB ISR,fa IR PER,ku KU KU-S KU-B KRD,ur PK,bn BN,' +
        'hi HINDI HIN BL,ja JP JPN,ko KO KR KOR,zh CN CHN,th TH THA,vi VN VIE,' +
        'id INDO,tl PH,ms MY,so SOM,lt LT,lv LV,et EE,az AZE AZ,hy ARM,ka GEO,' +
        `kk KZ KAZ,${MULTI_LANGUAGE} MULTI MUL MULTI-LANG,` +
        `${INDIAN_LANGUAGES} IN IND SIN`
);

/**
 * Tags with several meanings. The first is taken when the categories say
 * nothing; `?` in its place leaves the tag unread.
 */
export const AMBIGUOUS_TAGS: ReadonlyMap<string, readonly string[]> =
    /* @__PURE__ */ new Map([
        ['AR', ['ar', 'es']],
        ['AL', ['sq']],
        ['LA', ['es']],
        ['GE', ['?', 'de', 'ka']],
        ['CH', ['?', 'zh', 'de', 'fr']],
        ['AT', ['?', 'de']],
        ['SW', ['?', 'sv', 'sw', 'de']],
        ['SC', ['?', NORDIC_LANGUAGES]],
        ['SO', ['?', 'so']],
        ['ID', ['?', 'id']],
        ['AM', ['?', 'hy', 'am']],
        ['CA', ['?', 'en', 'fr', 'ca']],
        ['BE', ['?', 'nl', 'fr', 'be']],
        ['TA', ['?', 'ta']],
        ['TE', ['?', 'te']],
        ['ML', ['?', 'ml']],
        ['HI', ['?', 'hi']],
        ['PA', ['?', 'pa']],
    ]);

/** "IN-KN": the part after the country, where providers agree on it. */
export const INDIAN_PARTS = /* @__PURE__ */ lookup(
    'hi HI,ta TA,te TE,ml ML,kn KN,bn BN,pa PA PB,mr MR,gu GU,en EN'
);

const INDIAN_CODES: ReadonlySet<string> = /* @__PURE__ */ new Set([
    INDIAN_LANGUAGES,
    'hi',
    'ta',
    'te',
    'ml',
    'kn',
    'bn',
    'pa',
    'mr',
    'gu',
]);

export function isIndianLanguage(code: string | null): boolean {
    return code !== null && INDIAN_CODES.has(code);
}

/** Original sound of one language with subtitles in another, in one tag. */
export const SUBTITLED_TAGS: ReadonlyMap<string, readonly [string, string]> =
    /* @__PURE__ */ new Map([
        ['EAR', ['en', 'ar'] as const],
        ['TAR', ['tr', 'ar'] as const],
    ]);

/**
 * Services, shelves and sound formats in front of a name. They say nothing
 * about the language, and a card is easier to read without them.
 */
export const SERVICE_TAGS: ReadonlySet<string> = /* @__PURE__ */ new Set(
    (
        'NF A+ D+ P+ PRMT AMZ AMZN HBO MAX OSN TOP ALL VIP VOD SRS NEW NEU DV DO ' +
        'HDR UNV MRVL DSC+ NICK SKY PCOK DWA'
    ).split(' ')
);

/** Whole words of category names that name a language or its country. */
export const CATEGORY_WORDS = /* @__PURE__ */ lookup(
    'en english englisch,de german deutsch deutsche germany deutschland,' +
        'fr french français francais france franch québec quebec,' +
        'es spanish spain españa español latino películas peliculas,' +
        'pt portuguese portugal brazil brasil filmes legendados legendadas dublados,' +
        'it italian italy italia italiano,nl dutch netherlands nederland,' +
        'pl polish poland polska polskie,ru russian russia русские русский,' +
        'uk ukrainian ukraine українські,tr turkish turkey turk türk تركية تركي,' +
        'ar arabic arab عربي عربية العربية مغربية مصرية مصري egy خليجية خليجي شاهد,' +
        'el greek greece,sq albanian albania shqip,ro romanian romania,' +
        'bg bulgarian bulgaria,hu hungarian hungary magyar,sv swedish sweden,' +
        'no norwegian norway,da danish denmark dansk,fi finnish finland suomi,' +
        'is icelandic iceland íslands,cs czech,sk slovak slovakia,' +
        'sr serbian serbia,hr croatian croatia,mk macedonian macedonia,' +
        'mt malta maltese,sh exyu yugoslavia,fa persian iran farsi,' +
        'ku kurdish kurdistan sorani badini,he hebrew israel,' +
        'hi hindi bollywood,ta tamil,te telugu,ml malayalam,kn kannada,' +
        'bn bengali bangla,pa punjabi,mr marathi,gu gujarati,' +
        `${INDIAN_LANGUAGES} indian india هندية هندي,` +
        'ur pakistan pakistani urdu,ja japanese japan,ko korean korea كورية,' +
        'zh chinese china,th thai thailand,vi vietnamese vietnam,' +
        'id indonesian indonesia,tl filipino philippines tagalog,' +
        'ms malaysia malay,so somali somalia,' +
        `${NORDIC_LANGUAGES} nordic scandinavia scandinavian`
);

/** Shelves in front of the language: "VOD | EN - ACTION". */
export const CATEGORY_SHELVES: ReadonlySet<string> = /* @__PURE__ */ new Set([
    'VOD',
    'SRS',
    'SERIES',
    'SERIE',
    'MOVIE',
    'MOVIES',
    'FILM',
    'FILMS',
    'ALL',
    'NEW',
    'TOP',
    '4K',
    '8K',
    'UHD',
    'FHD',
    'HD',
]);

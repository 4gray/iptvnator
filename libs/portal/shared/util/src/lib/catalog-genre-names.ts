import type { CatalogGenreKey } from './catalog-genres';

/**
 * Whole names per genre, after `normalizeGenreName`, separated by `|`.
 * English, German, French, Spanish, Italian, Portuguese, Dutch, Polish,
 * Turkish, Greek and Arabic spellings. Slavic names go through
 * `CATALOG_GENRE_STEMS` because of their many endings.
 */
export const CATALOG_GENRE_NAMES: Record<CatalogGenreKey, string> = {
    action:
        'action|actionfilm|aktion|accion|azione|acao|akcja|aksiyon|' +
        'aksiyon filmi|δρασης|δραση|اكشن|حركة|martial arts|kung fu',
    adventure:
        'adventure|abenteuer|aventure|aventura|aventuras|avventura|' +
        'avontuur|przygodowy|przygoda|macera|περιπετεια|مغامرة|' +
        'مغامرات',
    animation:
        'animation|animated|anime|cartoon|cartoons|zeichentrick|' +
        'animacion|animazione|animacao|animatie|animowany|animowane|' +
        'animasyon|κινουμενα σχεδια|رسوم متحركة|انمي|kids animation',
    comedy:
        'comedy|comedies|komodie|comedie|comedia|commedia|komedie|' +
        'komedia|komedi|κωμωδια|كوميديا|كوميدي|sitcom|stand up|' +
        'standup|humor|humour|humorist|humourist',
    crime:
        'crime|krimi|kriminal|policier|crimen|policiaco|poliziesco|' +
        'criminal|misdaad|kryminal|kryminalny|suc|αστυνομικη|جريمة|' +
        'gangster',
    documentary:
        'documentary|documentaries|docu|dokumentation|' +
        'dokumentarfilm|dokumentar|documentaire|documental|' +
        'documentario|documentaria|dokumentalny|belgesel|' +
        'ντοκιμαντερ|وثائقي|docuseries|nature|science|' +
        'popular science',
    drama: 'drama|dramas|drame|dramma|dramat|dram|δραμα|دراما',
    family:
        'family|familie|familienfilm|familial|familia|famiglia|' +
        'familiar|familijny|aile|kids|children|kinder|kinderfilm|' +
        'enfants|jeunesse|infantil|ninos|bambini|dzieci|cocuk|' +
        'cocuklar|οικογενειακη|παιδικα|عائلي|أطفال|اطفال',
    fantasy:
        'fantasy|fantastique|fantasia|fantastico|fantastik|fantazi|' +
        'φαντασιας|φαντασια|خيال',
    science_fiction:
        'science fiction|sci fi|scifi|sf|science-fiction|' +
        'ciencia ficcion|fantascienza|ficcao cientifica|' +
        'sciencefiction|bilim kurgu|bilimkurgu|fiction|' +
        'επιστημονικης φαντασιας|επιστημονικη φαντασια|خيال علمي',
    horror: 'horror|horreur|terror|terrore|groza|korku|τρομου|τρομος|' + 'رعب',
    thriller:
        'thriller|thrillers|suspense|suspenso|gerilim|θριλερ|إثارة|' +
        'اثارة|تشويق',
    mystery:
        'mystery|mysterie|mystere|misterio|mistero|misterio|' +
        'tajemnica|gizem|μυστηριου|μυστηριο|غموض|detective|detektiv|' +
        'krimi thriller',
    romance:
        'romance|romantic|romantik|romantisch|liebesfilm|romantique|' +
        'romantico|romantica|romantiek|romans|romantyczny|ρομαντικη|' +
        'رومانسي|رومانسية|melodrama|melodram|melodrame|melodramma|' +
        'melodramat',
    history:
        'history|historical|historie|historienfilm|histoire|' +
        'historique|historia|historico|storia|storico|geschiedenis|' +
        'historyczny|tarih|ιστορικη|تاريخ|تاريخي|biography|' +
        'biographie|biografia|biografie|biopic',
    war:
        'war|krieg|kriegsfilm|guerre|guerra|belica|belico|oorlog|' +
        'wojenny|savas|πολεμικη|حرب|military',
    music:
        'music|musical|musik|musikfilm|musique|comedie musicale|' +
        'musica|musicale|muziek|muzyczny|muzik|μουσικη|موسيقى|' +
        'concert|concerts',
    western: 'western|westerns|faroeste|vahsi bati|ويسترن',
};

/**
 * Prefixes for Slavic genre names (Russian, Ukrainian, Belarusian), whose
 * endings vary with number and part of speech: "комедия", "комедии",
 * "комедийный". `prefix:genre` pairs separated by `|`; used only when the
 * whole name is not in `CATALOG_GENRE_NAMES`. The longest prefix wins.
 */
export const CATALOG_GENRE_STEMS =
    'боевик:action|бойовик:action|экшн:action|екшн:action|' +
    'приключ:adventure|пригод:adventure|мульт:animation|' +
    'анимац:animation|анімац:animation|аниме:animation|' +
    'аніме:animation|комеди:comedy|комеді:comedy|камеды:comedy|' +
    'ситком:comedy|криминал:crime|кримінал:crime|' +
    'документ:documentary|дакумент:documentary|драм:drama|' +
    'мелодрам:romance|семейн:family|сімейн:family|детск:family|' +
    'дитяч:family|фэнтез:fantasy|фентез:fantasy|' +
    'научн:science_fiction|фантаст:science_fiction|ужас:horror|' +
    'жах:horror|хоррор:horror|жуть:horror|триллер:thriller|' +
    'трилер:thriller|детектив:mystery|мистик:mystery|' +
    'містик:mystery|романт:romance|истор:history|істор:history|' +
    'гістар:history|биограф:history|біограф:history|военн:war|' +
    'воєн:war|войн:war|вайсков:war|музык:music|музик:music|' +
    'мюзикл:music|концерт:music|вестерн:western';

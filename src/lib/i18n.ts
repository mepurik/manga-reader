import type { Manga, UILang } from '../sources/types';

const DICT = {
  ru: {
    // Sidebar
    nav_hentai: 'Хентай',
    retry_source: 'Повторить запрос',
    open_source_reader: 'Открыть в MangaReader',
    reader_same_chapter: 'Читать эту главу',
    reader_updated_chapter: 'Открыть обновлённую главу',
    reader_chapter_failed: 'Не удалось загрузить главу',
    reader_retry_chapter: 'Повторить загрузку',
    reader_checking_sources: 'Ищем эту главу в других источниках…',
    reader_no_alternatives: 'Не удалось найти эту главу с доступными страницами.',
    anilist_metadata_unavailable: 'Карточка AniList недоступна. Ниже показаны доступные главы.',
    replace_library_source: 'Заменить источник в библиотеке',
    source_search_errors: 'Ошибки при поиске источников',
    sources_not_found: 'Источники с этим тайтлом не найдены.',
    sources_disabled: 'Включите источники для этой вкладки в настройках.',
    saved_source_removed: 'Сохранённый источник больше не поддерживается. Ниже доступны главы найденных источников.',
    nav_browse: 'Обзор',
    nav_library: 'Библиотека',
    nav_offline: 'Офлайн',
    nav_updates: 'Новые главы',
    nav_bookmarks: 'Закладки',
    nav_history: 'История',
    nav_stats: 'Статистика',
    nav_profiles: 'Профили',
    nav_settings: 'Настройки',
    widget_today: 'Сегодня',
    widget_total: 'Всего',
    widget_time: 'Время',
    widget_pages: 'Страниц',
    widget_chapters: 'Глав',
    time_h: 'ч',
    time_m: 'мин',

    // Browse
    search_placeholder: 'Поиск манги, манхвы, маньхуа...',
    tab_search_placeholder: 'Фильтр по названию...',
    ch_search_placeholder: 'Поиск главы (например: 45)...',
    search_btn: 'Найти',
    search_suggestions: 'Быстрый переход к тайтлу',
    search_show_all: 'Показать все результаты по запросу',
    sort_popular: 'Популярное',
    sort_rating: 'По рейтингу',
    sort_new: 'Новинки',
    sort_chapters: 'Много глав',
    kind_all: 'Все форматы',
    kind_manga: 'Манга (JP)',
    kind_manhwa: 'Манхва (KR)',
    kind_manhua: 'Маньхуа (CN)',
    adult_hide: 'Скрыть 18+',
    adult_allow: 'Разрешить 18+',
    adult_only: 'Только 18+',
    lang_all: 'Все языки',
    lang_ru: 'Русский',
    lang_en: 'English',
    btn_genres: 'Жанры',
    btn_sources: 'Источники',
    btn_reset: 'Сбросить',
    select_all: 'Выбрать все',
    clear_selection: 'Очистить',
    heading_search: 'Результаты поиска',
    loading: 'Загрузка...',
    load_more: 'Загрузить ещё',
    nothing_found: 'Ничего не найдено по выбранным фильтрам',

    // Detail
    back: 'Назад',
    source_select_label: 'Источник манги:',
    searching_sources: 'поиск на других сайтах...',
    in_library: 'В избранном',
    add_to_library: 'В избранное',
    continue_reading: 'Продолжить',
    start_reading: 'Читать с начала',
    download_all: 'Скачать все главы',
    downloading: 'Скачивание...',
    open_downloads: 'Папка загрузок',
    btn_translate_desc: 'Перевести описание',
    btn_show_orig_desc: 'Показать оригинал',
    anilist_characters: 'Персонажи',
    anilist_relations: 'Связанные тайтлы',
    anilist_meta: 'Данные: AniList',
    chapters_title: 'Главы',
    chapters_found_count: 'глав',
    read_progress: 'Прочитано',
    mark_all_read: 'Отметить все прочитанными',
    mark_all_unread: 'Сбросить прочитанные',
    mark_read_title: 'Отметить как прочитанную / непрочитанную',
    mark_up_to_here: 'Отметить прочитанными до этой главы',
    download_chapter: 'Скачать главу',
    download_failed: 'Не удалось скачать главу целиком.',
    downloaded_badge: 'Скачано',
    read_badge: 'Прочитано',
    no_chapters_in_source: 'На этом сайте нет доступных глав. Выберите другой сайт выше.',
    chap_short: 'Гл.',

    // Reader & Auto-Translate
    page_short: 'Стр.',
    mode_webtoon: 'Вебтун',
    mode_single: '1 стр.',
    mode_double: '2 стр.',
    bookmark_btn: 'Закладка',
    prev_ch: 'Пред. глава',
    next_ch: 'След. глава',
    loading_pages: 'Загрузка страниц...',
    no_pages: 'В этой главе нет доступных страниц.',
    page_load_error: 'Не удалось загрузить изображение страницы.',
    finish_ch: 'Завершить главу',
    set_auto_translate_soon: 'Автоперевод — скоро',

    // Library / Bookmarks / History / Stats / Profiles / Settings
    lib_empty: 'В избранном пока пусто. Откройте мангу и нажмите «В избранное».',
    bm_title: 'Закладки на страницах',
    bm_empty: 'Нет сохранённых закладок. Нажмите кнопку закладки во время чтения.',
    hist_title: 'История чтения',
    hist_clear: 'Очистить',
    hist_empty: 'История пуста',
    stats_title: 'Статистика чтения',
    stats_chapters: 'Глав прочитано',
    stats_pages: 'Страниц просмотрено',
    stats_time: 'Времени за чтением',
    stats_activity: 'Активность за 14 дней (страниц в день)',
    stats_top: 'Топ читаемых тайтлов',
    stats_no_data: 'Пока нет данных',
    prof_title: 'Профили',
    prof_desc: 'У каждого профиля своя библиотека, закладки, прочитанные главы и статистика.',
    prof_upload_avatar: 'Загрузить картинку',
    prof_change_avatar: 'Сменить аватар',
    prof_name_placeholder: 'Имя нового профиля...',
    prof_create: 'Создать',
    prof_active: 'Активен',
    prof_select: 'Выбрать',
    set_title: 'Настройки',
    set_ui_lang: 'Язык интерфейса и названий тайтлов',
    set_ui_lang_desc: 'Переключает язык меню и выбирает русские либо английские названия манги',
    set_content_lang: 'Язык перевода глав в каталоге',
    set_scroll_sens: 'Чувствительность прокрутки колёсика мыши',
    set_scroll_sens_desc: 'Скорость вертикального скролла в ридере и каталоге (1.0x — стандартная)',
    set_adult: 'Возрастной рейтинг 18+ (жестокость, этти, сэйнэн)',
    set_sources: 'Источники каталога',
    set_sources_desc: 'Выберите сайты манги для поиска и отображения в каталоге',
    set_comics: 'Исключить западные комиксы',
    set_comics_desc: 'В каталоге останутся только манга, манхва и маньхуа',
    source_tag_hentai: 'Хентай',
    source_tag_adult: '18+',
    set_allhen: 'Аккаунт AllHentai',
    set_allhen_desc: 'Войдите в отдельном окне и обновите сессию — пароль не сохраняется',
    allhen_login: 'Войти в AllHentai',
    allhen_refresh: 'Обновить сессию',
    allhen_status_on: 'Данные сессии получены. Доступ проверяется при открытии главы.',
    allhen_status_off: 'Данные сессии не получены',
    set_mode: 'Режим чтения по умолчанию',
    set_upscale_title: 'Апскейлер и улучшение качества (Rust Engine)',
    set_upscale_desc: 'Нативная многопоточная обработка страниц на Rust и GPU-шейдеры в реальном времени.',
    set_FitWidth: 'Растягивать страницы по ширине',
    set_MaxWidth: 'Макс. ширина страницы в режиме Вебтун (px)',
    yes: 'Вкл',
    no: 'Выкл',

    // Upscaler modes
    up_off_label: 'Выкл (Оригинал)',
    up_off_desc: 'Оригинальное изображение без обработки',
    up_hq_label: 'MangaReader HQ (PNG 2x)',
    up_hq_desc: 'Собственный Rust-движок: шумодав с сохранением линий, чистый фон и мягкая резкость. Страницы главы обрабатываются заранее.',

    // Image cache
    set_cache: 'Кэш изображений',
    set_cache_desc: 'Обработанные страницы и исходники хранятся локально и очищаются автоматически',
    cache_limit: 'Лимит кэша (МБ)',
    cache_ttl: 'Срок хранения (дней, 0 — без срока)',
    cache_size: 'Занято',
    cache_clear: 'Очистить кэш',
    cache_cleared: 'Кэш очищен',
  },
  en: {
    // Sidebar
    nav_hentai: 'Hentai',
    retry_source: 'Retry request',
    open_source_reader: 'Open in MangaReader',
    reader_same_chapter: 'Read this chapter',
    reader_updated_chapter: 'Open updated chapter',
    reader_chapter_failed: 'Could not load chapter',
    reader_retry_chapter: 'Retry loading',
    reader_checking_sources: 'Checking other sources for this chapter…',
    reader_no_alternatives: 'No matching chapter with readable pages was found.',
    anilist_metadata_unavailable: 'The AniList card is unavailable. Available chapters appear below.',
    replace_library_source: 'Replace source in library',
    source_search_errors: 'Source lookup errors',
    sources_not_found: 'No source matches this title.',
    sources_disabled: 'Enable sources for this tab in Settings.',
    saved_source_removed: 'The saved source has been retired. You can read from the matching sources below.',
    nav_browse: 'Browse',
    nav_library: 'Library',
    nav_offline: 'Offline',
    nav_updates: 'New chapters',
    nav_bookmarks: 'Bookmarks',
    nav_history: 'History',
    nav_stats: 'Statistics',
    nav_profiles: 'Profiles',
    nav_settings: 'Settings',
    widget_today: 'Today',
    widget_total: 'Total',
    widget_time: 'Time',
    widget_pages: 'Pages',
    widget_chapters: 'Chapters',
    time_h: 'h',
    time_m: 'm',

    // Browse
    search_placeholder: 'Search manga, manhwa, manhua...',
    tab_search_placeholder: 'Filter by title...',
    ch_search_placeholder: 'Search chapter (e.g. 45)...',
    search_btn: 'Search',
    search_suggestions: 'Quick jump to title',
    search_show_all: 'Show all search results',
    sort_popular: 'Popular',
    sort_rating: 'Top Rated',
    sort_new: 'Newest',
    sort_chapters: 'Most Chapters',
    kind_all: 'All Formats',
    kind_manga: 'Manga (JP)',
    kind_manhwa: 'Manhwa (KR)',
    kind_manhua: 'Manhua (CN)',
    adult_hide: 'Hide 18+',
    adult_allow: 'Allow 18+',
    adult_only: 'Only 18+',
    lang_all: 'All Languages',
    lang_ru: 'Russian',
    lang_en: 'English',
    btn_genres: 'Genres',
    btn_sources: 'Sources',
    btn_reset: 'Reset',
    select_all: 'Select all',
    clear_selection: 'Clear',
    heading_search: 'Search Results',
    loading: 'Loading...',
    load_more: 'Load More',
    nothing_found: 'No titles found matching selected filters',

    // Detail
    back: 'Back',
    source_select_label: 'Manga Source:',
    searching_sources: 'checking other sites...',
    in_library: 'In Library',
    add_to_library: 'Add to Library',
    continue_reading: 'Continue',
    start_reading: 'Read from Start',
    download_all: 'Download All',
    downloading: 'Downloading...',
    open_downloads: 'Downloads Folder',
    btn_translate_desc: 'Translate Description',
    btn_show_orig_desc: 'Show Original',
    anilist_characters: 'Characters',
    anilist_relations: 'Related titles',
    anilist_meta: 'Metadata: AniList',
    chapters_title: 'Chapters',
    chapters_found_count: 'chapters',
    read_progress: 'Read',
    mark_all_read: 'Mark All Read',
    mark_all_unread: 'Reset Read Marks',
    mark_read_title: 'Toggle chapter read status',
    mark_up_to_here: 'Mark previous chapters as read',
    download_chapter: 'Download chapter',
    download_failed: 'Could not download the complete chapter.',
    downloaded_badge: 'Downloaded',
    read_badge: 'Read',
    no_chapters_in_source: 'No chapters found on this source. Switch to another site above.',
    chap_short: 'Ch.',

    // Reader & Auto-Translate
    page_short: 'Page',
    mode_webtoon: 'Webtoon',
    mode_single: '1 Page',
    mode_double: '2 Pages',
    bookmark_btn: 'Bookmark',
    prev_ch: 'Prev Ch.',
    next_ch: 'Next Ch.',
    loading_pages: 'Loading pages...',
    no_pages: 'This chapter has no available pages.',
    page_load_error: 'Could not load the page image.',
    finish_ch: 'Finish chapter',
    set_auto_translate_soon: 'Auto-translate — coming soon',

    // Library / Bookmarks / History / Stats / Profiles / Settings
    lib_empty: 'Your library is empty. Open any title and click "Add to Library".',
    bm_title: 'Page Bookmarks',
    bm_empty: 'No saved bookmarks yet. Click the bookmark button while reading.',
    hist_title: 'Reading History',
    hist_clear: 'Clear',
    hist_empty: 'History is empty',
    stats_title: 'Reading Statistics',
    stats_chapters: 'Chapters Read',
    stats_pages: 'Pages Viewed',
    stats_time: 'Reading Time',
    stats_activity: 'Last 14 Days Activity (pages per day)',
    stats_top: 'Most Read Titles',
    stats_no_data: 'No data yet',
    prof_title: 'Profiles',
    prof_desc: 'Each profile keeps its own library, bookmarks, read chapters, and statistics.',
    prof_upload_avatar: 'Upload Image',
    prof_change_avatar: 'Change Avatar',
    prof_name_placeholder: 'New profile name...',
    prof_create: 'Create',
    prof_active: 'Active',
    prof_select: 'Select',
    set_title: 'Settings',
    set_ui_lang: 'Interface & Title Language',
    set_ui_lang_desc: 'Switches the interface language and prefers Russian or English manga titles',
    set_content_lang: 'Chapter Translation Language',
    set_scroll_sens: 'Mouse Wheel Scroll Sensitivity',
    set_scroll_sens_desc: 'Vertical scroll speed multiplier in the reader and catalog (1.0x is default)',
    set_adult: '18+ Mature Rating (violence, ecchi, seinen 18+)',
    set_sources: 'Catalog sources',
    set_sources_desc: 'Select manga sources to search and browse in the catalog',
    set_comics: 'Hide Western comics',
    set_comics_desc: 'Keep only manga, manhwa and manhua in the catalog',
    source_tag_hentai: 'Hentai',
    source_tag_adult: '18+',
    set_allhen: 'AllHentai account',
    set_allhen_desc: 'Log in in a separate window and refresh the session — no password is stored',
    allhen_login: 'Log in to AllHentai',
    allhen_refresh: 'Refresh session',
    allhen_status_on: 'Session data received. Access is checked when you open a chapter.',
    allhen_status_off: 'No session data received',
    set_mode: 'Default Reading Mode',
    set_upscale_title: 'Image Upscaler & Enhancement (Rust Engine)',
    set_upscale_desc: 'Native multi-threaded Rust image processing and real-time GPU shaders.',
    set_FitWidth: 'Fit pages to width',
    set_MaxWidth: 'Max page width in Webtoon mode (px)',
    yes: 'On',
    no: 'Off',

    // Upscaler modes
    up_off_label: 'Off (Original)',
    up_off_desc: 'Original image without processing',
    up_hq_label: 'MangaReader HQ (PNG 2x)',
    up_hq_desc: 'Custom Rust engine: edge-preserving denoise, clean background and gentle sharpening. Chapter pages are preprocessed ahead of reading.',

    // Image cache
    set_cache: 'Image cache',
    set_cache_desc: 'Processed pages and originals are stored locally and cleaned up automatically',
    cache_limit: 'Cache limit (MB)',
    cache_ttl: 'Keep for (days, 0 = forever)',
    cache_size: 'Used',
    cache_clear: 'Clear cache',
    cache_cleared: 'Cache cleared',
  },
} as const;

export type I18nKey = keyof typeof DICT.ru;

export function tr(lang: UILang, key: I18nKey): string {
  return DICT[lang]?.[key] ?? DICT.ru[key] ?? key;
}

const hasCyrillic = (s: string) => /[а-яёА-ЯЁ]/.test(s);
const hasLatin = (s: string) => /[a-zA-Z]/.test(s);
const hasCJK = (s: string) => /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff66-\uff9f\uac00-\ud7af]/.test(s);

export function getDisplayTitle(m: Manga, uiLang: UILang): string {
  const rawList: string[] = [];
  const add = (s?: string | null) => {
    if (!s || typeof s !== 'string') return;
    const t = s.trim();
    if (!t) return;
    rawList.push(t);
    // Expand composite titles like "Russian / English" or "English (Russian)"
    if (t.includes('/') || t.includes('|')) {
      t.split(/[/|]/).forEach((part) => {
        const p = part.trim();
        if (p.length >= 2) rawList.push(p);
      });
    }
    const paren = t.match(/^(.+?)\s*[(（](.+?)[)）]$/);
    if (paren) {
      if (paren[1]?.trim()) rawList.push(paren[1].trim());
      if (paren[2]?.trim()) rawList.push(paren[2].trim());
    }
  };

  add(m.title);
  if (Array.isArray(m.altTitles)) {
    for (const a of m.altTitles) add(a);
  }
  if (Array.isArray(m.variants)) {
    for (const v of m.variants) {
      add(v.title);
      if (Array.isArray(v.altTitles)) {
        for (const a of v.altTitles) add(a);
      }
    }
  }

  const candidates = Array.from(new Set(rawList));

  if (uiLang === 'ru') {
    // 1. Pure Cyrillic / Cyrillic without Latin
    const pureCyr = candidates.find((c) => hasCyrillic(c) && !hasLatin(c));
    if (pureCyr) return pureCyr;
    // 2. Any with Cyrillic
    const anyCyr = candidates.find((c) => hasCyrillic(c));
    if (anyCyr) return anyCyr;
  } else {
    // 1. Pure Latin (English / Romaji), no Cyrillic and no CJK
    const pureEng = candidates.find((c) => hasLatin(c) && !hasCyrillic(c) && !hasCJK(c));
    if (pureEng) return pureEng;
    // 2. Latin with no Cyrillic (e.g. Romaji with macrons, fullwidth tildes, or English with subtitles)
    const latinNoCyr = candidates.find((c) => hasLatin(c) && !hasCyrillic(c));
    if (latinNoCyr) return latinNoCyr;
    // 3. Any without Cyrillic
    const noCyr = candidates.find((c) => !hasCyrillic(c));
    if (noCyr) return noCyr;
  }

  return m.title || candidates[0] || '';
}

export function getSubtitle(m: Manga, uiLang: UILang): string | undefined {
  const main = getDisplayTitle(m, uiLang);
  const otherLang: UILang = uiLang === 'ru' ? 'en' : 'ru';
  const sub = getDisplayTitle(m, otherLang);
  if (sub && sub.toLowerCase() !== main.toLowerCase()) return sub;
  const alt = m.altTitles?.find((a) => a && a.toLowerCase() !== main.toLowerCase());
  return alt;
}

import { useSyncExternalStore } from 'react';
import type { Chapter, ContentFilter, Lang, Manga, UILang } from '../sources/types';
import { canShowMangaMetadata, catalogSources, isExplicitManga } from '../sources';
import { ANILIST_ID } from './anilist';
import { tr, type I18nKey } from './i18n';
import type { ReadingData } from './readingBackup';

export type ReadMode = 'webtoon' | 'single' | 'double';
export type UpscaleMode = 'off' | 'rust_manga_hq';

export const UPSCALE_OPTIONS: { id: UpscaleMode; labelKey: I18nKey; descKey: I18nKey }[] = [
  { id: 'off', labelKey: 'up_off_label', descKey: 'up_off_desc' },
  { id: 'rust_manga_hq', labelKey: 'up_hq_label', descKey: 'up_hq_desc' },
];

export interface HistoryItem {
  manga: Manga;
  chapterId: string;
  chapterTitle: string;
  page: number;
  at: number;
}

export interface Bookmark {
  id: string;
  manga: Manga;
  chapterId: string;
  chapterTitle: string;
  chapterIndex: number;
  page: number;
  note?: string;
  at: number;
}

export interface StatsData {
  pages: number;
  chapters: number;
  seconds: number;
  days: Record<string, { pages: number; sec: number }>;
  perManga: Record<string, { title: string; cover: string; coverReferer?: string; verifiedCover?: true; pages: number; sec: number }>;
}

export interface Profile {
  id: string;
  name: string;
  avatar?: string;
}

export interface Settings {
  uiLang: UILang;
  lang: Lang;
  mode: ReadMode;
  fitWidth: boolean;
  maxWidth: number;
  upscale: UpscaleMode;
  adult: ContentFilter;
  scrollSensitivity: number;
  selectedSources: string[];
  sourceSelectionVersion: number;
  hideComics: boolean;
  comicsSourcesEnabled: string[];
  cacheLimitMb: number;
  cacheTtlDays: number;
}

interface ProfileData {
  library: Manga[];
  history: HistoryItem[];
  bookmarks: Bookmark[];
  stats: StatsData;
  readChapters: Record<string, Record<string, number>>;
  downloadedChapters: Record<string, Record<string, string>>;
  offline?: Record<string, { manga: Manga; chapter: Chapter }>;
  updateSources?: Record<string, Manga>;
  updateBaselines?: Record<string, string>;
}

interface State {
  profiles: Profile[];
  activeId: string;
  byProfile: Record<string, ProfileData>;
  settings: Settings;
}

const KEY = 'manga-reader-v3';

const emptyData = (): ProfileData => ({
  library: [],
  history: [],
  bookmarks: [],
  stats: { pages: 0, chapters: 0, seconds: 0, days: {}, perManga: {} },
  readChapters: {},
  downloadedChapters: {},
});

const defaults: State = {
  profiles: [{ id: 'main', name: 'Reader' }],
  activeId: 'main',
  byProfile: { main: emptyData() },
  settings: {
    uiLang: 'ru',
    lang: 'all',
    mode: 'webtoon',
    fitWidth: true,
    maxWidth: 920,
    upscale: 'rust_manga_hq',
    adult: 'allow',
    scrollSensitivity: 1.0,
    selectedSources: catalogSources.map((s) => s.id),
    sourceSelectionVersion: 2,
    hideComics: true,
    comicsSourcesEnabled: [],
    cacheLimitMb: 2048,
    cacheTtlDays: 7,
  },
};

const load = (): State => {
  try {
    const raw = localStorage.getItem(KEY) || localStorage.getItem('manga-reader-v2');
    if (!raw) return defaults;
    const p = JSON.parse(raw);
    const allSourceIds = catalogSources.map((s) => s.id);
    const savedSettings = Object.fromEntries(
      Object.entries(p.settings || {}).filter(([key]) => Object.hasOwn(defaults.settings, key)),
    ) as Partial<Settings>;
    const rawSelected = Array.isArray(savedSettings.selectedSources) ? savedSettings.selectedSources : [];
    const validSelected = rawSelected.filter((id: string) => allSourceIds.includes(id));
    const selectedSources = validSelected.length > 0 ? [...validSelected] : [...allSourceIds];
    if (!savedSettings.sourceSelectionVersion && !selectedSources.includes('mangabuff')) selectedSources.push('mangabuff');
    if ((savedSettings.sourceSelectionVersion || 0) < 2 && !selectedSources.includes('mangastreak')) selectedSources.push('mangastreak');
    const comicsIds = catalogSources.filter((s) => s.isComicsSource).map((s) => s.id);
    const savedComics = Array.isArray(savedSettings.comicsSourcesEnabled)
      ? savedSettings.comicsSourcesEnabled.filter((id: string) => comicsIds.includes(id))
      : comicsIds.filter((id) => rawSelected.includes(id));
    return {
      ...defaults,
      ...p,
      settings: {
        ...defaults.settings,
        ...savedSettings,
        selectedSources,
        sourceSelectionVersion: defaults.settings.sourceSelectionVersion,
        hideComics: savedSettings.hideComics !== false,
        comicsSourcesEnabled: savedComics,
        upscale: savedSettings.upscale === 'off'
          ? 'off'
          : savedSettings.upscale === 'rust_manga_hq'
          ? 'rust_manga_hq'
          : defaults.settings.upscale,
        cacheLimitMb: (() => {
          const n = Number(savedSettings.cacheLimitMb);
          return Number.isFinite(n) && n >= 500 && n <= 10000 ? Math.round(n) : defaults.settings.cacheLimitMb;
        })(),
        cacheTtlDays: (() => {
          const n = Number(savedSettings.cacheTtlDays);
          return Number.isFinite(n) && n >= 0 && n <= 365 ? Math.round(n) : defaults.settings.cacheTtlDays;
        })(),
      },
    };
  } catch {
    return defaults;
  }
};

const subs = new Set<() => void>();
const subscribe = (listener: () => void) => {
  subs.add(listener);
  return () => { subs.delete(listener); };
};
const snapshot = () => state;

const set = (fn: (s: State) => State) => {
  const next = fn(state);
  if (next === state) return;
  state = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {}
  subs.forEach((f) => f());
};

const upd = (fn: (d: ProfileData) => ProfileData, profileId = state.activeId) =>
  set((s) => {
    const data = s.byProfile[profileId];
    if (!data) return s;
    const next = fn(data);
    if (next === data) return s;
    return { ...s, byProfile: { ...s.byProfile, [profileId]: next } };
  });

export const mkey = (m: { sourceId: string; id: string }) => `${m.sourceId}:${m.id}`;
export const matchesBookmark = (
  bookmark: Bookmark, manga: Manga, chapterId: string, page: number,
) => mkey(bookmark.manga) === mkey(manga) && bookmark.page === page
  && bookmark.chapterId === chapterId;

const legacyTitleKey = (m: Manga) => {
  const raw = (m.title || '').toLowerCase().replace(/[^a-zа-яё0-9]+/gi, '');
  return raw || mkey(m);
};

// Migrate old title-based progress only when a title identifies one saved manga.
// Ambiguous old data stays untouched rather than being assigned to the wrong work.
const migrateProfile = (saved: Partial<ProfileData> | null): ProfileData => {
  const fallback = emptyData();
  const d: ProfileData = {
    ...fallback,
    ...saved,
    library: Array.isArray(saved?.library) ? saved.library : fallback.library,
    history: Array.isArray(saved?.history) ? saved.history : fallback.history,
    bookmarks: Array.isArray(saved?.bookmarks) ? saved.bookmarks : fallback.bookmarks,
    stats: { ...fallback.stats, ...saved?.stats },
  };
  const cleanManga = (m: Manga): Manga => ({
    ...m,
    cover: m.sourceId === 'suwayomi' ? '' : m.cover,
    variants: undefined,
  });
  const known = [...d.library, ...d.history.map((h) => h.manga), ...d.bookmarks.map((b) => b.manga)];
  const owners = new Map<string, Set<string>>();
  for (const manga of known) {
    const title = legacyTitleKey(manga);
    if (!owners.has(title)) owners.set(title, new Set());
    owners.get(title)!.add(mkey(manga));
  }
  const readChapters = { ...d.readChapters };
  const downloadedChapters = { ...d.downloadedChapters };
  for (const [title, ids] of owners) {
    if (ids.size !== 1) continue;
    const id = [...ids][0];
    if (title === id) continue;
    if (Object.hasOwn(readChapters, title)) {
      readChapters[id] = { ...readChapters[title], ...readChapters[id] };
      delete readChapters[title];
    }
    if (Object.hasOwn(downloadedChapters, title)) {
      downloadedChapters[id] = { ...downloadedChapters[title], ...downloadedChapters[id] };
      delete downloadedChapters[title];
    }
  }
  return {
    ...d,
    library: d.library.map(cleanManga),
    history: d.history.map((h) => ({ ...h, manga: cleanManga(h.manga) })),
    bookmarks: d.bookmarks.map((b) => ({ ...b, manga: cleanManga(b.manga) })),
    stats: {
      ...d.stats,
      perManga: Object.fromEntries(Object.entries(d.stats.perManga || {}).map(([id, entry]) =>
        [id, id.startsWith('suwayomi:') ? { ...entry, cover: '' } : entry],
      )),
    },
    readChapters,
    downloadedChapters,
  };
};

let state: State = load();
const profiles = Array.isArray(state.profiles) && state.profiles.length ? state.profiles : defaults.profiles;
state = {
  ...state,
  profiles,
  activeId: profiles.some((profile) => profile.id === state.activeId) ? state.activeId : profiles[0].id,
  byProfile: Object.fromEntries(profiles.map(({ id }) => [id, migrateProfile(state.byProfile?.[id])])),
};

// Save migrated settings once so obsolete connection credentials are removed.
try {
  const saved = localStorage.getItem(KEY);
  if (saved) {
    const savedSettings = JSON.parse(saved).settings || {};
    const keys = Object.keys(savedSettings);
    if (savedSettings.sourceSelectionVersion !== defaults.settings.sourceSelectionVersion || keys.some((key) => !Object.hasOwn(defaults.settings, key))) {
      localStorage.setItem(KEY, JSON.stringify(state));
    }
  }
} catch {}

const libraryIndex = (items: Manga[], manga: Manga) => {
  const exact = items.findIndex((saved) => mkey(saved) === mkey(manga));
  if (exact >= 0 || !manga.anilistId || isExplicitManga(manga)) return exact;
  return items.findIndex((saved) => saved.anilistId === manga.anilistId && !isExplicitManga(saved)
    && (saved.sourceId === ANILIST_ID || manga.sourceId === ANILIST_ID));
};

export const cKey = (ch: Chapter) => (ch.number ? `num:${ch.number}` : `id:${ch.id}`);

export function useStore() {
  const state = useSyncExternalStore(subscribe, snapshot);
  const data = state.byProfile[state.activeId];
  const profile = state.profiles.find((p) => p.id === state.activeId) || state.profiles[0];
  const uiLang = state.settings.uiLang || 'ru';

  return {
    library: data.library,
    history: data.history,
    bookmarks: data.bookmarks,
    stats: data.stats,
    readChapters: data.readChapters,
    downloadedChapters: data.downloadedChapters,
    offline: data.offline || {},
    updateSources: data.updateSources || {},
    updateBaselines: data.updateBaselines || {},
    rememberUpdateBaselines: (values: Record<string, string>) => upd((d) => ({
      ...d, updateBaselines: { ...d.updateBaselines, ...values },
    }), profile.id),
    rememberUpdateSource: (title: Manga, source: Manga) => upd((d) => ({
      ...d, updateSources: { ...d.updateSources, [mkey(title)]: source },
    }), profile.id),
    restoreReadingData: (incoming: ReadingData) => upd((current) => {
      const library = current.library.slice();
      for (const item of incoming.library) {
        if (libraryIndex(library, item) < 0) library.push(item);
      }
      const history = new Map<string, HistoryItem>();
      for (const entry of [...current.history, ...incoming.history]) {
        const key = mkey(entry.manga);
        if ((history.get(key)?.at ?? -1) < entry.at) history.set(key, entry);
      }
      const bookmarks = new Map<string, Bookmark>();
      for (const entry of [...current.bookmarks, ...incoming.bookmarks]) {
        if ((bookmarks.get(entry.id)?.at ?? -1) < entry.at) bookmarks.set(entry.id, entry);
      }
      const readChapters = { ...current.readChapters };
      for (const [key, incomingChapters] of Object.entries(incoming.readChapters)) {
        const chapters = { ...readChapters[key] };
        for (const [id, at] of Object.entries(incomingChapters)) {
          chapters[id] = Math.max(chapters[id] || 0, at);
        }
        readChapters[key] = chapters;
      }
      return { ...current, library, history: [...history.values()].sort((a, b) => b.at - a.at).slice(0, 100),
        bookmarks: [...bookmarks.values()].sort((a, b) => b.at - a.at), readChapters };
    }, profile.id),
    settings: state.settings,
    uiLang,
    t: (k: I18nKey) => tr(uiLang, k),
    profile,
    profiles: state.profiles,

    inLibrary: (m: Manga) => libraryIndex(data.library, m) >= 0,

    toggleLibrary: (m: Manga) =>
      upd((d) => {
        const index = libraryIndex(d.library, m);
        return {
          ...d,
          library: index >= 0
            ? d.library.filter((_, i) => i !== index)
            : [m, ...d.library],
        };
      }),

    replaceLibrarySource: (old: Manga, replacement: Manga) =>
      upd((d) => {
        if (!d.library.some((item) => mkey(item) === mkey(old))) return d;
        const remaining = d.library.filter((item) => mkey(item) !== mkey(old));
        return { ...d, library: libraryIndex(remaining, replacement) < 0 ? [replacement, ...remaining] : remaining };
      }),

    importLibrary: (items: Manga[]) =>
      upd((d) => {
        const seen = new Set(d.library.map(mkey));
        const additions = items.filter((m) => {
          const key = mkey(m);
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        return { ...d, library: [...additions, ...d.library] };
      }, profile.id),

    isChapterRead: (m: Manga, ch: Chapter): boolean => {
      const mk = mkey(m);
      const ck = cKey(ch);
      return Boolean(
        data.readChapters[mk]?.[ck] ||
          data.readChapters[mk]?.[ch.id],
      );
    },

    toggleChapterRead: (m: Manga, ch: Chapter, force?: boolean) =>
      upd((d) => {
        const tk = mkey(m);
        const ck = cKey(ch);
        const existing = { ...(d.readChapters[tk] || {}) };
        const currentlyRead = Boolean(existing[ck] || existing[ch.id]);
        const nextVal = force !== undefined ? force : !currentlyRead;
        if (nextVal) {
          existing[ck] = Date.now();
          existing[ch.id] = Date.now();
        } else {
          delete existing[ck];
          delete existing[ch.id];
        }
        return {
          ...d,
          readChapters: { ...d.readChapters, [tk]: existing },
        };
      }),

    completeChapter: (m: Manga, ch: Chapter) =>
      upd((d) => {
        const key = mkey(m);
        const chapterKey = cKey(ch);
        if (d.readChapters[key]?.[chapterKey] || d.readChapters[key]?.[ch.id]) return d;
        const now = Date.now();
        return {
          ...d,
          readChapters: {
            ...d.readChapters,
            [key]: { ...(d.readChapters[key] || {}), [chapterKey]: now, [ch.id]: now },
          },
          stats: { ...d.stats, chapters: d.stats.chapters + 1 },
        };
      }),

    markChaptersUpTo: (m: Manga, chapters: Chapter[], fromIndex: number) =>
      upd((d) => {
        const tk = mkey(m);
        const existing = { ...(d.readChapters[tk] || {}) };
        const now = Date.now();
        for (let i = fromIndex; i < chapters.length; i++) {
          const ch = chapters[i];
          existing[cKey(ch)] = now;
          existing[ch.id] = now;
        }
        return {
          ...d,
          readChapters: { ...d.readChapters, [tk]: existing },
        };
      }),

    markAllChapters: (m: Manga, chapters: Chapter[], read: boolean) =>
      upd((d) => {
        const tk = mkey(m);
        if (!read) {
          const copy = { ...d.readChapters };
          delete copy[tk];
          return { ...d, readChapters: copy };
        }
        const existing: Record<string, number> = {};
        const now = Date.now();
        for (const ch of chapters) {
          existing[cKey(ch)] = now;
          existing[ch.id] = now;
        }
        return { ...d, readChapters: { ...d.readChapters, [tk]: existing } };
      }),

    isChapterDownloaded: (m: Manga, ch: Chapter): string | undefined => {
      const tk = mkey(m);
      const ck = cKey(ch);
      return data.downloadedChapters[tk]?.[ch.id] || (ch.volume ? undefined : data.downloadedChapters[tk]?.[ck]);
    },

    markChapterDownloaded: (m: Manga, ch: Chapter, folderPath: string) =>
      upd((d) => {
        const tk = mkey(m);
        const existing = { ...(d.downloadedChapters[tk] || {}) };
        existing[cKey(ch)] = folderPath;
        existing[ch.id] = folderPath;
        return {
          ...d,
          downloadedChapters: { ...d.downloadedChapters, [tk]: existing },
          offline: { ...d.offline, [JSON.stringify([tk, ch.id])]: { manga: m, chapter: ch } },
        };
      }, profile.id),

    recordHistory: (item: HistoryItem) =>
      upd((d) => ({
        ...d,
        history: [item, ...d.history.filter((x) => mkey(x.manga) !== mkey(item.manga))].slice(0, 100),
      })),

    clearHistory: () => upd((d) => ({ ...d, history: [] })),

    toggleBookmark: (b: Omit<Bookmark, 'id' | 'at'>) =>
      upd((d) => {
        const id = `${mkey(b.manga)}:${b.chapterId}:${b.page}`;
        const existing = d.bookmarks.find((x) => matchesBookmark(x, b.manga, b.chapterId, b.page));
        return {
          ...d,
          bookmarks: existing
            ? d.bookmarks.filter((x) => x.id !== existing.id)
            : [{ ...b, id, at: Date.now() }, ...d.bookmarks],
        };
      }),

    removeBookmark: (id: string) => upd((d) => ({ ...d, bookmarks: d.bookmarks.filter((x) => x.id !== id) })),

    recordStats: (m: Manga, dPages: number, dSec: number, dCh = 0) =>
      upd((d) => {
        const day = new Date().toISOString().slice(0, 10);
        const k = mkey(m);
        const curDay = d.stats.days[day] || { pages: 0, sec: 0 };
        const metadata = canShowMangaMetadata(m);
        const curM = d.stats.perManga[k] || {
          title: m.title,
          cover: metadata ? m.cover : '',
          coverReferer: metadata ? m.coverReferer : undefined,
          pages: 0,
          sec: 0,
        };
        return {
          ...d,
          stats: {
            pages: d.stats.pages + dPages,
            chapters: d.stats.chapters + dCh,
            seconds: d.stats.seconds + dSec,
            days: { ...d.stats.days, [day]: { pages: curDay.pages + dPages, sec: curDay.sec + dSec } },
            perManga: {
              ...d.stats.perManga,
              [k]: {
                ...curM, pages: curM.pages + dPages, sec: curM.sec + dSec,
                ...(metadata ? { cover: m.cover, coverReferer: m.coverReferer, verifiedCover: true } : {}),
              },
            },
          },
        };
      }),

    switchProfile: (id: string) => set((s) => ({ ...s, activeId: id })),

    addProfile: (name: string, avatar?: string) =>
      set((s) => {
        const id = 'p' + Date.now();
        return {
          ...s,
          profiles: [...s.profiles, { id, name: name.trim() || 'Profile', avatar }],
          byProfile: { ...s.byProfile, [id]: emptyData() },
          activeId: id,
        };
      }),

    updateProfileAvatar: (id: string, avatar?: string) =>
      set((s) => ({
        ...s,
        profiles: s.profiles.map((p) => (p.id === id ? { ...p, avatar } : p)),
      })),

    deleteProfile: (id: string) =>
      set((s) => {
        if (s.profiles.length <= 1) return s;
        const profiles = s.profiles.filter((p) => p.id !== id);
        const { [id]: _, ...byProfile } = s.byProfile;
        return { ...s, profiles, byProfile, activeId: s.activeId === id ? profiles[0].id : s.activeId };
      }),

    updateSettings: (patch: Partial<Settings>) => set((s) => ({ ...s, settings: { ...s.settings, ...patch } })),
  };
}

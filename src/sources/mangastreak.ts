import { HttpError, reqJson } from '../lib/http';
import { normalizeAniTitle } from '../lib/anilist';
import { httpUrl, publicSourceDoc } from './public';
import type { Chapter, Manga, Page, Source } from './types';

const WEB = 'https://mangastreak.com';
const NAME = 'MangaStreak';
const slugPattern = /^[a-z\d][a-z\d_-]*$/i;
const numberPattern = /^\d+(?:\.\d+)?$/;

const russianLetters = 'абвгдеёжзийклмнопрстуфхцчшщъыьэюя';
const latinLetters = ['a', 'b', 'v', 'g', 'd', 'e', 'e', 'zh', 'z', 'i', 'y', 'k', 'l', 'm', 'n', 'o', 'p',
  'r', 's', 't', 'u', 'f', 'h', 'ts', 'ch', 'sh', 'sch', '', 'y', '', 'e', 'yu', 'ya'];

function localizedSlug(title: string): string | undefined {
  if (!/\p{Script=Cyrillic}/u.test(title)) return;
  const slug = [...title.toLowerCase()].map((character) => latinLetters[russianLetters.indexOf(character)] ?? character)
    .join('').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return slugPattern.test(slug) ? slug : undefined;
}

interface TitleRecord {
  slug?: string;
  title?: string;
  titleEnglish?: string;
  titleOriginal?: string;
  altTitles?: string[];
  type?: string;
  visibility?: string;
  ageRating?: string;
}

interface ChapterRecord {
  volume?: number | string;
  number?: number | string;
  title?: string | null;
  pageCount?: number;
  publishedAt?: string | null;
}

function titleSegment(id: string): string {
  if (!slugPattern.test(id)) throw new Error('MangaStreak: неверный идентификатор тайтла');
  return id;
}

function toManga(record: TitleRecord): Manga | undefined {
  if (!record.slug || !slugPattern.test(record.slug) || !record.title?.trim()) return;
  if (/hentai|хентай/i.test(record.type || '')) return;
  const kinds: Record<string, Manga['kind']> = { MANGA: 'manga', MANHWA: 'manhwa', MANHUA: 'manhua' };
  return {
    sourceId: 'mangastreak', id: record.slug, title: record.title, cover: '',
    kind: kinds[record.type?.toUpperCase() || ''],
    altTitles: [record.titleEnglish, record.titleOriginal, ...(Array.isArray(record.altTitles) ? record.altTitles : [])]
      .filter((name): name is string => typeof name === 'string' && Boolean(name.trim())),
  };
}

export const mangastreak: Source = {
  id: 'mangastreak', name: NAME, lang: 'ru',
  async popular(page, filter) {
    if (page > 1 || filter.lang === 'en' || filter.hentai === 'only') return [];
    const doc = await publicSourceDoc(NAME, WEB);
    const results = new Map<string, Manga>();
    for (const link of doc.querySelectorAll('a[href]')) {
      const url = httpUrl(link.getAttribute('href'), WEB);
      const slug = url?.origin === WEB ? url.pathname.match(/^\/manga\/([^/]+)\/?$/)?.[1] : undefined;
      const title = link.querySelector('img[alt]')?.getAttribute('alt') || '';
      const manga = toManga({ slug, title });
      if (manga) results.set(manga.id, manga);
    }
    return [...results.values()];
  },
  async search(query, page, filter) {
    if (page > 1 || filter.lang === 'en' || filter.hentai === 'only') return [];
    const url = new URL('/api/search', WEB);
    url.searchParams.set('q', query);
    url.searchParams.set('limit', '8');
    const data = await reqJson<{ items?: TitleRecord[] }>(url.href);
    if (!Array.isArray(data?.items)) throw new Error('MangaStreak: формат поиска изменился');
    const results = data.items.map(toManga).filter((manga): manga is Manga => Boolean(manga));
    const key = normalizeAniTitle(query);
    const slug = localizedSlug(query);
    if (!slug || results.some((manga) => normalizeAniTitle(manga.title) === key)) return results;
    const record = await reqJson<TitleRecord>(`${WEB}/api/manga/${slug}`).catch((error) => {
      if (error instanceof HttpError && error.status === 404) return null;
      throw error;
    });
    const direct = record && toManga(record);
    return direct && normalizeAniTitle(direct.title) === key
      ? [direct, ...results.filter((manga) => manga.id !== direct.id)]
      : results;
  },
  async detail(id) {
    const record = await reqJson<TitleRecord>(`${WEB}/api/manga/${titleSegment(id)}`);
    const manga = toManga({ ...record, slug: id });
    if (!manga) throw new Error('MangaStreak: тайтл недоступен');
    return manga;
  },
  async chapters(id, lang) {
    if (lang === 'en') return [];
    const data = await reqJson<{ items?: ChapterRecord[] }>(`${WEB}/api/manga/${titleSegment(id)}/chapters`);
    if (!Array.isArray(data?.items)) throw new Error('MangaStreak: формат списка глав изменился');
    const entries = new Map<string, Chapter>();
    for (const item of data.items) {
      const number = String(item?.number ?? '');
      const volume = String(item?.volume ?? '');
      if (!numberPattern.test(number) || !numberPattern.test(volume) || item.pageCount === 0) continue;
      const key = `${id}/${volume}/${number}`;
      entries.set(key, {
        id: key, number, volume, lang: 'ru',
        title: `Том ${volume} Глава ${number}${item.title ? ` — ${item.title}` : ''}`,
        date: typeof item.publishedAt === 'string' ? item.publishedAt.slice(0, 10) : undefined,
      });
    }
    if (data.items.length && !entries.size) throw new Error('MangaStreak: в списке нет корректных глав');
    return [...entries.values()].sort((a, b) => Number(b.volume) - Number(a.volume) || Number(b.number) - Number(a.number));
  },
  async pages(chapterId) {
    const [id, volume, number, extra] = chapterId.split('/');
    if (extra !== undefined || !slugPattern.test(id || '') || !numberPattern.test(volume || '') || !numberPattern.test(number || '')) {
      throw new Error('MangaStreak: неверный идентификатор главы');
    }
    const referer = `${WEB}/manga/${id}/read/${volume}/${number}`;
    const doc = await publicSourceDoc(NAME, referer);
    const pages = new Map<number, Page>();
    for (const img of doc.querySelectorAll('img[alt]')) {
      const position = img.getAttribute('alt')?.match(/^Страница\s+(\d+)$/i)?.[1];
      if (!position) continue;
      const url = httpUrl(img.getAttribute('src'), referer);
      if (url?.origin !== WEB || url.pathname !== '/api/img') {
        throw new Error('MangaStreak: некорректный адрес страницы');
      }
      pages.set(Number(position), { url: url.href, referer });
    }
    const ordered = [...pages.entries()].sort(([a], [b]) => a - b);
    if (!ordered.length || ordered.some(([position], index) => position !== index + 1)) {
      throw new Error('MangaStreak: список страниц пуст или неполный');
    }
    return ordered.map(([, page]) => page);
  },
};

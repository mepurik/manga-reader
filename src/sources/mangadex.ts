import { reqJson } from '../lib/http';
import { GENRES, type CatalogFilter, type Chapter, type Lang, type Manga, type Page, type Source } from './types';

const API = 'https://api.mangadex.org';

const responseList = (response: { data?: unknown }): any[] => {
  if (!Array.isArray(response?.data)) throw new Error('MangaDex: unexpected list response');
  return response.data;
};

const pickLoc = (obj: Record<string, string> = {}) =>
  obj.ru || obj.en || obj['ja-ro'] || obj['ko-ro'] || obj['zh-ro'] || Object.values(obj)[0] || '';

const collectAltTitles = (a: any): string[] => {
  const out: string[] = [];
  if (a.title && typeof a.title === 'object') {
    for (const v of Object.values(a.title)) if (typeof v === 'string' && v) out.push(v);
  }
  if (Array.isArray(a.altTitles)) {
    for (const obj of a.altTitles) {
      if (obj && typeof obj === 'object') {
        for (const value of Object.values(obj)) if (typeof value === 'string' && value) out.push(value);
      }
    }
  }
  return Array.from(new Set(out));
};

const toManga = (d: any, ratingsMap?: Record<string, number>): Manga => {
  const a = d.attributes || {};
  const rels: any[] = d.relationships || [];
  const cov = rels.find((r) => r.type === 'cover_art')?.attributes?.fileName;
  const author = rels.find((r) => r.type === 'author')?.attributes?.name;
  const alts = collectAltTitles(a);
  const ruAlt = a.altTitles?.find((t: any) => t.ru)?.ru;
  const origLang = a.originalLanguage;
  const kind = origLang === 'ja' ? 'manga' : origLang === 'ko' ? 'manhwa' : origLang === 'zh' || origLang === 'zh-hk' ? 'manhua' : undefined;
  const cr = a.contentRating;
  const isHentai = cr === 'pornographic';
  const isAdult = !isHentai && cr === 'erotica';
  const tags: string[] = (a.tags || []).map((t: any) => pickLoc(t.attributes?.name)).filter(Boolean);
  const isComics = tags.some((tag: string) => /^comic$|^western comic$/i.test(tag.trim()));
  return {
    id: d.id,
    sourceId: 'mangadex',
    title: ruAlt || pickLoc(a.title) || 'Untitled',
    altTitles: alts,
    cover: cov ? `https://uploads.mangadex.org/covers/${d.id}/${cov}.256.jpg` : '',
    description: pickLoc(a.description),
    author,
    status: a.status,
    year: typeof a.year === 'number' ? a.year : undefined,
    tags,
    kind,
    isAdult,
    isHentai,
    isComics,
    rating: ratingsMap?.[d.id],
  };
};

async function fetchRatings(ids: string[]): Promise<Record<string, number>> {
  if (!ids.length) return {};
  try {
    const qs = ids.slice(0, 50).map((id) => `manga[]=${encodeURIComponent(id)}`).join('&');
    const r = await reqJson(`${API}/statistics/manga?${qs}`);
    const out: Record<string, number> = {};
    for (const [id, st] of Object.entries<any>(r.statistics || {})) {
      const b = Number(st?.rating?.bayesian || st?.rating?.average || 0);
      if (b > 0) out[id] = b;
    }
    return out;
  } catch {
    return {};
  }
}

const buildQuery = (page: number, f: CatalogFilter, title?: string) => {
  const p: string[] = [
    `limit=24`,
    `offset=${(page - 1) * 24}`,
    `includes[]=cover_art`,
    `includes[]=author`,
  ];

  if (title) {
    p.push(`title=${encodeURIComponent(title)}`);
    p.push(`order[relevance]=desc`);
  } else {
    const orderMap: Record<string, string> = {
      popular: 'order[followedCount]=desc',
      rating: 'order[rating]=desc',
      new: 'order[createdAt]=desc',
      chapters: 'order[followedCount]=desc',
    };
    p.push(orderMap[f.sort || 'popular'] || 'order[followedCount]=desc');
  }

  if (f.lang === 'ru') p.push('availableTranslatedLanguage[]=ru');
  else if (f.lang === 'en') p.push('availableTranslatedLanguage[]=en');
  else p.push('availableTranslatedLanguage[]=en&availableTranslatedLanguage[]=ru');

  if (f.kind === 'manga') p.push('originalLanguage[]=ja');
  else if (f.kind === 'manhwa') p.push('originalLanguage[]=ko');
  else if (f.kind === 'manhua') p.push('originalLanguage[]=zh&originalLanguage[]=zh-hk');

  if (f.genres?.length) {
    for (const gid of f.genres) {
      const g = GENRES.find((x) => x.id === gid);
      if (g?.md) p.push(`includedTags[]=${g.md}`);
    }
    p.push('includedTagsMode=AND');
  }

  // Separate 18+ Mature (erotica) and Hentai (pornographic)
  if (f.hentai === 'only') {
    p.push('contentRating[]=pornographic');
  } else if (f.adult === 'only') {
    p.push('contentRating[]=erotica');
    if (f.hentai === 'allow') p.push('contentRating[]=pornographic');
  } else {
    p.push('contentRating[]=safe&contentRating[]=suggestive');
    if (f.adult !== 'hide') p.push('contentRating[]=erotica');
    if (f.hentai === 'allow') p.push('contentRating[]=pornographic');
  }

  return p.join('&');
};

export const mangadex: Source = {
  id: 'mangadex',
  supportsExplicitCatalog: true,
  name: 'MangaDex',
  lang: 'multi',

  async popular(page = 1, f: CatalogFilter) {
    const r = await reqJson(`${API}/manga?${buildQuery(page, f)}`);
    const raw = responseList(r);
    const ratings = await fetchRatings(raw.map((d) => d.id));
    return raw.map((d) => toManga(d, ratings));
  },

  async search(q: string, page = 1, f: CatalogFilter) {
    const r = await reqJson(`${API}/manga?${buildQuery(page, f, q)}`);
    const raw = responseList(r);
    const ratings = await fetchRatings(raw.map((d) => d.id));
    return raw.map((d) => toManga(d, ratings));
  },

  async detail(id: string) {
    const [r, ratings] = await Promise.all([
      reqJson(`${API}/manga/${id}?includes[]=cover_art&includes[]=author`),
      fetchRatings([id]),
    ]);
    if (!r?.data?.id) throw new Error('MangaDex: title not found');
    return toManga(r.data, ratings);
  },

  async chapters(id: string, lang: Lang): Promise<Chapter[]> {
    const fetchFeed = async (langs: string[]) => {
      const lq = langs.map((l) => `translatedLanguage[]=${l}`).join('&');
      const all: any[] = [];
      for (let offset = 0; offset < 1500; offset += 500) {
        const url =
          `${API}/manga/${id}/feed?limit=500&offset=${offset}&${lq}` +
          `&order[chapter]=desc&includeEmptyPages=0&includeFuturePublishAt=0` +
          `&contentRating[]=safe&contentRating[]=suggestive&contentRating[]=erotica&contentRating[]=pornographic`;
        const r = await reqJson(url);
        const batch = responseList(r);
        all.push(...batch.filter((c) => c?.id && !c.attributes?.externalUrl && (c.attributes?.pages ?? 1) > 0));
        if (batch.length < 500) break;
      }
      return all;
    };

    const primaryLangs = lang === 'all' ? ['ru', 'en'] : [lang];
    const list = await fetchFeed(primaryLangs);

    const seen = new Set<string>();
    const out: Chapter[] = [];
    for (const c of list) {
      const a = c.attributes || {};
      const key = `${a.translatedLanguage}:${a.volume ?? ''}:${a.chapter ?? c.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        id: c.id,
        number: a.chapter || '',
        volume: a.volume || undefined,
        title: `${a.chapter ? `Гл. ${a.chapter}` : 'Сигл'}${a.title ? ` — ${a.title}` : ''} [${(a.translatedLanguage || '').toUpperCase()}]`,
        date: a.publishAt?.slice(0, 10),
        lang: a.translatedLanguage,
      });
    }
    return out;
  },

  async pages(chapterId: string): Promise<Page[]> {
    const r = await reqJson(`${API}/at-home/server/${chapterId}`);
    const full = Array.isArray(r?.chapter?.data) ? r.chapter.data : [];
    const compressed = Array.isArray(r?.chapter?.dataSaver) ? r.chapter.dataSaver : [];
    const useCompressed = compressed.length > 0 && compressed.length >= full.length;
    const files: unknown[] = useCompressed ? compressed : full;
    const base = typeof r?.baseUrl === 'string' ? r.baseUrl.replace(/\/+$/, '') : '';
    const hash = r?.chapter?.hash;
    if (!/^https?:\/\//i.test(base) || typeof hash !== 'string' || !hash) {
      throw new Error('MangaDex: page server response is incomplete');
    }
    const mode = useCompressed ? 'data-saver' : 'data';
    return files.map((file) => {
      if (typeof file !== 'string' || !file) throw new Error('MangaDex: invalid page filename');
      return { url: `${base}/${mode}/${encodeURIComponent(hash)}/${encodeURIComponent(file)}` };
    });
  },
};

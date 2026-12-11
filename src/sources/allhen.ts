import { HttpError, reqDoc, reqJson } from '../lib/http';
import {
  ALLHEN_WEB,
  allhenHeaders,
  getAllhenCookie,
  requireAllhenSession,
} from '../lib/allhenAuth';
import type { CatalogFilter, Chapter, Lang, Manga, Page, Source } from './types';
import { httpUrl, publicSourceDoc } from './public';
import { allhenChapterId, allhenChapterLink, rememberAllhenReaderParameter } from './allhenLink';

/**
 * AllHentai (https://20.allhen.online/) uses the same engine family as
 * ReadManga: JSON at /api/catalog/search and DOM detail pages. Unlike a Madara
 * theme it needs a logged-in session for chapter page data.
 *
 * Discovered from the live site (22.11.2026):
 *  - GET /api/catalog/search?offset=N&sortType=RATING&q=...
 *      -> { total, limit, offset, list: [{ elementId:{linkName}, name, picUrl, elements:[...] }] }
 *  - title page: .cr-hero-names__main, .cr-hero-poster__img,
 *    .cr-hero-names__alt span, .creation-element-tags__item,
 *    .cr-info-details-item__status, tr.item-row > td > a.chapter-link
 *  - chapter page: guest gate .mtr-message / a.save-mature; when logged in the
 *    reader puts pages into rm_h.readerInit(...) / rm_h.pics and renders
 *    img#mangaPicture with data-original inside .manga-img-placeholder / #fotocontext.
 */

const WEB = ALLHEN_WEB;

const API = `${WEB}/api/catalog/search`;
const REF = `${WEB}/`;

const fixUrl = (raw: string, base = WEB): string => httpUrl(raw, base)?.href || '';

const pickSrc = (el: Element | null | undefined): string => {
  if (!el) return '';
  for (const attr of ['data-original', 'data-src', 'data-cfsrc', 'data-bg', 'src']) {
    const v = el.getAttribute(attr)?.trim();
    if (v && !v.startsWith('data:')) return fixUrl(v);
  }
  return '';
};

const isDeletedPlaceholder = (url: string): boolean =>
  /\/static\/deleted|deleted1\.(?:png|jpg|webp)|deleted_/i.test(url);

const deletedError = (): Error =>
  new Error('AllHentai: окно приложения получило заглушку. Если глава доступна в обычном браузере, откройте её там.');

const loginError = (e?: any): Error => {
  const msg = String(e?.message || e || '');
  if (/401|403|auth|log in|войдите|mature|mtr/i.test(msg)) {
    return new Error('AllHentai: требуется авторизация. Войдите в аккаунт в Настройках и обновите сессию.');
  }
  return new Error(`AllHentai: ${msg || 'не удалось получить данные'}`);
};

interface CatalogItem {
  elementId?: { linkName?: string };
  name?: string;
  picUrl?: string;
  category?: { name?: string };
  elements?: { name?: string }[];
}

const toManga = (m: CatalogItem): Manga => ({
  id: String(m.elementId?.linkName || ''),
  sourceId: 'allhen',
  title: String(m.name || 'Без названия'),
  cover: m.picUrl ? fixUrl(m.picUrl) : '',
  coverReferer: REF,
  tags: (m.elements || []).map((x) => String(x.name || '')).filter(Boolean).slice(0, 16),
  isHentai: true,
  isAdult: true,
  isComics: /комикс|comic/i.test(m.category?.name || ''),
});

async function catalogue(query: string, page: number, sort: string): Promise<Manga[]> {
  const url = new URL(API);
  url.searchParams.set('offset', String(Math.max(0, page - 1) * 30));
  url.searchParams.set('sortType', sort);
  if (query) url.searchParams.set('q', query);
  try {
    const r = await reqJson<{ list?: CatalogItem[] }>(url.href, {
      headers: allhenHeaders({ Accept: 'application/json' }),
    });
    return (r.list || []).map(toManga).filter((m) => m.id);
  } catch (e) {
    throw loginError(e);
  }
}

/** Split a JS call's argument list at top-level commas. */
function splitArgs(src: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = '';
  let escaped = false;
  let start = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === quote) quote = '';
      continue;
    }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '[' || c === '(' || c === '{') depth++;
    else if (c === ']' || c === ')' || c === '}') depth--;
    else if (c === ',' && depth === 0) {
      out.push(src.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(src.slice(start).trim());
  return out;
}

function matchingParen(src: string, open: number): number {
  let depth = 0;
  let quote = '';
  let escaped = false;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === quote) quote = '';
      continue;
    }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function parsePageRows(literal: string): unknown[][] | undefined {
  if (!literal.startsWith('[')) return;
  const json = literal.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|,\s*(?=])/g, (token) => {
    if (token[0] === ',') return '';
    if (token[0] === '"') return token;
    const body = token.slice(1, -1).replace(/\\(?:x[\da-f]{2}|.)|"/gi, (part) => {
      if (part === "\\'") return "'";
      if (part === '"') return '\\"';
      if (/^\\x/i.test(part)) return '\\u00' + part.slice(2);
      return part;
    });
    return '"' + body + '"';
  });
  try {
    const rows: unknown = JSON.parse(json);
    if (Array.isArray(rows) && rows.length && rows.every(Array.isArray)) return rows;
  } catch {
    // Unknown layout. Only parse literal data from the site's scripts.
  }
}

function allhenPageRows(doc: Document): unknown[][] | undefined {
  for (const script of doc.querySelectorAll('script:not([src])')) {
    const text = script.textContent || '';
    for (const match of text.matchAll(/\brm_h\s*\.\s*(?:readerInit|readerDoInit|initReader)\s*\(/g)) {
      const open = match.index! + match[0].length - 1;
      const close = matchingParen(text, open);
      if (close <= open) continue;
      const [first, second] = splitArgs(text.slice(open + 1, close));
      const rows = parsePageRows(second || '') ?? parsePageRows(first || '');
      if (rows) return rows;
    }
  }
}

export function parseAllhenPages(doc: Document, pageUrl: string): Page[] {
  if (doc.querySelector('form.purchase-form, .chapter-paywall')) {
    throw new Error('AllHentai: сайт требует покупку или подписку для этой главы.');
  }
  const scripts = Array.from(doc.querySelectorAll('script:not([src])'), (node) => node.textContent || '').join('\n');
  const explicitlyBlocked = /\bblockedForAnonymous["']?\s*[:=]\s*(?:true\b|!0\b|1\b)/.test(scripts);
  const rows = allhenPageRows(doc);
  const anonymousNotice = !rows && !doc.querySelector('.user-avatar, #mangaPicture') &&
    /useContext\(["']blockedForAnonymous["']\)/.test(scripts);
  if (doc.querySelector('.mtr-message, a.save-mature, form[action*="/internal/auth"]') || explicitlyBlocked || anonymousNotice) {
    throw new Error('AllHentai: сайт просит войти в аккаунт или подтвердить возраст. Затем обновите сессию в настройках.');
  }

  const referer = new URL(pageUrl);
  referer.searchParams.delete('d');
  const asPage = (url: string): Page => ({ url, referer: referer.href, cookie: getAllhenCookie(url) });
  if (rows) {
    const entries = rows.map(([host, , path, , , alternative]) => ({
      primary: typeof host === 'string' && typeof path === 'string' && path ? fixUrl(host + path, pageUrl) : '',
      alternate: typeof alternative === 'string' ? fixUrl(alternative, pageUrl) : '',
    }));
    const rendered = doc.querySelector('#mangaPicture');
    const preview = pickSrc(rendered);
    // The site can publish an alternate URL alongside the one its reader actually uses.
    const primarySelected = Boolean(preview && !isDeletedPlaceholder(preview)
      && preview === entries[0].primary && preview !== entries[0].alternate);
    const urls = entries.map(({ primary, alternate }) => primarySelected ? primary : alternate || primary);
    if (urls.some(isDeletedPlaceholder)) throw deletedError();
    if (urls.some((url) => !url)) throw new Error('AllHentai: источник вернул неполный список страниц.');
    return urls.map(asPage);
  }

  const urls = Array.from(new Set(Array.from(
    doc.querySelectorAll<HTMLImageElement>('#mangaPicture[data-original], img.manga-img[data-original], .manga-img-placeholder img, #fotocontext img'),
    (img) => pickSrc(img),
  ).filter(Boolean)));
  if (urls.some(isDeletedPlaceholder)) throw deletedError();
  if (urls.length) return urls.map(asPage);
  throw new Error('AllHentai: источник не вернул список страниц главы.');
}

export const allhen: Source = {
  id: 'allhen',
  name: 'AllHentai',
  lang: 'ru',
  isAdultSource: true,
  isHentaiSource: true,

  popular(page: number, filter: CatalogFilter) {
    if (filter.hentai === 'hide') return Promise.resolve([]);
    const sortMap: Record<string, string> = {
      popular: 'POPULARITY',
      rating: 'RATING',
      new: 'CREATED',
      chapters: 'CHAPTERS',
    };
    return catalogue('', page, sortMap[filter.sort || 'popular'] || 'POPULARITY');
  },

  search(query: string, page: number, _filter: CatalogFilter) {
    return catalogue(query, page, 'RATING');
  },

  async detail(id: string): Promise<Manga> {
    const doc = await reqDoc(`${WEB}/${encodeURIComponent(id)}`, { headers: allhenHeaders() });
    const title =
      doc.querySelector('.cr-hero-names__main')?.textContent?.trim() ||
      doc.querySelector<HTMLMetaElement>('meta[itemprop="name"]')?.content ||
      id;
    const altTitles = Array.from(doc.querySelectorAll('.cr-hero-names__alt span, #alt-names-dialog .modal-body span'))
      .map((e) => e.textContent?.trim() || '')
      .filter((s) => s && !/^\/+$/.test(s) && s !== '???');
    const description =
      Array.from(doc.querySelectorAll<HTMLMetaElement>('meta[name="description"], meta[itemprop="description"]'))
        .map((m) => m.content?.trim() || '')
        .find(Boolean) || '';
    const tags = Array.from(doc.querySelectorAll('.creation-element-tags__item'))
      .map((e) => e.textContent?.trim() || '')
      .filter(Boolean);
    const status = doc.querySelector('.cr-info-details-item__status[data-production-status]')?.textContent?.trim();
    const author = doc.querySelector('a[href^="/list/person/"]')?.textContent?.trim();
    const rawRating = parseFloat(
      doc.querySelector('.cr-hero-rating__value')?.textContent?.replace(',', '.') || '',
    );
    return {
      id,
      sourceId: 'allhen',
      title,
      altTitles: Array.from(new Set(altTitles)),
      cover: pickSrc(doc.querySelector('.cr-hero-poster__img, .cr-hero-poster img')),
      coverReferer: REF,
      description,
      author,
      status,
      tags,
      rating: Number.isFinite(rawRating) && rawRating > 0 ? Math.min(10, rawRating) : undefined,
      isHentai: true,
      isAdult: true,
      isComics: /комикс|comic/i.test(
        doc.querySelector('.cr-hero-short-details, .cr-hero-container')?.textContent || '',
      ),
    };
  },

  async chapters(id: string, _lang: Lang): Promise<Chapter[]> {
    const doc = await reqDoc(`${WEB}/${encodeURIComponent(id)}`, { headers: allhenHeaders() });
    rememberAllhenReaderParameter(doc);
    const out = new Map<string, Chapter>();
    doc.querySelectorAll('tr.item-row > td.item-title > a.chapter-link[href]').forEach((a) => {
      const link = httpUrl(a.getAttribute('href'), WEB);
      if (link?.origin !== WEB || !link.pathname.startsWith(`/${encodeURIComponent(id)}/`)) return;
      const path = link.pathname.slice(1);
      const chapterId = allhenChapterId(link);
      if (!chapterId || out.has(chapterId)) return;
      const parts = /\/vol(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)(?:\/|$)/i.exec(path);
      const row = a.closest('tr.item-row');
      const raw = row?.querySelector('td.item-title')?.getAttribute('data-num');
      out.set(chapterId, {
        id: chapterId,
        title: a.textContent?.trim() || path,
        volume: parts?.[1],
        number: parts?.[2] ?? (raw && Number.isFinite(Number(raw)) ? String(Number(raw) / 10) : undefined),
        date: row?.querySelector('td.date')?.getAttribute('data-date') || undefined,
        lang: 'ru',
      });
    });
    return [...out.values()];
  },

  async pages(chapterId: string): Promise<Page[]> {
    requireAllhenSession();
    let url = allhenChapterLink(chapterId);
    if (!url) throw new Error('AllHentai: неверный адрес главы.');
    const titleUrl = new URL(url.pathname.split('/')[1], REF).href;
    if (!url.searchParams.has('d')) {
      rememberAllhenReaderParameter(await publicSourceDoc('AllHentai', titleUrl, { headers: allhenHeaders() }));
      url = allhenChapterLink(chapterId) ?? url;
    }
    const pageUrl = url.href;
    const doc = await publicSourceDoc('AllHentai', pageUrl, {
      headers: allhenHeaders({ Accept: 'text/html,application/xhtml+xml', Referer: titleUrl }),
    }).catch((error) => {
      if (!(error instanceof HttpError)) throw error;
      if (error.status === 401) throw loginError(error);
      if (error.status === 403) throw new Error('AllHentai: сайт отклонил запрос главы (HTTP 403). Обновите сессию в настройках.');
      if (error.status === 404) throw new Error('AllHentai: адрес главы недоступен для текущего запроса (HTTP 404).');
      throw new Error(`AllHentai: не удалось загрузить главу (HTTP ${error.status}).`);
    });
    return parseAllhenPages(doc, pageUrl);
  },
};

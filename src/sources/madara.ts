import { httpUrl, publicSourceDoc } from './public';
import { GENRES, type CatalogFilter, type Chapter, type Lang, type Manga, type Page, type Source } from './types';

const pickImg = (el?: Element | null): string => {
  if (!el) return '';
  for (const a of ['data-src', 'data-lazy-src', 'data-cfsrc', 'srcset', 'src']) {
    const v = el.getAttribute(a)?.trim();
    if (v && !v.startsWith('data:')) return v.split(' ')[0];
  }
  return '';
};

const parseRating = (root: Element | Document): number | undefined => {
  const txt =
    root.querySelector('.post-total-rating .score, .score.font-meta, .total_votes, .rate-number')?.textContent?.trim() ||
    '';
  const n = parseFloat(txt);
  if (Number.isFinite(n) && n > 0 && n <= 10) {
    // Madara often uses a 5-star scale; normalize to 10-point scale if <= 5.0
    return n <= 5 ? Number((n * 2).toFixed(1)) : Number(n.toFixed(1));
  }
  return undefined;
};

export function madaraSource(opts: {
  id: string;
  name: string;
  web: string;
  lang: 'ru' | 'en';
  isAdultSource?: boolean;
  isHentaiSource?: boolean;
  archive?: string;
}): Source {
  const ref = opts.web + '/';
  const siteUrl = (value: string | null | undefined) => {
    const url = httpUrl(value, ref);
    return url?.origin === opts.web ? url.href : undefined;
  };
  const docFor = (url: string, extra?: Parameters<typeof publicSourceDoc>[2]) =>
    publicSourceDoc(opts.name, url, { ...extra, headers: { Referer: ref, ...extra?.headers } });
  const titleUrl = (id: string) => {
    const href = siteUrl(id);
    if (!href) throw new Error(`${opts.name}: некорректная ссылка на тайтл или главу`);
    return href;
  };

  const parseList = (doc: Document): Manga[] => {
    const cards = doc.querySelectorAll('.page-item-detail, .c-tabs-item__content, .manga__item');
    const out: Manga[] = [];
    const seen = new Set<string>();
    cards.forEach((c) => {
      const a = c.querySelector<HTMLAnchorElement>('.post-title a, h3 a, h5 a');
      const img = c.querySelector('img');
      const id = siteUrl(a?.getAttribute('href'));
      const title = a?.textContent?.trim();
      if (!id || !title || seen.has(id)) return;
      seen.add(id);
      const badgeText = c.textContent || '';
      const is18 = Boolean(opts.isAdultSource || /18\s*\+|\b(?:adult|mature)\b/i.test(badgeText));
      const isHentai = Boolean(opts.isHentaiSource || /\b(hentai)\b/i.test(badgeText));
      const rawRate = parseRating(c);
      out.push({
        id,
        sourceId: opts.id,
        title,
        cover: httpUrl(pickImg(img), ref)?.href || '',
        coverReferer: ref,
        isAdult: is18 && !isHentai,
        isHentai,
        rating: rawRate,
      });
    });
    return out;
  };

  const parseChaptersFromDoc = (doc: Document | Element, base: string): Chapter[] => {
    const out: Chapter[] = [];
    const seen = new Set<string>();
    doc.querySelectorAll('li.wp-manga-chapter a, .chapter-li a').forEach((a) => {
      const href = httpUrl(a.getAttribute('href'), base)?.href;
      if (!href || !siteUrl(href) || seen.has(href)) return;
      seen.add(href);
      const li = a.closest('li');
      const title = a.textContent?.trim() || 'Chapter';
      const numMatch = title.match(/(?:ch(?:apter)?|гл(?:ава)?|ep(?:isode)?)[\s.#:-]*([0-9]+(?:\.[0-9]+)?)/i) || title.match(/([0-9]+(?:\.[0-9]+)?)/);
      out.push({
        id: href,
        number: numMatch?.[1],
        title,
        date: li?.querySelector('.chapter-release-date')?.textContent?.trim(),
        lang: opts.lang,
      });
    });
    return out;
  };

  return {
    id: opts.id,
    name: opts.name,
    lang: opts.lang,
    isAdultSource: opts.isAdultSource,
    isHentaiSource: opts.isHentaiSource,

    async popular(page = 1, f: CatalogFilter) {
      if (opts.isHentaiSource && f.hentai === 'hide') return [];
      if (!opts.isHentaiSource && f.hentai === 'only') return [];
      if (opts.isAdultSource && !opts.isHentaiSource && f.adult === 'hide') return [];

      const orderMap: Record<string, string> = {
        popular: 'views',
        rating: 'rating',
        new: 'latest',
        chapters: 'views',
      };
      const order = orderMap[f.sort || 'popular'] || 'views';
      let url = opts.archive
        ? `${opts.web}${opts.archive}${page > 1 ? `page/${page}/` : ''}?m_orderby=${order}`
        : `${opts.web}/${page > 1 ? `page/${page}/` : ''}?s=&post_type=wp-manga&m_orderby=${order}`;
      if (f.genres?.length) {
        const g = GENRES.find((x) => x.id === f.genres![0]);
        if (g?.madara) url += `&genre[]=${encodeURIComponent(g.madara)}`;
      }
      if (f.adult === 'only' && !opts.isAdultSource) {
        url += `&adult=1`;
      } else if (f.adult === 'hide' && !opts.isAdultSource) {
        url += `&adult=0`;
      }
      return parseList(await docFor(url));
    },

    async search(q: string, page = 1, f: CatalogFilter) {
      if (opts.isHentaiSource && f.hentai === 'hide') return [];
      if (opts.isAdultSource && !opts.isHentaiSource && f.adult === 'hide') return [];
      const url = `${opts.web}/${page > 1 ? `page/${page}/` : ''}?s=${encodeURIComponent(q)}&post_type=wp-manga`;
      return parseList(await docFor(url));
    },

    async detail(url: string) {
      const doc = await docFor(titleUrl(url));
      const rawTitle = doc.querySelector('.post-title h1, .post-title h3, h1.entry-title')?.textContent?.trim();
      if (!rawTitle) throw new Error(`${opts.name}: карточка тайтла отсутствует`);
      const title = rawTitle.replace(/^(HOT|NEW|UP)\s+/i, '').trim();
      const cover = httpUrl(pickImg(doc.querySelector('.summary_image img')), ref)?.href || '';
      const description =
        doc.querySelector('.summary__content, .description-summary, .manga-excerpt')?.textContent?.trim() || '';
      const author = doc.querySelector('.author-content')?.textContent?.trim();
      const tags = Array.from(doc.querySelectorAll('.genres-content a')).map((a) => a.textContent?.trim() || '');
      const rating = parseRating(doc);
      const alt = doc.querySelector('.alternative .summary-content, .alt-title')?.textContent?.trim() || '';
      const altTitles = alt.split(/\s*[;,]\s*|\s+\/\s+/).filter(Boolean);
      return { id: url, sourceId: opts.id, title, altTitles, cover, coverReferer: ref, description, author, tags, rating,
        isHentai: Boolean(opts.isHentaiSource || tags.some((tag) => /\bhentai\b/i.test(tag))),
        isAdult: opts.isAdultSource };
    },

    async chapters(url: string, lang: Lang): Promise<Chapter[]> {
      if (lang !== 'all' && lang !== opts.lang) return [];
      const base = titleUrl(url);
      const doc = await docFor(base);
      const mainContainer = doc.querySelector(
        '.page-content-listing, #manga-chapters-holder, .listing-chapters_wrap, .main-col-inner',
      );
      let out = mainContainer ? parseChaptersFromDoc(mainContainer, base) : [];

      if (out.length <= 1) {
        const cleanUrl = new URL(base);
        cleanUrl.search = '';
        cleanUrl.hash = '';
        cleanUrl.pathname = cleanUrl.pathname.replace(/\/?$/, '/');
        try {
          const ajaxDoc = await docFor(new URL('ajax/chapters/', cleanUrl).href, {
            method: 'POST',
            headers: { Referer: url, Origin: opts.web, 'X-Requested-With': 'XMLHttpRequest' },
          });
          const parsed = parseChaptersFromDoc(ajaxDoc, base);
          if (parsed.length > out.length) out = parsed;
        } catch {}
      }

      if (out.length <= 1) {
        const postId =
          doc.querySelector('#manga-chapters-holder')?.getAttribute('data-id') ||
          doc.querySelector('input.rating-post-id')?.getAttribute('value') ||
          doc.body?.className.match(/postid-(\d+)/)?.[1];
        if (postId) {
          try {
            const ajaxDoc = await docFor(`${opts.web}/wp-admin/admin-ajax.php`, {
              method: 'POST',
              headers: {
                Referer: url,
                Origin: opts.web,
                'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                'X-Requested-With': 'XMLHttpRequest',
              },
              body: `action=manga_get_chapters&manga=${encodeURIComponent(postId)}`,
            });
            const parsed = parseChaptersFromDoc(ajaxDoc, base);
            if (parsed.length > out.length) out = parsed;
          } catch {}
        }
      }

      if (!mainContainer && !out.length) throw new Error(`${opts.name}: блок глав отсутствует`);
      return out;
    },

    async pages(chapterUrl: string): Promise<Page[]> {
      const referer = titleUrl(chapterUrl);
      const doc = await docFor(referer);
      const imgs = doc.querySelectorAll('.reading-content img, .page-break img');
      const urls = Array.from(imgs, (img) => httpUrl(pickImg(img), referer)?.href).filter(Boolean) as string[];
      if (!urls.length) throw new Error(`${opts.name}: изображения главы недоступны`);
      return [...new Set(urls)].map((url) => ({ url, referer }));
    },
  };
}

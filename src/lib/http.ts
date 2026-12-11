import type { Page } from '../sources/types';
import { androidRequest, isAndroid } from './android';

declare global {
  interface Window {
    __RUST_BACKEND__?: boolean;
    ipc?: { postMessage(message: string): void };
    api?: {
      http(
        url: string,
        opts?: { method?: string; headers?: Record<string, string>; body?: string },
      ): Promise<{ status: number; ok: boolean; text: string }>;
      downloadChapter?(payload: {
        manga_title: string;
        chapter_title: string;
        pages: { url: string; referer?: string }[];
        upscale?: string;
      }): Promise<DownloadResult>;
      openFolder?(path?: string): Promise<void>;
    };
  }
}

export interface ReqOpts {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

const isRust = () => typeof window !== 'undefined' && Boolean(window.__RUST_BACKEND__);
const hasElectron = () => typeof window !== 'undefined' && Boolean(window.api);

export const isBrowserCheck = (html: string): boolean =>
  /id=["']challenge-form|\/cdn-cgi\/challenge-platform|turnstile\/v0\/api\.js\?onload=__gtr|^Bot challenge not passed\b|(?:<title[^>]*>[^<]*)(?:making sure you.{0,12}re not a bot|just a moment|checking your browser)/i.test(html);

export class HttpError extends Error {
  readonly browserCheck: boolean;

  constructor(readonly status: number, url: string, response: string) {
    super(`HTTP ${status} — ${url}`);
    this.browserCheck = isBrowserCheck(response) || /challenges\.cloudflare\.com\/turnstile/i.test(response);
  }
}

export async function reqText(url: string, opts?: ReqOpts): Promise<string> {
  if (isAndroid()) {
    const { status, text } = await androidRequest<{ status: number; text: string }>('http', { url, opts });
    if (status < 200 || status >= 300) throw new HttpError(status, url, text);
    return text;
  }
  if (isRust()) {
    const r = await fetch('http://mhttp.localhost/proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, opts }),
    });
    const status = Number(r.headers.get('x-upstream-status') || r.status);
    const text = await r.text();
    if (status < 200 || status >= 300) throw new HttpError(status, url, text);
    return text;
  }
  if (window.api?.http) {
    const res = await window.api.http(url, opts);
    if (!res.ok) throw new HttpError(res.status, url, res.text);
    return res.text;
  }
  const r = await fetch(url, opts);
  const text = await r.text();
  if (!r.ok) throw new HttpError(r.status, url, text);
  return text;
}

export async function reqJson<T = any>(url: string, opts?: ReqOpts): Promise<T> {
  const text = await reqText(url, { ...opts, headers: { Accept: 'application/json', ...opts?.headers } });
  if (isBrowserCheck(text)) throw new HttpError(403, url, text);
  if (text.trimStart().startsWith('<')) throw new SyntaxError(`${new URL(url).hostname}: сервер вернул HTML вместо JSON`);
  return JSON.parse(text);
}

export async function reqDoc(url: string, opts?: ReqOpts): Promise<Document> {
  const html = await reqText(url, opts);
  return new DOMParser().parseFromString(html, 'text/html');
}

export const proxied = (url?: string, referer?: string, upscale?: string, cookie?: string) => {
  if (!url) return '';
  if (isAndroid()) {
    if (url.startsWith(location.origin + '/offline?')) return url;
    return `/image?url=${encodeURIComponent(url)}&referer=${encodeURIComponent(referer || '')}`;
  }
  const up = upscale && upscale !== 'off' ? `&up=${encodeURIComponent(upscale)}` : '';
  const ref = referer ? `&r=${encodeURIComponent(referer)}` : '';
  const ck = cookie ? `&c=${encodeURIComponent(cookie)}` : '';
  if (isRust()) {
    if (url.startsWith('http://mimg.localhost/offline?')) return url;
    return `http://mimg.localhost/img?v=2&u=${encodeURIComponent(url)}${ref}${up}${ck}`;
  }
  if (hasElectron()) {
    return `mimg://img/?u=${encodeURIComponent(url)}${ref}${up}${ck}`;
  }
  return url;
};

export async function offlinePages(path: string): Promise<Page[]> {
  if (isAndroid()) {
    const { pages } = await androidRequest<{ pages: string[] }>('offline', { id: path });
    return pages.map((page) => ({ url: `${location.origin}/offline?id=${encodeURIComponent(path)}&page=${encodeURIComponent(page)}` }));
  }
  if (!isRust()) return [];
  const response = await fetch('http://mhttp.localhost/offline-pages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path }),
  });
  if (!response.ok) return [];
  const { pages }: { pages: string[] | null } = await response.json();
  return (pages || []).map((file) => ({ url: `http://mimg.localhost/offline?path=${encodeURIComponent(file)}` }));
}

export interface CacheStats { bytes: number; files: number }

export async function configureCache(limitMb: number, ttlDays: number): Promise<void> {
  if (!isRust()) return;
  await fetch('http://mhttp.localhost/configure-cache', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ limitMb, ttlDays }),
  }).catch(() => {});
}

export async function getCacheStats(): Promise<CacheStats> {
  if (!isRust()) return { bytes: 0, files: 0 };
  try {
    const r = await fetch('http://mhttp.localhost/cache-stats');
    return await r.json();
  } catch {
    return { bytes: 0, files: 0 };
  }
}

export async function clearImageCache(): Promise<CacheStats> {
  if (!isRust()) return { bytes: 0, files: 0 };
  try {
    const r = await fetch('http://mhttp.localhost/clear-cache', { method: 'POST' });
    return await r.json();
  } catch {
    return { bytes: 0, files: 0 };
  }
}

export async function prepareChapter(
  pages: Page[],
  upscale?: string,
): Promise<void> {
  if (!isRust() || !upscale || upscale === 'off' || !pages.length) return;
  try {
    await fetch('http://mhttp.localhost/prepare-chapter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pages: pages.map((p) => ({ url: p.url, referer: p.referer, cookie: p.cookie })),
        upscale,
      }),
    });
  } catch {
    // processing is best-effort; Reader still shows originals
  }
}

export interface DownloadResult {
  ok: boolean;
  dir: string;
  cbz: string;
  count: number;
  error?: string;
}

export async function downloadChapterToDisk(
  mangaTitle: string,
  chapterTitle: string,
  pages: Page[],
  upscale?: string,
): Promise<DownloadResult> {
  const payload = {
    manga_title: mangaTitle,
    chapter_title: chapterTitle,
    pages: pages.map((p) => ({ url: p.url, referer: p.referer, cookie: p.cookie })),
    upscale: upscale || 'off',
  };
  if (isAndroid()) return androidRequest<DownloadResult>('download', payload);
  if (isRust()) {
    const r = await fetch('http://mhttp.localhost/download-chapter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return r.json();
  }
  if (window.api?.downloadChapter) {
    return window.api.downloadChapter(payload);
  }
  return { ok: false, dir: '', cbz: '', count: 0, error: 'Not supported on this platform' };
}

/** Translation of title descriptions (not the removed page OCR feature). */
export async function translateTextApi(text: string, targetLang: string): Promise<string> {
  if (!text.trim()) return text;
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(text)}`;
    const arr = await reqJson<any[]>(url);
    if (Array.isArray(arr?.[0])) {
      return arr[0].map((seg: any) => seg?.[0] || '').join('') || text;
    }
  } catch {
    // ignore
  }
  return text;
}

export async function openDownloadsFolder(path = ''): Promise<void> {
  if (isRust()) {
    await fetch('http://mhttp.localhost/open-folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    }).catch(() => {});
    return;
  }
  if (window.api?.openFolder) {
    await window.api.openFolder(path).catch(() => {});
  }
}

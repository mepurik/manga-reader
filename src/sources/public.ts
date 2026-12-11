import { HttpError, isBrowserCheck, reqText } from '../lib/http';

export class SourceAccessError extends Error {
  constructor(name: string) {
    super(`${name}: сайт требует проверки в браузере`);
  }
}

export async function publicSourceDoc(name: string, url: string, opts?: Parameters<typeof reqText>[1]): Promise<Document> {
  let html: string;
  try {
    html = await reqText(url, opts);
  } catch (error) {
    if (error instanceof HttpError && error.browserCheck) {
      throw new SourceAccessError(name);
    }
    throw error;
  }
  if (isBrowserCheck(html)) throw new SourceAccessError(name);
  if (!html.trim()) throw new Error(`${name}: получена пустая страница`);
  return new DOMParser().parseFromString(html, 'text/html');
}

export function httpUrl(value: string | null | undefined, base: string): URL | undefined {
  if (!value?.trim()) return;
  try {
    const url = new URL(value.trim(), base);
    if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) return url;
  } catch {}
}

export function encodedChapterPath(id: string): string | undefined {
  try {
    const segments = id.split('/').map(decodeURIComponent);
    if (segments.length < 2 || segments.some((part) => !part || part === '.' || part === '..' || /[/\\]/.test(part))) return;
    return segments.map(encodeURIComponent).join('/');
  } catch {
    return undefined;
  }
}

export function encodedChapterLink(id: string): string | undefined {
  const queryAt = id.indexOf('?');
  const path = encodedChapterPath(queryAt < 0 ? id : id.slice(0, queryAt));
  if (!path) return;
  const query = queryAt < 0 ? '' : id.slice(queryAt + 1);
  return query && !/[#\r\n]/.test(query) ? `${path}?${query}` : path;
}

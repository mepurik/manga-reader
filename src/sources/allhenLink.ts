import { ALLHEN_WEB, subscribeAllhenAuth } from '../lib/allhenAuth';
import { encodedChapterLink } from './public';

let readerParameter: string | undefined;
let subscribed = false;
const valid = /^[A-Za-z0-9_-]+={0,2}$/;

export function rememberAllhenReaderParameter(doc: Document) {
  if (!subscribed && typeof window.addEventListener === 'function') {
    subscribeAllhenAuth(() => { readerParameter = undefined; });
    subscribed = true;
  }
  for (const script of doc.querySelectorAll('script:not([src])')) {
    const value = script.textContent?.match(/\buser_hash["']?\s*[:=]\s*(["'])([A-Za-z0-9_-]+={0,2})\1/)?.[2];
    if (value) {
      readerParameter = value;
      return;
    }
  }
}

export function allhenChapterLink(id: string): URL | undefined {
  const path = encodedChapterLink(id);
  if (!path) return;
  const url = new URL(path, ALLHEN_WEB + '/');
  if (!url.searchParams.has('d') && readerParameter) url.searchParams.set('d', readerParameter);
  return url;
}

export function allhenChapterId(link: URL): string | undefined {
  const value = link.searchParams.get('d');
  if (!link.searchParams.has('d')) return encodedChapterLink(link.pathname.slice(1) + link.search);
  if (value && valid.test(value)) readerParameter = value;
  const query = new URLSearchParams(link.search);
  query.delete('d');
  return encodedChapterLink(link.pathname.slice(1) + (query.size ? '?' + query.toString() : ''));
}

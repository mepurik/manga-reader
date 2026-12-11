import type { Manga } from '../sources/types';
import type { Bookmark, HistoryItem } from './store';

export interface ReadingData {
  library: Manga[];
  history: HistoryItem[];
  bookmarks: Bookmark[];
  readChapters: Record<string, Record<string, number>>;
}

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const string = (value: unknown) => typeof value === 'string' && value.length > 0;
const natural = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const manga = (value: unknown) => record(value) && string(value.id) && string(value.sourceId) &&
  string(value.title) && typeof value.cover === 'string' &&
  (value.altTitles === undefined || (Array.isArray(value.altTitles) && value.altTitles.every(string))) &&
  (value.tags === undefined || (Array.isArray(value.tags) && value.tags.every(string)));
const entry = (value: unknown) => record(value) && manga(value.manga) &&
  string(value.chapterId) && typeof value.chapterTitle === 'string' && natural(value.page) && natural(value.at);
const safeKey = (key: string) => !['__proto__', 'constructor', 'prototype'].includes(key);

export function readBackup(text: string): ReadingData {
  const parsed: unknown = JSON.parse(text);
  if (!record(parsed) || parsed.format !== 'MangaReader' || parsed.version !== 1 || !record(parsed.data)) {
    throw new Error('Unsupported MangaReader backup');
  }
  const { library, history, bookmarks, readChapters } = parsed.data;
  if (!Array.isArray(library) || !library.every(manga) ||
      !Array.isArray(history) || !history.every(entry) ||
      !Array.isArray(bookmarks) || !bookmarks.every((item) =>
        entry(item) && string(item.id) && natural(item.chapterIndex) &&
        (item.note === undefined || typeof item.note === 'string')) ||
      !record(readChapters) || !Object.entries(readChapters).every(([key, chapters]) =>
        safeKey(key) && record(chapters) && Object.entries(chapters).every(([id, at]) => safeKey(id) && natural(at)))) {
    throw new Error('Invalid MangaReader backup');
  }
  return { library, history, bookmarks, readChapters } as ReadingData;
}

export function writeBackup({ library, history, bookmarks, readChapters }: ReadingData): string {
  return JSON.stringify({ format: 'MangaReader', version: 1, data: { library, history, bookmarks, readChapters } }, null, 2);
}

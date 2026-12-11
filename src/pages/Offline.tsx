import type { Nav } from '../App';
import { removeDownload, retryDownload, setDownloadsPaused, useDownloadQueue } from '../lib/downloadQueue';
import { openDownloadsFolder } from '../lib/http';
import { getDisplayTitle } from '../lib/i18n';
import { isAndroid } from '../lib/android';
import { mkey, useStore } from '../lib/store';
import type { Chapter, Manga } from '../sources/types';

export default function Offline({ nav }: { nav: Nav }) {
  const { offline, history, bookmarks, downloadedChapters, profile, uiLang, t } = useStore();
  const { jobs, paused } = useDownloadQueue();
  const ru = uiLang === 'ru';
  const groups = new Map<string, { manga: Manga; chapters: Chapter[] }>();
  const entries = new Map(Object.entries(offline));
  for (const item of [...history, ...bookmarks]) {
    const key = mkey(item.manga);
    const chapter = { id: item.chapterId, title: item.chapterTitle };
    const identity = JSON.stringify([key, chapter.id]);
    if (downloadedChapters[key]?.[chapter.id] && !entries.has(identity)) {
      entries.set(identity, { manga: item.manga, chapter });
    }
  }
  for (const { manga, chapter } of entries.values()) {
    const key = mkey(manga);
    const group = groups.get(key) || { manga, chapters: [] };
    group.chapters.push(chapter);
    groups.set(key, group);
  }
  return <section>
    <h2 className="h">{ru ? 'Офлайн и загрузки' : 'Offline and downloads'}</h2>
    <div className="toolbar">
      <button className="btn" onClick={() => setDownloadsPaused(!paused)}>
        {paused ? (ru ? 'Возобновить очередь' : 'Resume queue') : (ru ? 'Пауза после текущей главы' : 'Pause after current chapter')}
      </button>
      {!isAndroid() && <button className="btn" onClick={() => openDownloadsFolder()}>{t('open_downloads')}</button>}
    </div>
    {jobs.filter((job) => job.profileId === profile.id).map((job) => <div className="panel" key={job.key}>
      <p>{job.label} · {job.status === 'running' ? t('downloading') : job.status === 'waiting'
        ? (ru ? 'В очереди' : 'Queued') : (ru ? 'Ошибка' : 'Failed')}</p>
      {job.error && <p className="muted">{job.error}</p>}
      {job.status === 'failed' && <button className="btn" onClick={() => retryDownload(job.key)}>{t('retry_source')}</button>}
      {job.status !== 'running' && <button className="btn" onClick={() => removeDownload(job.key)}>{ru ? 'Убрать из очереди' : 'Remove from queue'}</button>}
    </div>)}
    {groups.size === 0 && <p className="muted">{ru ? 'Скачайте главу со страницы тайтла.' : 'Download a chapter from its title page.'}</p>}
    {[...groups.values()].map(({ manga, chapters }) => {
      const ordered = [...chapters].sort((a, b) => Number(b.volume || 0) - Number(a.volume || 0) ||
        Number(b.number) - Number(a.number) || b.title.localeCompare(a.title, uiLang, { numeric: true }));
      return <div className="panel" key={mkey(manga)}>
        <h3>{getDisplayTitle(manga, uiLang)}</h3>
        <div className="chlist">{ordered.map((chapter, i) => <button className="chrow" key={chapter.id}
          onClick={() => nav.read(manga, ordered, i)}>{chapter.title}</button>)}</div>
      </div>;
    })}
  </section>;
}

import { useRef, useState } from 'react';
import type { Nav } from '../App';
import { getDisplayTitle } from '../lib/i18n';
import { mkey, useStore } from '../lib/store';
import { findSource } from '../sources';
import { withParserTimeout } from '../sources/match';
import { sourceFailure } from '../sources/sourceFailure';
import type { Chapter, Manga } from '../sources/types';

interface Update {
  title: Manga;
  source: Manga;
  chapters: Chapter[];
  index: number;
}

export default function Updates({ nav }: { nav: Nav }) {
  const { library, updateSources, updateBaselines, rememberUpdateBaselines, history, isChapterRead, uiLang, settings, t } = useStore();
  const ru = uiLang === 'ru';
  const [updates, setUpdates] = useState<Update[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  const running = useRef(false);

  const refresh = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    const result: Update[] = [];
    const failed: string[] = [];
    const seen = new Set<string>();
    const baselines: Record<string, string> = {};
    try {
      for (const title of library) {
        const key = title.anilistId ? `anilist:${title.anilistId}` : mkey(title);
        if (seen.has(key)) continue;
        const source = updateSources[mkey(title)] ?? (findSource(title.sourceId) ? title :
          history.find((entry) => title.anilistId && entry.manga.anilistId === title.anilistId)?.manga);
        const adapter = source && findSource(source.sourceId);
        if (!source || !adapter) {
          failed.push(`${getDisplayTitle(title, uiLang)} · ${ru ? 'Выберите источник на странице тайтла' : 'Select a source on the title page'}`);
          continue;
        }
        seen.add(key);
        try {
          const chapters = await withParserTimeout(adapter.chapters(source.id, settings.lang));
          if (!chapters.length) continue;
          const last = history.find((entry) => mkey(entry.manga) === mkey(source));
          const lastIndex = last ? chapters.findIndex((chapter) => chapter.id === last.chapterId) : -1;
          const sourceKey = JSON.stringify([mkey(source), settings.lang]);
          const baseline = updateBaselines[sourceKey];
          const baselineIndex = chapters.findIndex((chapter) => chapter.id === baseline);
          const boundary = baselineIndex >= 0 ? baselineIndex : lastIndex;
          if (baselineIndex < 0) baselines[sourceKey] = lastIndex >= 0 ? chapters[lastIndex].id : chapters[0].id;
          const index = chapters.findIndex((chapter, i) => i < boundary && !isChapterRead(source, chapter));
          if (index >= 0) result.push({ title, source, chapters, index });
        } catch (error) {
          failed.push(`${getDisplayTitle(title, uiLang)} · ${adapter.name}: ${sourceFailure(error, uiLang)}`);
        }
      }
      setUpdates(result);
      setErrors(failed);
      setChecked(true);
      if (Object.keys(baselines).length) rememberUpdateBaselines(baselines);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return <section>
    <div className="toolbar">
      <h2 className="h">{ru ? 'Новые главы' : 'New chapters'}</h2>
      <button className="btn primary" disabled={busy || !library.length} onClick={() => void refresh()}>
        {busy ? t('loading') : (ru ? 'Проверить библиотеку' : 'Check library')}
      </button>
    </div>
    {checked && !updates.length && <p className="muted">{ru ? 'Новых глав с последней позиции нет. Для новых подписок запомнена текущая глава.' : 'No chapters after the last known position. New follows start at the current chapter.'}</p>}
    <div className="chlist">{updates.map(({ title, source, chapters, index }) => (
      <button className="chrow" key={mkey(title)} onClick={() => nav.read(source, chapters, index)}>
        <strong>{getDisplayTitle(title, uiLang)}</strong><span>{chapters[index].title}</span>
      </button>
    ))}</div>
    {errors.length > 0 && <details>
      <summary>{ru ? 'Не удалось проверить' : 'Could not check'} ({errors.length})</summary>
      <ul>{errors.map((error, i) => <li key={i}>{error}</li>)}</ul>
    </details>}
  </section>;
}

import { useState } from 'react';
import { readBackup, writeBackup, type ReadingData } from '../lib/readingBackup';
import { useStore } from '../lib/store';
import { androidRequest, isAndroid } from '../lib/android';

export default function ReadingBackup() {
  const store = useStore();
  const ru = store.uiLang === 'ru';
  const [preview, setPreview] = useState<ReadingData>();
  const [message, setMessage] = useState('');

  const exportBackup = () => {
    if (isAndroid()) {
      void androidRequest('backup', { contents: writeBackup(store) }).catch(() =>
        setMessage(ru ? 'Не удалось сохранить копию.' : 'Could not save the backup.'));
      return;
    }
    const url = URL.createObjectURL(new Blob([writeBackup(store)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `MangaReader-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return <section className="panel">
    <h3>{ru ? 'Резервная копия профиля' : 'Profile backup'}</h3>
    <div className="row" style={{ flexWrap: 'wrap' }}>
      <button className="btn" onClick={exportBackup}>{ru ? 'Сохранить копию' : 'Export backup'}</button>
      <input type="file" accept=".json,application/json" aria-label={ru ? 'Выбрать резервную копию' : 'Select backup'}
        onChange={async (event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          setPreview(undefined);
          setMessage('');
          if (!file) return;
          try {
            if (file.size > 10 * 1024 * 1024) throw new Error();
            setPreview(readBackup(await file.text()));
          } catch {
            setMessage(ru ? 'Не удалось прочитать копию MangaReader.' : 'Could not read the MangaReader backup.');
          }
        }} />
    </div>
    {preview && <div>
      <p>{ru ? 'Тайтлы / закладки / позиции чтения' : 'Titles / bookmarks / reading positions'}: {preview.library.length} / {preview.bookmarks.length} / {preview.history.length}</p>
      <button className="btn primary" onClick={() => {
        store.restoreReadingData(preview);
        setPreview(undefined);
        setMessage(ru ? 'Данные объединены с текущим профилем.' : 'Data merged into the current profile.');
      }}>{ru ? 'Объединить с профилем' : 'Merge into profile'}</button>
    </div>}
    {message && <p role="status">{message}</p>}
  </section>;
}

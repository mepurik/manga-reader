import { openSourceReader, type SourceReaderTarget } from '../sources/readerWindow';
import { useStore } from '../lib/store';
import Icon from './Icon';
import { androidRequest, isAndroid } from '../lib/android';
import { useState } from 'react';

export default function SourceReaderButton({ target, external = false, titlePage = false }: {
  target?: SourceReaderTarget; external?: boolean; titlePage?: boolean;
}) {
  const { t, uiLang } = useStore();
  const [failed, setFailed] = useState(false);
  if (!target) return null;
  if (external) {
    const label = titlePage
      ? (uiLang === 'ru' ? 'Открыть тайтл в браузере' : 'Open title in browser')
      : (uiLang === 'ru' ? 'Открыть главу в браузере' : 'Open chapter in browser');
    if (!window.__RUST_BACKEND__) return <a className="btn small-btn" href={target.url}>{label}</a>;
    return <button className="btn small-btn" onClick={() =>
      window.ipc?.postMessage(JSON.stringify({ action: 'open-source-browser', ...target }))
    }>{label}</button>;
  }
  if (isAndroid() && target.sourceId === 'allhen') return <>
    <button className="btn small-btn" onClick={() => {
      setFailed(false);
      void androidRequest('allhen-reader', { url: target.url, ru: uiLang === 'ru' }).catch(() => setFailed(true));
    }}><Icon name="book" size={14} /> {t('open_source_reader')} · AllHentai</button>
    {failed && <span role="alert">{uiLang === 'ru' ? 'Не удалось открыть AllHentai.' : 'Could not open AllHentai.'}</span>}
  </>;
  if (isAndroid()) return <a className="btn small-btn" href={target.url}>
    <Icon name="book" size={14} /> {t('open_source_reader')}
  </a>;
  if (!window.ipc) return null;
  return (
    <button className="btn small-btn" onClick={() => openSourceReader(target)}>
      <Icon name="book" size={14} /> {t('open_source_reader')}
    </button>
  );
}

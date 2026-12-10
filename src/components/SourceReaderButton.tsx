import { openSourceReader, type SourceReaderTarget } from '../sources/readerWindow';
import { useStore } from '../lib/store';
import Icon from './Icon';

export default function SourceReaderButton({ target }: { target?: SourceReaderTarget }) {
  const { t } = useStore();
  if (!target || !window.ipc) return null;
  return (
    <button className="btn small-btn" onClick={() => openSourceReader(target)}>
      <Icon name="book" size={14} /> {t('open_source_reader')}
    </button>
  );
}

import type { Manga } from '../sources/types';
import { proxied } from '../lib/http';
import { mangaPresentation } from '../sources';
import { useStore } from '../lib/store';
import { getDisplayTitle } from '../lib/i18n';
import Icon from './Icon';

export default function MangaGrid({
  items,
  onPick,
  onRemove,
}: {
  items: Manga[];
  onPick: (m: Manga) => void;
  onRemove?: (m: Manga) => void;
}) {
  const { uiLang } = useStore();

  return (
    <div className="grid">
      {items.map((item) => {
        const m = mangaPresentation(item);
        const displayTitle = getDisplayTitle(m, uiLang);

        return (
          <div key={`${m.sourceId}:${m.id}`} className="card">
            <button type="button" className="card-open" aria-label={displayTitle} onClick={() => onPick(item)} />
            <div className="cover">
              {m.cover && <img src={proxied(m.cover, m.coverReferer)} loading="lazy" alt={displayTitle} />}
              {m.isHentai ? (
                <span className="badge nsfw">HENTAI</span>
              ) : m.isAdult ? (
                <span className="badge adult">18+</span>
              ) : null}
              {m.rating && m.rating > 0 ? (
                <span className="badge rate">
                  <Icon name="star" size={12} /> {m.rating.toFixed(1)}
                </span>
              ) : null}
            </div>
            {onRemove && (
              <button type="button" className="cardremove" aria-label={uiLang === 'ru' ? 'Убрать из библиотеки' : 'Remove from library'} onClick={() => onRemove(item)}>
                <Icon name="trash" size={15} />
              </button>
            )}
            <div className="ctitle" title={displayTitle}>
              {displayTitle}
            </div>
            {m.tags && m.tags.length > 0 && (
              <div className="ctags" title={m.tags.join(' · ')}>
                {m.tags.slice(0, 2).join(' · ')}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

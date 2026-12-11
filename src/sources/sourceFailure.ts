import { HttpError } from '../lib/http';
import { SourceAccessError } from './public';
import type { UILang } from './types';

export function sourceFailure(error: unknown, lang: UILang): string {
  const ru = lang === 'ru';
  const message = error instanceof Error ? error.message : String(error);
  const status = error instanceof HttpError ? error.status : undefined;
  if (error instanceof SourceAccessError || (error instanceof HttpError && error.browserCheck)) {
    return ru ? 'Сайт просит пройти проверку. Откройте источник в окне приложения.' : 'The site requires a browser check. Open the source in the app.';
  }
  if (status === 401) return ru ? 'Сайт просит войти в аккаунт.' : 'The site requires sign-in.';
  if (status === 403) return ru ? 'Сайт ограничил доступ. Проверьте главу в окне источника.' : 'The site denied access. Check the chapter in the source window.';
  if (status === 404 || status === 410) return ru ? 'Страница у источника недоступна.' : 'The source page is unavailable.';
  if (status === 429) return ru ? 'Сайт ограничил частоту запросов. Повторите позже.' : 'The site rate limited the request. Try again later.';
  if (status && status >= 500) return ru ? `Сайт временно недоступен (HTTP ${status}).` : `The site is temporarily unavailable (HTTP ${status}).`;
  if (/timed out|failed to fetch|network error/i.test(message)) {
    return ru ? 'Сайт не ответил. Проверьте подключение и повторите.' : 'The site did not respond. Check your connection and retry.';
  }
  if (error instanceof SyntaxError || /формат|manifest|неполный список/i.test(message)) {
    return ru ? `Парсер не смог прочитать ответ сайта. ${message}` : `The parser could not read the site's response. ${message}`;
  }
  return message;
}

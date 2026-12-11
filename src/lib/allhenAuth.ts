import { androidRequest, isAndroid } from './android';

/**
 * AllHentai session handling.
 *
 * The user logs in inside the existing Rust account WebView. That WebView's
 * cookie header (read by the Rust account bridge) is delivered
 * through the `account-page-result` CustomEvent and kept ONLY in memory here.
 * Credentials are never stored in localStorage or logged.
 */

export const ALLHEN_WEB = 'https://20.allhen.online';

let sessionCookie = '';
let androidSession = false;

const notify = () => window.dispatchEvent(new CustomEvent('allhen-auth-changed', {
  detail: { loggedIn: hasAllhenSession() },
}));

function updateAndroidSession(available: boolean) {
  androidSession = available;
  notify();
}

type AuthDetail = { sourceId?: string; cookies?: string; page?: string };

export function initAllhenAuth(): () => void {
  const onResult = (e: Event) => {
    const detail = (e as CustomEvent<AuthDetail>).detail;
    if (!detail || detail.sourceId !== 'allhen') return;
    sessionCookie = typeof detail.cookies === 'string' ? detail.cookies : '';
    notify();
  };
  window.addEventListener('account-page-result', onResult);
  if (isAndroid()) {
    window.mangaAllhenSession = updateAndroidSession;
  }
  readAllhenCookies();
  return () => {
    window.removeEventListener('account-page-result', onResult);
    delete window.mangaAllhenSession;
  };
}

export function subscribeAllhenAuth(cb: (loggedIn: boolean) => void): () => void {
  const listener = () => cb(hasAllhenSession());
  window.addEventListener('allhen-auth-changed', listener);
  listener();
  return () => window.removeEventListener('allhen-auth-changed', listener);
}

export const hasAllhenSession = () => isAndroid() ? androidSession : Boolean(sessionCookie);
export const getAllhenCookie = (url: string) => new URL(url).origin === ALLHEN_WEB ? sessionCookie : undefined;

/** Headers for every AllHentai text/JSON request that must use the session. */
export function allhenHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    Referer: ALLHEN_WEB + '/',
    Origin: ALLHEN_WEB,
    ...(sessionCookie ? { Cookie: sessionCookie } : {}),
    ...extra,
  };
}

export async function openAllhenAccount(ru = true): Promise<void> {
  if (isAndroid()) {
    await androidRequest('allhen-open', { ru });
    return;
  }
  window.ipc?.postMessage(JSON.stringify({ action: 'open-account', sourceId: 'allhen' }));
}

/** Read the full cookie jar (including HttpOnly) from the account WebView2. */
export function readAllhenCookies(): void {
  if (isAndroid()) {
    void androidRequest<{ available: boolean }>('allhen-session', {}).then(
      ({ available }) => updateAndroidSession(available), () => updateAndroidSession(false),
    );
    return;
  }
  window.ipc?.postMessage(JSON.stringify({ action: 'read-account-cookies', sourceId: 'allhen' }));
}

export function requireAllhenSession(): void {
  if (!hasAllhenSession()) {
    throw new Error('AllHentai: войдите в аккаунт через «Войти в AllHentai» в Настройках и нажмите «Обновить сессию».');
  }
}

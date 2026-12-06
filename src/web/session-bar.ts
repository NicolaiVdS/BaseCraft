// A small fixed bar over the page: who is signed in and a Sign out button (G2). Outside React, so the desktop renderer stays as it is.
const OUT: Record<string, string> = { en: 'Sign out', fr: 'Se déconnecter', de: 'Abmelden', es: 'Cerrar sesión', it: 'Esci', pt: 'Terminar sessão', nl: 'Afmelden', pl: 'Wyloguj', ja: 'サインアウト', ko: '로그아웃', zh: '退出' };

const STOPPING: Record<string, string> = { en: 'The server is stopping: save your work.', fr: "Le serveur va s'arrêter : enregistrez votre travail.", de: 'Der Server wird beendet: Speichern Sie Ihre Arbeit.', es: 'El servidor se va a detener: guarde su trabajo.', it: 'Il server si sta arrestando: salvate il lavoro.', pt: 'O servidor vai parar: salve o seu trabalho.', nl: 'De server stopt: sla uw werk op.', pl: 'Serwer się zatrzymuje: zapisz pracę.', ja: 'サーバーを停止します。作業を保存してください。', ko: '서버가 곧 중지됩니다. 작업을 저장하세요.', zh: '服务器即将停止，请保存您的工作。' };
/** G8: the desktop that serves this base is stopping (push `serverStopping`): a banner, the page stays. */
export function showStopping(doc: Document = document): void {
  if (doc.querySelector('[data-testid="web-stopping"]')) return;
  const b = doc.createElement('div');
  b.setAttribute('data-testid', 'web-stopping'); b.setAttribute('role', 'alert');
  b.textContent = STOPPING[(navigator.language || 'en').slice(0, 2).toLowerCase()] ?? STOPPING.en!;
  b.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483647;font:14px system-ui,sans-serif;background:#b42318;color:#fff;padding:8px;text-align:center';
  doc.body.append(b);
}

/** The server is back (the socket reconnected): the banner goes. */
export function hideStopping(doc: Document = document): void { doc.querySelector('[data-testid="web-stopping"]')?.remove(); }

export const signedOut = (): void => { location.assign('/login'); };

export async function showSessionBar(doc: Document = document, fetcher: typeof fetch = fetch): Promise<void> {
  let me: { user?: string };
  try { const r = await fetcher('/api/me'); if (r.status === 401) return signedOut(); if (!r.ok) return; me = (await r.json()) as { user?: string }; } catch { return; }
  if (!me.user || me.user === 'dev') return;
  const bar = doc.createElement('div');
  bar.setAttribute('data-testid', 'web-session-bar');
  bar.style.cssText = 'position:fixed;right:8px;bottom:8px;z-index:2147483647;font:12px system-ui,sans-serif;background:#000a;color:#fff;padding:3px 8px;border-radius:4px;display:flex;gap:8px;align-items:center';
  const who = doc.createElement('span'); who.textContent = me.user;
  const out = doc.createElement('button');
  out.setAttribute('data-testid', 'web-sign-out');
  out.textContent = OUT[(navigator.language || 'en').slice(0, 2).toLowerCase()] ?? OUT.en!;
  out.style.cssText = 'font:inherit;cursor:pointer';
  out.onclick = () => { void fetcher('/api/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).finally(signedOut); };
  bar.append(who, out);
  doc.body.append(bar);
}

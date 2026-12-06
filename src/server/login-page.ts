// The sign-in page (G2), served before any login: plain HTML and one script file (the page's CSP allows no inline script). The language is the browser's.
import type { AuthMode } from './http';

export const LOGIN_TEXT: Record<string, { user: string; account: string; password: string; signIn: string; denied: string; throttled: string; unavailable: string }> = {
  en: { user: 'Database user name', account: 'User name', password: 'Password', signIn: 'Sign in', denied: 'Sign-in refused.', throttled: 'Too many attempts. Try again in a few minutes.', unavailable: 'The service is not available. Try again later.' },
  fr: { user: 'Nom d’utilisateur de la base', account: 'Nom d’utilisateur', password: 'Mot de passe', signIn: 'Se connecter', denied: 'Connexion refusée.', throttled: 'Trop de tentatives. Réessayez dans quelques minutes.', unavailable: 'Le service n’est pas disponible. Réessayez plus tard.' },
  de: { user: 'Datenbank-Benutzername', account: 'Benutzername', password: 'Passwort', signIn: 'Anmelden', denied: 'Anmeldung abgelehnt.', throttled: 'Zu viele Versuche. Versuchen Sie es in einigen Minuten erneut.', unavailable: 'Der Dienst ist nicht verfügbar. Versuchen Sie es später erneut.' },
  es: { user: 'Usuario de la base de datos', account: 'Usuario', password: 'Contraseña', signIn: 'Iniciar sesión', denied: 'Inicio de sesión rechazado.', throttled: 'Demasiados intentos. Inténtelo de nuevo en unos minutos.', unavailable: 'El servicio no está disponible. Inténtelo más tarde.' },
  it: { user: 'Utente del database', account: 'Nome utente', password: 'Password', signIn: 'Accedi', denied: 'Accesso rifiutato.', throttled: 'Troppi tentativi. Riprova tra qualche minuto.', unavailable: 'Il servizio non è disponibile. Riprova più tardi.' },
  pt: { user: 'Utilizador da base de dados', account: 'Utilizador', password: 'Palavra-passe', signIn: 'Iniciar sessão', denied: 'Início de sessão recusado.', throttled: 'Demasiadas tentativas. Tente novamente dentro de alguns minutos.', unavailable: 'O serviço não está disponível. Tente mais tarde.' },
  nl: { user: 'Databasegebruikersnaam', account: 'Gebruikersnaam', password: 'Wachtwoord', signIn: 'Aanmelden', denied: 'Aanmelden geweigerd.', throttled: 'Te veel pogingen. Probeer het over enkele minuten opnieuw.', unavailable: 'De dienst is niet beschikbaar. Probeer het later opnieuw.' },
  pl: { user: 'Nazwa użytkownika bazy danych', account: 'Nazwa użytkownika', password: 'Hasło', signIn: 'Zaloguj', denied: 'Logowanie odrzucone.', throttled: 'Zbyt wiele prób. Spróbuj ponownie za kilka minut.', unavailable: 'Usługa jest niedostępna. Spróbuj później.' },
  ja: { user: 'データベースのユーザー名', account: 'ユーザー名', password: 'パスワード', signIn: 'サインイン', denied: 'サインインできませんでした。', throttled: '試行回数が多すぎます。数分後にやり直してください。', unavailable: 'サービスを利用できません。後でやり直してください。' },
  ko: { user: '데이터베이스 사용자 이름', account: '사용자 이름', password: '비밀번호', signIn: '로그인', denied: '로그인이 거부되었습니다.', throttled: '시도 횟수가 너무 많습니다. 몇 분 후에 다시 시도하세요.', unavailable: '서비스를 사용할 수 없습니다. 나중에 다시 시도하세요.' },
  zh: { user: '数据库用户名', account: '用户名', password: '密码', signIn: '登录', denied: '登录被拒绝。', throttled: '尝试次数过多，请几分钟后再试。', unavailable: '服务不可用，请稍后再试。' },
};

export const loginPage = (mode: AuthMode): string => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>BaseCraft</title>
<style>body{font:15px system-ui,sans-serif;background:#f3f3f3;display:grid;place-items:center;min-height:100vh;margin:0}form{background:#fff;padding:24px;border-radius:6px;box-shadow:0 1px 6px #0003;width:280px;display:grid;gap:10px}
input,button{font:inherit;padding:8px;box-sizing:border-box;width:100%}button{background:#217346;color:#fff;border:0;border-radius:3px;cursor:pointer}#e{color:#b00020;min-height:1.2em}@media(prefers-color-scheme:dark){body{background:#1e1e1e;color:#eee}form{background:#2b2b2b}input{background:#1e1e1e;color:#eee;border:1px solid #555}}</style></head>
<body data-mode="${mode}"><form id="f" autocomplete="on"><h2>BaseCraft</h2><label id="lu" for="u"></label><input id="u" name="username" autocomplete="username" required maxlength="128" autofocus>
<label id="lp" for="p"></label><input id="p" name="password" type="password" autocomplete="current-password" required maxlength="512"><div id="e" role="alert"></div><button id="b" type="submit"></button></form><script src="/login.js"></script></body></html>`;

export const LOGIN_JS = `(${((text: typeof LOGIN_TEXT) => {
  const $ = (i: string) => document.getElementById(i)!;
  const t = text[(navigator.language || 'en').slice(0, 2).toLowerCase()] ?? text.en!;
  $('lu').textContent = document.body.dataset.mode === 'database' ? t.user : t.account; $('lp').textContent = t.password; $('b').textContent = t.signIn;
  $('f').addEventListener('submit', async (ev) => {
    ev.preventDefault(); $('e').textContent = '';
    try {
      const r = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: ($('u') as HTMLInputElement).value, password: ($('p') as HTMLInputElement).value }) });
      if (r.ok) return void location.assign('/');
      $('e').textContent = r.status === 429 ? t.throttled : r.status === 503 ? t.unavailable : t.denied;
    } catch { $('e').textContent = t.unavailable; }
    ($('p') as HTMLInputElement).value = '';
  });
}).toString()})(${JSON.stringify(LOGIN_TEXT)});`;

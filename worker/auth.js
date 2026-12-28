import { HttpError, json } from './http.js';

const SESSION_SECONDS = 7 * 24 * 60 * 60;
const secret = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), hex).join('');
const hex = byte => byte.toString(16).padStart(2, '0');
export async function digest(value) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))), hex).join('');
}

function cookie(request, name) {
  return request.headers.get('Cookie')?.split(/;\s*/).find(part => part.startsWith(name + '='))?.slice(name.length + 1);
}

function setCookie(name, value, age) {
  return `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${age}`;
}

export async function user(request, env) {
  const token = cookie(request, '__Host-ba_session');
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  return env.DB.prepare(
    'SELECT users.id, users.handle FROM sessions JOIN users ON users.id = sessions.user_id WHERE token_hash = ? AND expires_at > unixepoch()'
  ).bind(await digest(token)).first();
}

function redirect(target, cookies = []) {
  const headers = new Headers({ Location: target, 'Cache-Control': 'no-store' });
  for (const value of cookies) headers.append('Set-Cookie', value);
  return new Response(null, { status: 302, headers });
}

export async function auth(request, env, url) {
  if (url.pathname === '/api/me' && request.method === 'GET') return json(await user(request, env));
  if (url.pathname === '/api/logout' && request.method === 'POST') {
    const token = cookie(request, '__Host-ba_session');
    if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await digest(token)).run();
    return new Response(null, { status: 204, headers: { 'Set-Cookie': setCookie('__Host-ba_session', '', 0) } });
  }
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET || !env.PUBLIC_ORIGIN) {
    throw new HttpError(503, 'GitHub sign-in is awaiting configuration.');
  }
  const callback = new URL('/api/auth/callback', env.PUBLIC_ORIGIN).href;
  if (url.pathname === '/api/auth/login') {
    const nonce = secret();
    const next = url.searchParams.get('next') || '/';
    const target = /^\/(?:bench\/[a-zA-Z0-9_-]+\/|arena\/)?$/.test(next) ? next : '/';
    const destination = new URL('https://github.com/login/oauth/authorize');
    destination.search = new URLSearchParams({client_id: env.GITHUB_CLIENT_ID, redirect_uri: callback, state: nonce});
    return redirect(destination.href, [setCookie('__Host-ba_oauth', nonce + ':' + encodeURIComponent(target), 600)]);
  }
  const [nonce, next] = cookie(request, '__Host-ba_oauth')?.split(':') || [];
  const code = url.searchParams.get('code');
  if (!nonce || nonce !== url.searchParams.get('state') || !code) {
    throw new HttpError(400, 'Sign-in expired or was cancelled. Start again from BenchArena.');
  }
  const tokenResponse = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: {'Accept': 'application/json', 'Content-Type': 'application/x-www-form-urlencoded'},
    body: new URLSearchParams({client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code, redirect_uri: callback})
  });
  const token = (await tokenResponse.json()).access_token;
  if (!tokenResponse.ok || !token) throw new HttpError(502, 'GitHub sign-in failed.');
  const profile = await fetch('https://api.github.com/user', {
    headers: {Authorization: 'Bearer ' + token, 'User-Agent': 'BenchArena', Accept: 'application/vnd.github+json'}
  });
  const account = await profile.json();
  if (!profile.ok || !Number.isSafeInteger(account.id) || typeof account.login !== 'string') {
    throw new HttpError(502, 'GitHub did not return a profile.');
  }
  const session = secret();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO users VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET handle = excluded.handle').bind(account.id, account.login),
    env.DB.prepare('INSERT INTO sessions VALUES (?, ?, unixepoch() + ?)').bind(await digest(session), account.id, SESSION_SECONDS)
  ]);
  return redirect(decodeURIComponent(next), [
    setCookie('__Host-ba_session', session, SESSION_SECONDS),
    setCookie('__Host-ba_oauth', '', 0)
  ]);
}

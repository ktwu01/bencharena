import { auth, user } from './auth.js';
import { HttpError, json } from './http.js';

async function benchmark(env, url, slug) {
  if (!/^[A-Za-z0-9_-]{1,180}$/.test(slug || '')) throw new HttpError(400, 'Invalid benchmark.');
  const response = await env.ASSETS.fetch(new URL('/_data/' + slug + '.json', url));
  if (!response.ok) throw new HttpError(404, 'Benchmark unavailable in this Radar release.');
  return response.json();
}

async function requireUser(request, env) {
  const account = await user(request, env);
  if (!account) throw new HttpError(401, 'Sign in with GitHub to contribute.');
  return account;
}

async function payload(request) {
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) {
    throw new HttpError(415, 'Expected JSON.');
  }
  const reader = request.body?.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let body = '';
  if (!reader) throw new HttpError(400, 'Missing submission.');
  while (true) {
    const {value, done} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 12000) {
      await reader.cancel();
      throw new HttpError(413, 'Submission exceeds the size limit.');
    }
    body += decoder.decode(value, {stream: true});
  }
  try {
    const data = JSON.parse(body + decoder.decode());
    if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error();
    return data;
  } catch {
    throw new HttpError(400, 'Invalid submission.');
  }
}

async function reviews(env, url) {
  const item = await benchmark(env, url, url.searchParams.get('bench'));
  const before = url.searchParams.get('before');
  const offset = before === null ? 0 : Number(before);
  if (!Number.isSafeInteger(offset) || offset < 0) throw new HttpError(400, 'Invalid page.');
  const [summary, page] = await env.DB.batch([
    env.DB.prepare('SELECT COUNT(*) AS count, AVG(rating) AS average FROM reviews WHERE benchmark_key = ? AND hidden = 0').bind(item.key),
    env.DB.prepare(`SELECT reviews.id, handle, rating, experience, body, evidence, updated_at
      FROM reviews JOIN users ON users.id = reviews.user_id WHERE benchmark_key = ? AND hidden = 0
      ORDER BY updated_at DESC, reviews.id DESC LIMIT 21 OFFSET ?`).bind(item.key, offset)
  ]);
  return json({
    ...summary.results[0],
    reviews: page.results.slice(0, 20),
    next: page.results.length > 20 ? offset + 20 : null
  }, 200, 'public, max-age=30');
}

async function saveReview(env, url, account, input) {
  const item = await benchmark(env, url, input.bench);
  const body = typeof input.body === 'string' ? input.body.trim() : '';
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5 ||
      !['ran', 'read', 'maintainer'].includes(input.experience) || body.length < 10 || body.length > 2000) {
    throw new HttpError(400, 'Choose a rating and experience, then write 10–2,000 characters.');
  }
  let evidence = null;
  if (input.evidence) {
    try {
      const link = new URL(input.evidence);
      if (link.protocol !== 'https:' || link.username || link.password || link.href.length > 1000) throw new Error();
      evidence = link.href;
    } catch { throw new HttpError(400, 'Use an HTTPS link for evidence.'); }
  }
  await env.DB.prepare(`INSERT INTO reviews (benchmark_key, user_id, rating, experience, body, evidence)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (benchmark_key, user_id) DO UPDATE SET
    rating = excluded.rating, experience = excluded.experience, body = excluded.body,
    evidence = excluded.evidence, updated_at = unixepoch()`)
    .bind(item.key, account.id, input.rating, input.experience, body, evidence).run();
  return json({saved: true});
}

async function vote(env, url, account, input) {
  let [left, right] = await Promise.all([
    benchmark(env, url, input.left),
    benchmark(env, url, input.right)
  ]);
  let choice = input.choice;
  if (left.key === right.key || left.direction !== right.direction ||
      !['left', 'right', 'tie', 'neither'].includes(choice)) {
    throw new HttpError(400, 'Choose two distinct benchmarks in the same field and a valid vote.');
  }
  if (left.key > right.key) {
    [left, right] = [right, left];
    if (choice === 'left') choice = 'right';
    else if (choice === 'right') choice = 'left';
  }
  await env.DB.prepare(`INSERT INTO votes (user_id, scope, left_key, right_key, choice)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT (user_id, scope, left_key, right_key)
    DO UPDATE SET choice = excluded.choice, updated_at = unixepoch()`)
    .bind(account.id, left.direction, left.key, right.key, choice).run();
  return json({saved: true});
}

async function results(env, url) {
  const [left, right] = await Promise.all([
    benchmark(env, url, url.searchParams.get('left')),
    benchmark(env, url, url.searchParams.get('right'))
  ]);
  if (left.direction !== right.direction || left.key === right.key) throw new HttpError(400, 'Invalid matchup.');
  const reverse = left.key > right.key;
  const {results} = await env.DB.prepare(`SELECT choice, COUNT(*) AS count FROM votes
    WHERE scope = ? AND left_key = ? AND right_key = ? GROUP BY choice`)
    .bind(left.direction, ...(reverse ? [right.key, left.key] : [left.key, right.key])).all();
  const counts = {left: 0, right: 0, tie: 0, neither: 0};
  for (const {choice, count} of results) {
    const key = reverse && ['left', 'right'].includes(choice) ? (choice === 'left' ? 'right' : 'left') : choice;
    counts[key] = count;
  }
  return json(counts, 200, 'public, max-age=30');
}

async function standings(env, url) {
  const field = url.searchParams.get('field');
  if (!field || !/^[a-z0-9-]{1,100}$/.test(field)) throw new HttpError(400, 'Invalid field.');
  const {results} = await env.DB.prepare(`WITH appearances AS (
      SELECT left_key AS key, right_key AS opponent, choice = 'left' AS win FROM votes
        WHERE scope = ? AND choice IN ('left', 'right')
      UNION ALL
      SELECT right_key, left_key, choice = 'right' FROM votes
        WHERE scope = ? AND choice IN ('left', 'right')
    )
    SELECT key, COUNT(*) AS votes, SUM(win) AS wins, COUNT(DISTINCT opponent) AS opponents
    FROM appearances GROUP BY key ORDER BY votes DESC, key`).bind(field, field).all();
  return json(results, 200, 'public, max-age=60');
}

async function report(env, account, input) {
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (!Number.isSafeInteger(input.id) || reason.length < 5 || reason.length > 500) {
    throw new HttpError(400, 'Write a reason of 5–500 characters.');
  }
  const saved = await env.DB.prepare(`INSERT INTO reports (user_id, review_id, reason)
    SELECT ?, id, ? FROM reviews WHERE id = ? AND hidden = 0
    ON CONFLICT (user_id, review_id) DO UPDATE SET reason = excluded.reason`)
    .bind(account.id, reason, input.id).run();
  if (!saved.meta.changes) throw new HttpError(404, 'Review unavailable.');
  return json({saved: true});
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const {pathname} = url;
    try {
      if (request.method === 'POST' && request.headers.get('Origin') !== url.origin) {
        throw new HttpError(403, 'Submit from BenchArena.');
      }
      if ((request.method === 'GET' && ['/api/me', '/api/auth/login', '/api/auth/callback'].includes(pathname)) ||
          (request.method === 'POST' && pathname === '/api/logout')) return await auth(request, env, url);
      if (request.method === 'GET' && pathname === '/api/reviews') return await reviews(env, url);
      if (request.method === 'GET' && pathname === '/api/standings') return await standings(env, url);
      if (request.method === 'GET' && pathname === '/api/results') return await results(env, url);
      if (request.method === 'POST' && ['/api/reviews', '/api/votes', '/api/reports'].includes(pathname)) {
        const account = await requireUser(request, env);
        const input = await payload(request);
        if (pathname === '/api/reviews') return await saveReview(env, url, account, input);
        if (pathname === '/api/votes') return await vote(env, url, account, input);
        return await report(env, account, input);
      }
      throw new HttpError(404, 'Page unavailable.');
    } catch (error) {
      if (error instanceof HttpError) return json({error: error.message}, error.status);
      console.error(error);
      return json({error: 'Community features are temporarily unavailable. Try again later.'}, 503);
    }
  }
};

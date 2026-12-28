const byId = id => document.getElementById(id);
const { page, slug } = document.body.dataset;
const reviewExperiences = {ran: 'Ran the benchmark', read: 'Reviewed the materials', maintainer: 'Maintainer or contributor'};

function element(tag, text, attributes = {}) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

function benchLink(record) {
  return element('a', record[1], {href: '/bench/' + encodeURIComponent(record[0]) + '/'});
}

async function api(path, data, fresh = false) {
  const response = await fetch('/api/' + path, data === undefined ? {cache: fresh ? 'reload' : 'default'} : {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(data)
  });
  if (response.status === 204) return null;
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'Community features are temporarily unavailable.');
  return result;
}

async function setupAccount(onLogin) {
  const account = byId('account');
  const link = element('a', 'Sign in with GitHub', {href: '/api/auth/login?next=' + encodeURIComponent(location.pathname)});
  account.append(link);
  try {
    const me = await api('me');
    if (!me) return;
    const logout = element('button', 'Sign out');
    logout.onclick = async () => {
      try { await api('logout', {}); location.reload(); }
      catch (error) { account.append(element('p', error.message)); }
    };
    account.replaceChildren(element('span', 'Signed in as @' + me.handle + ' '), logout);
    onLogin();
  } catch (error) { account.append(element('p', error.message)); }
}

const fieldName = value => value.replaceAll('-', ' ');

function fields(records) {
  const groups = new Map();
  for (const record of records) {
    if (!groups.has(record[2])) groups.set(record[2], []);
    groups.get(record[2]).push(record);
  }
  return groups;
}

function options(values) {
  for (const field of Array.from(values).sort()) {
    byId('field').append(element('option', fieldName(field), {value: field}));
  }
}

async function loadCatalog() {
  const response = await fetch('/catalog.json');
  if (!response.ok) throw new Error('The benchmark catalog is temporarily unavailable.');
  return response.json();
}

async function catalogPage() {
  const {benchmarks, updated} = await loadCatalog();
  options(fields(benchmarks).keys());
  byId('snapshot').textContent = ' · Snapshot ' + updated.slice(0, 10);
  const size = 36;
  let visible = size;
  const render = () => {
    const query = byId('search').value.trim().toLowerCase().split(/\s+/);
    const matches = benchmarks.filter(record => {
      const label = [record[1], record[2], ...record[3]].join(' ').toLowerCase();
      return (!byId('field').value || record[2] === byId('field').value) &&
        query.every(token => label.includes(token));
    });
    byId('count').textContent = matches.length.toLocaleString() + ' benchmark records';
    byId('list').replaceChildren(...matches.slice(0, visible).map(record => {
      const item = element('li');
      const link = benchLink(record);
      link.append(element('small', fieldName(record[2])));
      item.append(link);
      return item;
    }));
    byId('more').hidden = visible >= matches.length;
  };
  const reset = () => { visible = size; render(); };
  byId('search').addEventListener('input', reset);
  byId('field').addEventListener('change', reset);
  byId('more').onclick = () => { visible += size; render(); };
  render();
}

function detailPage() {
  const load = byId('load-reviews');
  const form = byId('review-form');
  const summary = byId('review-summary');
  let before = 0;
  let signedIn = false;

  function reviewCard(review) {
    const card = element('article');
    card.append(
      element('strong', review.rating + '/5 · @' + review.handle),
      element('small', reviewExperiences[review.experience]),
      element('p', review.body)
    );
    if (review.evidence?.startsWith('https://')) {
      card.append(element('a', 'Evidence ↗', {href: review.evidence, rel: 'ugc nofollow noreferrer', target: '_blank'}), ' ');
    }
    if (signedIn) {
      const report = element('button', 'Report');
      report.onclick = async () => {
        const reason = window.prompt('Why should a moderator review this post?');
        if (reason === null) return;
        try {
          await api('reports', {id: review.id, reason});
          report.textContent = 'Reported';
          report.disabled = true;
        } catch (error) { card.append(element('p', error.message, {role: 'status'})); }
      };
      card.append(report);
    }
    return card;
  }

  async function showReviews(reset = false) {
    if (reset) { before = 0; byId('reviews').replaceChildren(); }
    load.disabled = true;
    try {
      const path = 'reviews?' + new URLSearchParams({bench: slug, before});
      const data = await api(path, undefined, reset);
      summary.textContent = data.count ? `${data.average.toFixed(1)}/5 from ${data.count} community reviews` : 'No reviews yet.';
      byId('reviews').append(...data.reviews.map(reviewCard));
      before = data.next;
      load.hidden = before === null;
      load.textContent = 'Load more reviews';
    } catch (error) { summary.textContent = error.message; }
    finally { load.disabled = false; }
  }

  load.onclick = () => showReviews();
  setupAccount(() => { signedIn = true; form.hidden = false; });
  form.onsubmit = async event => {
    event.preventDefault();
    const status = byId('review-status');
    const submit = form.querySelector('button');
    const data = Object.fromEntries(new FormData(form));
    submit.disabled = true;
    try {
      await api('reviews', {...data, bench: slug, rating: Number(data.rating)});
      status.textContent = 'Review saved. Saving again updates your review.';
      await showReviews(true);
    } catch (error) { status.textContent = error.message; }
    finally { submit.disabled = false; }
  };
}

async function arenaPage() {
  const {benchmarks} = await loadCatalog();
  const groups = fields(benchmarks);
  const eligible = [...groups].filter(([field, records]) => field !== 'Unclassified' && records.length >= 2);
  const status = byId('arena-status');
  if (!eligible.length) { status.textContent = 'No same-field matchups available yet.'; return; }
  options(eligible.map(([field]) => field));
  let pair;
  let revision = 0;
  const choices = byId('choices');
  const buttons = [...choices.querySelectorAll('button')];
  const resultButton = byId('show-results');
  function draw() {
    revision++;
    const pool = groups.get(byId('field').value);
    const first = Math.floor(Math.random() * pool.length);
    let second = Math.floor(Math.random() * (pool.length - 1));
    if (second >= first) second++;
    pair = [pool[first], pool[second]];
    byId('pair').replaceChildren(...pair.map((record, index) => {
      const panel = element('section', undefined, {class: 'match'});
      panel.append(element('p', index ? 'B' : 'A', {class: 'eyebrow'}), benchLink(record));
      return panel;
    }));
    status.textContent = '';
    resultButton.hidden = false;
  }
  const matchup = () => ({left: pair[0][0], right: pair[1][0]});
  async function showResults(fresh = false) {
    const current = revision;
    try {
      const result = await api('results?' + new URLSearchParams(matchup()), undefined, fresh);
      if (current === revision) status.textContent = `A ${result.left} · B ${result.right} · Tie ${result.tie} · Neither ${result.neither}`;
    } catch (error) { if (current === revision) status.textContent = error.message; }
  }
  resultButton.onclick = () => showResults();
  for (const button of buttons) {
    button.onclick = async () => {
      const current = revision;
      for (const option of buttons) option.disabled = true;
      try {
        await api('votes', {...matchup(), choice: button.dataset.choice});
        if (current === revision) await showResults(true);
      } catch (error) { if (current === revision) status.textContent = error.message; }
      finally { for (const option of buttons) option.disabled = false; }
    };
  }
  const recordsByKey = new Map(benchmarks.map(record => [record[4], record]));
  byId('standings-button').onclick = async () => {
    const output = byId('standings');
    const field = byId('field').value;
    output.textContent = 'Loading standings…';
    try {
      const rows = await api('standings?' + new URLSearchParams({field}));
      if (field !== byId('field').value) return;
      const active = rows.filter(row => recordsByKey.has(row.key));
      output.replaceChildren();
      const ranked = active.filter(row => row.votes >= 5 && row.opponents >= 2)
        .sort((a, b) => b.wins / b.votes - a.wins / a.votes || b.votes - a.votes);
      const awaiting = active.length - ranked.length;
      if (!ranked.length) output.append(element('p', 'Rankings appear after five decisive votes across at least two opponents.'));
      if (awaiting) output.append(element('p', awaiting + ' benchmark records are still gathering votes.'));
      const list = element('ol');
      for (const row of ranked) {
        const entry = element('li');
        const share = Math.round(100 * row.wins / row.votes);
        entry.append(benchLink(recordsByKey.get(row.key)), ` · ${share}% win rate · ${row.votes} votes · ${row.opponents} opponents`);
        list.append(entry);
      }
      output.append(list);
    } catch (error) {
      if (field === byId('field').value) output.textContent = error.message;
    }
  };
  byId('field').onchange = () => { byId('standings').replaceChildren(); draw(); };
  byId('shuffle').onclick = draw;
  byId('shuffle').disabled = false;
  draw();
  setupAccount(() => { choices.hidden = false; });
}

if (page === 'bench') detailPage();
if (page === 'catalog') catalogPage().catch(error => { byId('count').textContent = error.message; });
if (page === 'arena') arenaPage().catch(error => { byId('arena-status').textContent = error.message; });

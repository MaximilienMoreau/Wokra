const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const source = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const tick = () => new Promise(setImmediate);
function detectorContext() {
  const context = vm.createContext({ URL });
  vm.runInContext(source('detector.js'), context);
  return context.WokraDetector;
}
const detector = detectorContext();

test('manifest resources exist and navigation monitoring is injected on LinkedIn entry pages', () => {
  const manifest = JSON.parse(source('manifest.json'));
  const resources = [...Object.values(manifest.icons), manifest.action.default_popup, manifest.options_page,
    manifest.background.service_worker, 'options.js',
    ...manifest.content_scripts.flatMap((script) => [...script.js, ...script.css])];
  for (const file of resources) assert.ok(fs.existsSync(path.join(root, file)), file);
  assert.ok(manifest.content_scripts[0].matches.includes('https://www.linkedin.com/*'));
  assert.ok(manifest.permissions.includes('alarms'));
});

test('canonical offer identity drops tracking, fragments, locale domains, slugs and trailing slashes', () => {
  for (const url of ['https://fr.linkedin.com/jobs/view/developer-123/?tracking=x#details', 'https://linkedin.com/jobs/view/123',
    'https://www.linkedin.com/jobs/search/?currentJobId=123&keywords=dev', 'https://fr.linkedin.com/jobs/collections/recommended/?currentJobId=123',
    'https://www.linkedin.com/jobs/?currentJobId=123']) {
    assert.equal(detector.canonicalUrl(url), 'https://www.linkedin.com/jobs/view/123', url);
  }
  for (const url of ['https://evil.com/jobs/view/123', 'https://linkedin.com.evil.com/jobs/view/123', 'http://linkedin.com/jobs/view/123', 'https://www.linkedin.com/jobs/view/not-a-job', 'https://www.linkedin.com/jobs/search/',
    'https://www.linkedin.com/jobs/search/?currentJobId=abc', 'https://www.linkedin.com/feed/?currentJobId=123', 'https://evil.com/jobs/search/?currentJobId=123']) assert.equal(detector.canonicalUrl(url), null, url);
});

test('dates validate the calendar and support French, English and ISO formats', () => {
  for (const input of ['31/02/2026', '29/02/2025', '2026-13-01', '31 avril 2026', '999999999999999999 years ago']) assert.equal(detector.parseDate(input), null, input);
  for (const input of ['01/07/2026', '2026-07-01', '1 juillet 2026', 'July 1, 2026']) assert.equal(detector.parseDate(input), '2026-07-01T00:00:00.000Z', input);
  assert.equal(detector.parseDate('29/02/2024'), '2024-02-29T00:00:00.000Z');
  assert.ok(Math.abs(Date.now() - Date.parse(detector.parseDate('3 months ago')) - 90 * 86400000) < 1000);
  assert.equal(detector.parseDate('unavailable'), null);
  assert.equal(detector.parseDate('Paris · 2 jours par semaine sur site', { relativeOnly: true }), null);
  // LinkedIn glues a screen-reader copy to the visible text.
  assert.ok(Math.abs(Date.now() - Date.parse(detector.parseDate('Posted 2 weeks ago2 weeks ago', { relativeOnly: true })) - 14 * 86400000) < 1000);
  for (const input of ['Paris · il y a 3 mois', 'Paris · 3 months ago']) {
    assert.ok(Math.abs(Date.now() - Date.parse(detector.parseDate(input, { relativeOnly: true })) - 90 * 86400000) < 1000, input);
  }
});

test('signals cover both languages and ignore unrelated negations', () => {
  for (const input of ['Constituer notre vivier de candidats. Aucun diplôme requis.', 'Join our talent pool.', 'Poste sous réserve de financement.', 'Poste sous réserve de l’obtention d’un financement.', 'Position subject to funding.']) assert.equal(detector.assessText(input, null, null).level, 'review', input);
  for (const input of ['Ne pas constituer notre vivier.', 'Do not join our talent pool.', 'This position is not subject to funding.', 'Le poste est confirmé.']) assert.equal(detector.assessText(input, null, null).signals.length, 0, input);
  for (const input of [
    'Nous ne cherchons pas à constituer un vivier, notre filiale souhaite constituer un vivier.',
    'This role is not subject to funding and another role in the department is subject to funding.',
  ]) assert.equal(detector.assessText(input, null, null).level, 'review', input);
  const history = { firstSeenAt: '2020-01-01', lastSeenAt: '2020-06-01', observations: 2 };
  assert.equal(detector.assessText('', '2020-01-01', history).level, 'review');
  assert.equal(detector.assessText('Join our talent pool.', '2020-01-01', history).level, 'multiple');
});

test('new signals: continuous hiring, undefined start date, anonymous employer and reposts', () => {
  const titles = (input, ...rest) => [...detector.assessText(input, null, null, ...rest).signals.map((signal) => signal.title)];
  for (const input of ['Nous recrutons en permanence des développeurs.', 'We are always looking for talented engineers.', 'Postulez pour de futures opportunités.', 'Apply for future openings.']) {
    assert.deepEqual(titles(input), ['Recrutement en continu ou besoins futurs'], input);
  }
  for (const input of ['Date de démarrage à définir.', 'Date d’embauche à confirmer.', 'Start date TBD.', 'Start date to be determined.']) {
    assert.deepEqual(titles(input), ['Date de prise de poste indéterminée'], input);
  }
  for (const input of ['Notre client, leader du secteur, recherche un développeur.', 'Pour le compte de l’un de nos clients.', 'Our client is a fintech.', 'Entreprise confidentielle.']) {
    assert.deepEqual(titles(input), ['Employeur non identifié'], input);
  }
  for (const input of ['Nous ne recrutons pas en permanence.', 'La satisfaction de nos clients est clé.', 'We serve our clients worldwide.', 'Date de démarrage : 1er mars.', 'Le CDI est un recrutement permanent.']) {
    assert.deepEqual(titles(input), [], input);
  }
  assert.deepEqual(titles('Developer', { company: 'Confidentiel' }), ['Employeur non identifié']);
  assert.deepEqual(titles('Developer', { reposted: true }), ['Offre republiée']);
  // Signals from the same family do not add up; distinct families do.
  assert.equal(detector.assessText('Join our talent pool. We are always hiring.').level, 'review');
  assert.equal(detector.assessText('Join our talent pool. Start date TBD.').level, 'multiple');
  assert.equal(detector.assessText('Our client is hiring.', null, null, { reposted: true }).level, 'multiple');
  const job = detector.analyzeJob({ title: 'Dev', description: 'Developer', company: 'Confidential', reposted: true });
  assert.equal(job.level, 'multiple');
  assert.ok(job.signals.every((signal) => Object.keys(signal).join() === 'title,detail'));
});

test('text signals quote the original sentence that triggered them', () => {
  const [signal] = detector.assessText('Bonjour à tous. Nous recherchons un développeur confirmé pour une mission longue. Poste sous réserve de financement du projet européen. Merci de postuler rapidement via le formulaire.').signals;
  assert.match(signal.excerpt, /sous réserve de financement/);
  assert.ok(signal.excerpt.startsWith('…') && signal.excerpt.endsWith('…'));
  assert.equal(detector.assessText('Poste sous réserve de financement.').signals[0].excerpt, 'Poste sous réserve de financement.');
  // Blanked questions must not shift the quote.
  assert.match(detector.assessText('L’équipe est-elle sous réserve de financement ? Rejoindre notre vivier de talents.').signals[0].excerpt, /Rejoindre notre vivier/);
  assert.equal(detector.assessText('Developer', null, null, { reposted: true }).signals[0].excerpt, undefined);
});

test('offer keys match the same title, company and city across ids', () => {
  const key = detector.offerKey({ title: 'Développeur Full-Stack ', company: 'Acme', location: 'Paris, Île-de-France · il y a 2 jours' });
  assert.equal(key, detector.offerKey({ title: 'developpeur full-stack', company: 'ACME', location: 'Paris, Ile-de-France' }));
  assert.notEqual(key, detector.offerKey({ title: 'Développeur Full-Stack', company: 'Acme', location: 'Lyon' }));
  assert.equal(detector.offerKey({ title: 'Dev', company: '' }), null);
  assert.equal(detector.offerKey({ title: 'Dev', company: 'Entreprise non précisée' }), null);
});

test('no signal reads as "none" only when the offer was fully read', () => {
  const recent = new Date().toISOString();
  assert.equal(detector.assessText('Le poste est confirmé.', recent).level, 'none');
  assert.equal(detector.assessText('Le poste est confirmé.', recent).label, 'Aucun indice détecté');
  assert.equal(detector.assessText('Le poste est confirmé.', null).level, 'unknown');
  assert.equal(detector.assessText('', recent).level, 'unknown');
  assert.equal(detector.assessText('Join our talent pool.', recent).level, 'review');
});

test('questions do not count as affirmative claims', () => {
  const question = 'Le poste est sous réserve de financement ? Non, le budget est déjà approuvé.';
  assert.equal(detector.assessText(question).signals.length, 0);
  assert.equal(detector.assessText('Is this role subject to funding? Join our talent pool.').signals[0].title, 'Mention d’un vivier de candidats');
});

function backgroundContext(initial = {}) {
  const records = structuredClone(initial);
  let listener, alarm, installed;
  let tabUrl;
  const local = {
    get: async (key) => key ? { [key]: records[key] } : structuredClone(records),
    set: async (data) => Object.assign(records, structuredClone(data)),
    remove: async (keys) => { for (const key of keys) delete records[key]; },
  };
  const context = vm.createContext({ URL, chrome: {
    storage: { local },
    tabs: { get: async () => ({ url: tabUrl }) },
    runtime: { id: 'wokra', getURL: (file) => `chrome-extension://wokra/${file}`, onMessage: { addListener(fn) { listener = fn; } }, onInstalled: { addListener(fn) { installed = fn; } }, onStartup: { addListener() {} } },
    alarms: { create() {}, onAlarm: { addListener(fn) { alarm = fn; } } },
  } });
  context.importScripts = (file) => vm.runInContext(source(file), context);
  vm.runInContext(source('background.js'), context);
  return {
    records, local, installed,
    alarm: () => alarm({ name: 'wokra-cleanup' }),
    request: (message, tab = true, actualUrl = message.job?.url) => new Promise((resolve) => {
      tabUrl = actualUrl;
      const accepted = listener(message, { id: 'wokra', url: tab ? 'https://www.linkedin.com/feed/' : 'chrome-extension://wokra/options.html', tab: { id: 1 } }, resolve);
      if (!accepted) resolve(undefined);
    }),
  };
}
const prefix = 'wokra:job:';
const key = (url) => prefix + encodeURIComponent(url);
const raw = (url = 'https://www.linkedin.com/jobs/view/123') => ({ title: 'Developer', description: 'Join our talent pool.', url });
const today = () => new Date().toISOString().slice(0, 10);

test('background serializes concurrent observations and persists canonical URLs only', async () => {
  const bg = backgroundContext();
  const jobs = await Promise.all(Array.from({ length: 5 }, () => bg.request({ type: 'WOKRA_RECORD', job: raw('https://fr.linkedin.com/jobs/view/developer-123/?tracking=secret') })));
  assert.ok(jobs.every((job) => job.level === 'review'));
  const entries = Object.values(bg.records);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].history.observations, 1);
  assert.equal(entries[0].job.url, 'https://www.linkedin.com/jobs/view/123');
  assert.ok(!JSON.stringify(bg.records).includes('secret'));
  assert.equal((await bg.request({ type: 'WOKRA_RECORD', job: { ...raw(), description: '' } })).error.includes('indisponible'), true);
});

test('background uses the current tab URL after SPA navigation and rejects obsolete offers', async () => {
  const bg = backgroundContext();
  // The mock sender.url remains /feed/, matching Chrome's behavior after pushState.
  const accepted = await bg.request({ type: 'WOKRA_RECORD', job: raw() });
  assert.equal(accepted.level, 'review');
  const rejected = await bg.request({ type: 'WOKRA_RECORD', job: raw('https://www.linkedin.com/jobs/view/456') }, true, 'https://www.linkedin.com/jobs/view/789');
  assert.ok(rejected.error);
  assert.equal(Object.keys(bg.records).length, 1);
});

test('cleanup merges legacy aliases, removes expired observations and runs without a new analysis', async () => {
  const url = 'https://www.linkedin.com/jobs/view/123';
  const old = '2020-01-01T00:00:00.000Z';
  const bg = backgroundContext({
    [key('https://fr.linkedin.com/jobs/view/123/?tracking=secret')]: { job: { url: 'secret' }, history: { firstSeenAt: old, lastSeenAt: new Date().toISOString(), observations: 9 } },
    [key(url)]: { job: {}, history: { days: [today()], lastSeenAt: new Date().toISOString() } },
    [key('https://www.linkedin.com/jobs/view/456')]: { job: {}, history: { firstSeenAt: old, lastSeenAt: old } },
    preference: 'keep',
  });
  await bg.installed();
  assert.equal(Object.keys(bg.records).length, 2);
  assert.equal(bg.records[key(url)].history.observations, 1);
  assert.ok(!JSON.stringify(bg.records).includes('2020'));
  assert.ok(!JSON.stringify(bg.records).includes('secret'));
  assert.equal(await bg.request({ type: 'WOKRA_CLEAR' }), undefined);
  assert.equal((await bg.request({ type: 'WOKRA_CLEAR' }, false)).ok, true);
  assert.deepEqual(bg.records, { preference: 'keep' });
});

test('history is capped at 500 offers after recording a new one', async () => {
  const records = {};
  for (let i = 1; i <= 501; i++) records[key(`https://www.linkedin.com/jobs/view/${i}`)] = { job: {}, history: { days: [today()], lastSeenAt: new Date(Date.now() - i * 1000).toISOString() } };
  const bg = backgroundContext(records);
  await bg.request({ type: 'WOKRA_RECORD', job: raw('https://www.linkedin.com/jobs/view/999') });
  assert.equal(Object.keys(bg.records).length, 500);
  assert.ok(bg.records[key('https://www.linkedin.com/jobs/view/999')]);
});

test('recording an offer writes only its changed entry and cleanup skips unchanged records', async () => {
  const bg = backgroundContext();
  await bg.request({ type: 'WOKRA_RECORD', job: raw() });
  const writes = [];
  let reads = 0;
  const { get, set } = bg.local;
  bg.local.get = async (...args) => { reads++; return get(...args); };
  bg.local.set = async (records) => { writes.push(Object.keys(records)); return set(records); };
  const other = 'https://www.linkedin.com/jobs/view/456';
  await bg.request({ type: 'WOKRA_RECORD', job: raw(other) });
  assert.equal(reads, 1);
  assert.deepEqual(writes, [[key(other)]]);
  const before = structuredClone(bg.records);
  await bg.installed();
  assert.deepEqual(bg.records, before);
  assert.deepEqual(writes, [[key(other)]]);
  assert.equal(Object.keys(bg.records).length, 2);
});

function contentContext(start = 'https://www.linkedin.com/jobs/view/123') {
  let listener, interval, observer;
  let title = '', description = '', badge, date = '', metadata = '';
  let descriptionElement, jobId, headings = [], link = null;
  function querySelector(selector) {
    if (/^a\[href/.test(selector)) return link && selector.includes(link.id) ? link : null;
    if (/job-title|topcard__title|^h1$/.test(selector)) return { textContent: title };
    if (/posted-date/.test(selector)) return { textContent: date };
    if (/primary-description-container/.test(selector)) return { textContent: metadata };
    if (/description__content/.test(selector)) return descriptionElement;
    return null;
  }
  const panel = { querySelector, getAttribute: (name) => name === 'data-job-id' ? jobId : null };
  const timers = new Map();
  let timerId = 0;
  const calls = [];
  let response = async () => ({ level: 'review', label: 'Points à vérifier', signals: [{ title: 'test' }] });
  const context = vm.createContext({ URL, location: { href: start },
    document: {
      querySelector,
      querySelectorAll: () => headings,
      getElementById: () => badge,
      createElement: () => ({ setAttribute() {}, append() {}, remove() { badge = null; } }),
      documentElement: { appendChild(node) { badge = node; } },
    },
    chrome: { runtime: { onMessage: { addListener(fn) { listener = fn; } }, sendMessage: async (message) => { calls.push(message); return response(message); } } },
    setTimeout(fn) { timers.set(++timerId, fn); return timerId; }, clearTimeout(id) { timers.delete(id); },
    setInterval(fn) { interval = fn; },
    MutationObserver: class { constructor(fn) { observer = fn; } observe() {} },
  });
  vm.runInContext(source('detector.js'), context);
  vm.runInContext(source('content.js'), context);
  return {
    calls, badge: () => badge,
    setResponse(fn) { response = fn; },
    // Simulates renamed LinkedIn classes: only a heading block and a link to the offer remain.
    fallbackDom({ heading, body, linkTitle, linkId }) {
      title = '';
      descriptionElement = undefined;
      headings = heading ? [{ textContent: heading, parentElement: { textContent: `${heading}\n${body}`, closest: () => null } }] : [];
      link = linkTitle ? { id: linkId, textContent: linkTitle } : null;
      observer([{ target: {}, addedNodes: [{}], removedNodes: [] }]);
    },
    dom(t, d, { id, replace = false, postedDate = '', subtitle = '' } = {}) {
      title = t;
      description = d;
      jobId = id;
      date = postedDate;
      metadata = subtitle;
      if (replace || !descriptionElement) descriptionElement = { closest: () => jobId ? panel : null };
      descriptionElement.textContent = description;
      observer([{ target: {}, addedNodes: [{}], removedNodes: [] }]);
    },
    navigate(url) { context.location.href = url; interval(); },
    async flush() { const callbacks = [...timers.values()]; timers.clear(); for (const fn of callbacks) await fn(); },
    request: () => new Promise((resolve) => listener({ type: 'WOKRA_ANALYZE' }, {}, resolve)),
  };
}

test('delayed DOM is retried without storing an empty offer; unrelated mutations do not record twice', async () => {
  const ctx = contentContext();
  await ctx.flush();
  assert.equal(ctx.calls.length, 0);
  assert.match((await ctx.request()).error, /chargement/);
  ctx.dom('Developer', 'Join our talent pool.');
  await ctx.flush();
  assert.equal(ctx.calls.length, 1);
  assert.ok(ctx.badge());
  ctx.dom('Developer', 'Join our talent pool.');
  await ctx.flush();
  assert.equal(ctx.calls.length, 1);
});

test('SPA navigation from a non-offer page starts analysis and rejects the previous offer DOM', async () => {
  const ctx = contentContext('https://www.linkedin.com/feed/');
  await ctx.flush();
  ctx.navigate('https://www.linkedin.com/jobs/view/123');
  ctx.dom('First', 'First description');
  await ctx.flush();
  assert.equal(ctx.calls.length, 1);
  ctx.navigate('https://www.linkedin.com/jobs/view/456');
  await ctx.flush();
  assert.equal(ctx.calls.length, 1);
  assert.equal(ctx.badge(), null);
  ctx.dom('Second', 'First description');
  await ctx.flush();
  assert.equal(ctx.calls.length, 1);
  ctx.dom('Second', 'Second description');
  await ctx.flush();
  assert.equal(ctx.calls.length, 2);
  assert.equal(ctx.calls[1].job.url, 'https://www.linkedin.com/jobs/view/456');
  ctx.navigate('https://www.linkedin.com/feed/');
  assert.equal(ctx.badge(), null);
});

test('the same offer under another id is flagged, and excerpts are returned but never stored', async () => {
  const bg = backgroundContext();
  const offer = (id) => ({ title: 'Developer', company: 'Acme', location: 'Paris', description: 'Poste sous réserve de financement.', url: `https://www.linkedin.com/jobs/view/${id}` });
  const first = await bg.request({ type: 'WOKRA_RECORD', job: offer(123) });
  assert.ok(!first.signals.some((signal) => /identifiant/.test(signal.title)));
  await bg.request({ type: 'WOKRA_RECORD', job: { ...offer(456), location: 'Lyon' } });
  const second = await bg.request({ type: 'WOKRA_RECORD', job: offer(789) });
  const duplicate = second.signals.find((signal) => /identifiant/.test(signal.title));
  assert.match(duplicate.detail, /une autre annonce/);
  assert.equal(second.level, 'multiple');
  assert.match(second.signals.find((signal) => signal.excerpt).excerpt, /sous réserve/);
  assert.ok(!JSON.stringify(bg.records).includes('excerpt'));
  assert.ok(!JSON.stringify(bg.records).includes('sous réserve'));
});

test('extraction falls back to the "About the job" heading and the offer link, with a diagnostic', async () => {
  const ctx = contentContext();
  ctx.fallbackDom({ heading: 'About the job', body: 'Join our talent pool.' });
  const missing = await ctx.request();
  assert.match(missing.error, /chargement/);
  assert.equal(missing.diagnostic.title, false);
  assert.equal(missing.diagnostic.description, true);
  ctx.fallbackDom({ heading: 'À propos de l’offre d’emploi', body: 'Join our talent pool.', linkTitle: 'Developer', linkId: '123' });
  const result = await ctx.request();
  assert.equal(ctx.calls.at(-1).job.title, 'Developer');
  assert.equal(ctx.calls.at(-1).job.description, 'Join our talent pool.');
  assert.equal(result.diagnostic.title, true);
  assert.equal(result.diagnostic.date, false);
});

test('the LinkedIn repost mention is sent with the offer', async () => {
  const ctx = contentContext();
  ctx.dom('Developer', 'Description', { subtitle: 'Paris · Republié il y a 2 semaines · 80 candidats' });
  await ctx.flush();
  assert.equal(ctx.calls[0].job.reposted, true);
  const other = contentContext();
  other.dom('Developer', 'Description', { postedDate: 'il y a 2 semaines' });
  await other.flush();
  assert.equal(other.calls[0].job.reposted, false);
});

test('search results analyse the offer selected through currentJobId and ignore the stale panel', async () => {
  const ctx = contentContext('https://www.linkedin.com/jobs/search/?keywords=dev&currentJobId=123');
  ctx.dom('First', 'First description', { id: '123' });
  await ctx.flush();
  assert.equal(ctx.calls.length, 1);
  assert.equal(ctx.calls[0].job.url, 'https://www.linkedin.com/jobs/view/123');
  ctx.navigate('https://www.linkedin.com/jobs/search/?keywords=dev&currentJobId=456');
  await ctx.flush();
  assert.equal(ctx.calls.length, 1);
  assert.equal(ctx.badge(), null);
  ctx.dom('Second', 'Second description', { id: '456', replace: true });
  await ctx.flush();
  assert.equal(ctx.calls.length, 2);
  assert.equal(ctx.calls[1].job.url, 'https://www.linkedin.com/jobs/view/456');
});

test('a different identified offer can reuse the same title and description', async () => {
  const ctx = contentContext();
  ctx.dom('Developer', 'Same description', { id: '123' });
  await ctx.flush();
  ctx.navigate('https://www.linkedin.com/jobs/view/456');
  ctx.dom('Developer', 'Same description', { id: '456' });
  await ctx.flush();
  assert.equal(ctx.calls.length, 1);
  ctx.dom('Developer', 'Same description', { id: '123', replace: true });
  await ctx.flush();
  assert.equal(ctx.calls.length, 1);
  ctx.dom('Developer', 'Same description', { id: '456', replace: true });
  await ctx.flush();
  assert.equal(ctx.calls.length, 2);
  assert.match(ctx.calls[1].job.url, /456$/);
});

test('publication date comes from its own field or an explicit relative date', async () => {
  const ctx = contentContext();
  ctx.dom('Developer', 'Description', { subtitle: 'Paris · 2 jours par semaine sur site' });
  await ctx.flush();
  assert.equal(ctx.calls[0].job.publishedAt, null);
  ctx.dom('Developer', 'Description', { postedDate: '2025-01-01', subtitle: 'Paris · il y a 2 jours' });
  await ctx.flush();
  assert.equal(ctx.calls[1].job.publishedAt, '2025-01-01T00:00:00.000Z');
});

test('late responses cannot display an old offer and identical concurrent requests share one analysis', async () => {
  const ctx = contentContext();
  let resolve;
  ctx.setResponse(() => new Promise((done) => { resolve = done; }));
  ctx.dom('First', 'Description');
  const first = ctx.request();
  const second = ctx.request();
  assert.equal(ctx.calls.length, 1);
  ctx.navigate('https://www.linkedin.com/jobs/view/456');
  resolve({ label: 'Old result', signals: [] });
  assert.match((await first).error, /changé/);
  await second;
  assert.ok(!ctx.badge());
});

test('automatic and manual message failures are handled', async () => {
  const ctx = contentContext();
  ctx.setResponse(async () => { throw new Error('Extension invalidated'); });
  ctx.dom('First', 'Description');
  await assert.doesNotReject(ctx.flush());
  assert.match((await ctx.request()).error, /indisponible/);
});

test('popup handles tab lookup failures and clears previous signals', async () => {
  const elements = { status: { textContent: '', dataset: { level: 'multiple' } }, signals: { replaceChildren() { this.cleared = true; } }, reanalyze: {} };
  vm.runInNewContext(source('popup.js'), { document: { getElementById: (id) => elements[id] }, URL,
    chrome: { tabs: { query: async () => { throw new Error('Tab unavailable'); } } } });
  await tick();
  assert.match(elements.status.textContent, /Rechargez/);
  assert.equal(elements.status.dataset.level, undefined);
  assert.equal(elements.signals.cleared, true);
});

test('options clear history with success feedback and recover from errors', async () => {
  let click, fail = false;
  const button = { addEventListener(_event, fn) { click = fn; } };
  const status = {};
  vm.runInNewContext(source('options.js'), { document: { getElementById: (id) => id === 'clear-history' ? button : status }, chrome: { runtime: { sendMessage: async () => { if (fail) throw Error(); return { ok: true }; } } } });
  await click();
  assert.match(status.textContent, /effacé/);
  fail = true;
  await click();
  assert.match(status.textContent, /indisponible/);
  assert.equal(button.disabled, false);
});

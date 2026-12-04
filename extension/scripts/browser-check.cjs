const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
(async () => {
  const extension = path.resolve(__dirname, '..');
  const context = await chromium.launchPersistentContext(fs.mkdtempSync('/tmp/wokra-browser-'), {
    executablePath: process.env.WOKRA_CHROMIUM_EXECUTABLE || chromium.executablePath(),
    headless: true, ignoreDefaultArgs: ['--disable-extensions'], args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  try {
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker', { timeout: 15000 });
    const id = new URL(worker.url()).host;
    const errors = [];
    worker.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await context.route('https://www.linkedin.com/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body><main>Feed</main></body></html>' }));
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('https://www.linkedin.com/feed/');
    await page.evaluate(() => { history.pushState({}, '', '/jobs/view/123?tracking=secret'); });
    await page.waitForTimeout(700);
    assert.equal(await page.locator('#wokra-ghost-job-badge').count(), 0);
    await page.evaluate(() => { document.querySelector('main').innerHTML = '<h1>Developer</h1><div class="jobs-description__content">Constituer notre vivier. Aucun diplôme requis.</div>'; });
    await page.locator('#wokra-ghost-job-badge').waitFor();
    assert.match(await page.locator('#wokra-ghost-job-badge').innerText(), /Points à vérifier/);
    const first = await worker.evaluate(() => chrome.storage.local.get(null));
    assert.equal(Object.keys(first).length, 1);
    assert.ok(!JSON.stringify(first).includes('secret'));
    await page.evaluate(() => history.pushState({}, '', '/jobs/view/456'));
    await page.waitForTimeout(800);
    assert.equal(await page.locator('#wokra-ghost-job-badge').count(), 0);
    await page.evaluate(() => { document.querySelector('h1').textContent = 'Analyst'; });
    const activeTab = (await worker.evaluate(async () => (await chrome.tabs.query({ url: 'https://www.linkedin.com/*' }))[0].id));
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${id}/popup.html`);
    const analyze = () => popup.evaluate(tabId => chrome.tabs.sendMessage(tabId, { type: 'WOKRA_ANALYZE' }), activeTab);
    assert.match((await analyze()).error, /chargement/);
    assert.equal(Object.keys(await worker.evaluate(() => chrome.storage.local.get(null))).length, 1);
    await page.evaluate(() => { document.querySelector('.jobs-description__content').textContent = 'Subject to funding.'; });
    await page.locator('#wokra-ghost-job-badge').waitFor();
    assert.equal(Object.keys(await worker.evaluate(() => chrome.storage.local.get(null))).length, 2);
    // Exercise popup messaging in an extension page while the offer tab is active.
    await page.bringToFront();
    const result = await analyze();
    assert.equal(result.level, 'review');
    await page.evaluate(() => {
      history.pushState({}, '', '/jobs/view/789');
      document.querySelector('main').innerHTML = '<header data-job-id="456"><h1 class="topcard__title">Analyst</h1><span class="posted-time-ago__text">2 days ago</span></header><section data-job-id="789"><div class="show-more-less-html__markup">Subject to funding.</div></section>';
    });
    assert.match((await analyze()).error, /chargement/);
    await page.evaluate(() => document.querySelector('header').setAttribute('data-job-id', '789'));
    const splitPanelResult = await analyze();
    assert.equal(splitPanelResult.level, 'review');
    assert.ok(splitPanelResult.publishedAt);
    assert.equal(Object.keys(await worker.evaluate(() => chrome.storage.local.get(null))).length, 3);
    // New LinkedIn search layout: generated class names only, offer selected through currentJobId.
    await page.evaluate(() => {
      history.pushState({}, '', '/jobs/search-results/?currentJobId=4495495533&keywords=Chef&origin=JOB_DETAILS_SIMILAR_JOBS_CARD');
      document.querySelector('main').innerHTML = `
        <ul><li data-job-id="111"><a href="/jobs/view/111/">Autre offre</a></li></ul>
        <div class="_9f2a1"><div class="_77bc">
          <a href="/jobs/view/4495495533/?trk=x"><span>Chef de projet</span></a>
          <a href="/company/acme/life/">Acme</a>
          <div><span>Paris, Île-de-France</span><span> · </span><span>Republié il y a 3 mois</span><span> · </span><span>80 candidats</span></div>
        </div><div class="_c01d">
          <h2><span>À propos de l’offre d’emploi</span></h2>
          <div><p>Nous recrutons en permanence des profils variés.</p><ul><li>Date de démarrage à définir</li><li>Il y a 10 ans d’expérience requis</li></ul></div>
        </div></div>`;
    });
    const searchLayout = await analyze();
    assert.equal(searchLayout.error, undefined, JSON.stringify(searchLayout));
    assert.equal(searchLayout.title, 'Chef de projet');
    assert.equal(searchLayout.company, 'Acme');
    assert.equal(searchLayout.location, 'Paris, Île-de-France');
    assert.equal(searchLayout.url, 'https://www.linkedin.com/jobs/view/4495495533');
    assert.equal(searchLayout.level, 'multiple');
    const titles = searchLayout.signals.map(signal => signal.title);
    for (const expected of ['Publication ancienne', 'Offre republiée', 'Recrutement en continu ou besoins futurs', 'Date de prise de poste indéterminée']) assert.ok(titles.includes(expected), `${expected} in ${titles}`);
    assert.deepEqual(searchLayout.diagnostic, { dateText: '', title: true, company: true, description: true, date: true, mismatch: false, stale: false });
    // Same offer opened directly: identical identity, no duplicate entry.
    await page.evaluate(() => history.pushState({}, '', '/jobs/view/4495495533/'));
    await page.evaluate(() => { document.querySelector('._c01d p').textContent = 'Nous recrutons en permanence des profils variés et motivés.'; });
    const directLayout = await analyze();
    assert.equal(directLayout.url, 'https://www.linkedin.com/jobs/view/4495495533');
    assert.equal(Object.keys(await worker.evaluate(() => chrome.storage.local.get(null))).length, 4);
    // Single offer page as seen on LinkedIn (Dec. 2026): top card and "About the job" in separate cards,
    // a text-less logo link, the title only in the tab title, a company link inside the description.
    await page.evaluate(() => {
      history.pushState({}, '', '/jobs/view/4497671032/');
      document.title = '(3) Order Management Specialist with French/German | Destination Workplace | LinkedIn';
      document.querySelector('main').innerHTML = `
        <div class="_a1"><div class="_b2">
          <section>${'<div>'.repeat(15)}<a href="/company/destination-workplace/life/"><img alt=""></a><a href="/company/destination-workplace/life/">Destination Workplace</a>
            <p class="_t">Order Management Specialist with French/German</p>
            <div><span>Sofia City, Bulgaria</span><span> · </span><span>1 day ago</span><span> · </span><span>7 applicants</span></div>
            <div>Promoted by hirer · Actively reviewing applicants</div>${'</div>'.repeat(15)}</section>
          <section><h2>Use AI to assess how you fit</h2><p>Get AI-powered advice on this job.</p></section>
          <div class="_d4">
            <section>${'<div>'.repeat(12)}<div><h2>About the job</h2><div><p>At <a href="/company/other-group/">Other Group</a>, we believe the right job is key.</p>
              <p>We are partnering with an industrial group 10 years ago founded.</p></div></div>${'</div>'.repeat(12)}</section>
            <section><h2>More jobs</h2><a href="/company/other-co/">Other Co</a><p><span class="visually-hidden">Posted 2 weeks ago</span><span>2 weeks ago</span></p></section>
            <section><h2>About the company</h2><a href="/company/destination-workplace/"><img alt=""></a><a href="/company/destination-workplace/">Destination Workplace</a><p>1,234 followers</p></section>
          </div>
        </div></div>`;
    });
    const viewLayout = await analyze();
    assert.equal(viewLayout.error, undefined, JSON.stringify(viewLayout));
    assert.equal(viewLayout.title, 'Order Management Specialist with French/German');
    assert.equal(viewLayout.company, 'Destination Workplace');
    assert.equal(viewLayout.location, 'Sofia City, Bulgaria');
    assert.ok(Math.abs(Date.now() - Date.parse(viewLayout.publishedAt) - 86400000) < 60000, viewLayout.publishedAt);
    assert.deepEqual(viewLayout.diagnostic, { dateText: '', title: true, company: true, description: true, date: true, mismatch: false, stale: false });
    const options = await context.newPage();
    await options.goto(`chrome-extension://${id}/options.html`);
    await options.locator('#clear-history').click();
    await options.getByText('L’historique local a été effacé.').waitFor();
    assert.equal(Object.keys(await worker.evaluate(() => chrome.storage.local.get(null))).length, 0);
    assert.deepEqual(errors, []);
    console.log('Browser: extension load, delayed DOM, SPA navigation, canonical storage, tab messaging and options deletion PASS');
  } finally { await context.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

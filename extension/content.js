(function () {
  "use strict";
  if (globalThis.WokraContentLoaded) return;
  globalThis.WokraContentLoaded = true;
  const detector = globalThis.WokraDetector;
  let currentUrl = detector.canonicalUrl(location.href);
  let generation = 0;
  let lastSignature = "";
  let previousDescription;
  let observedDescription;
  let pending;
  let timer;
  let dismissed = false;
  const removeBadge = () => document.getElementById("wokra-ghost-job-badge")?.remove();
  function field(selectors, scope = document) {
    for (const selector of selectors.split(",")) {
      const element = scope.querySelector(selector.trim());
      const value = element?.textContent?.trim();
      if (value) return { element, value };
    }
    return { value: "" };
  }
  const text = (selectors, scope) => field(selectors, scope).value;
  const titleSelectors = ".job-details-jobs-unified-top-card__job-title, .jobs-unified-top-card__job-title, .topcard__title";
  function identity(element) {
    const panel = element?.closest("[data-job-id], [data-entity-urn^='urn:li:jobPosting:'], [data-entity-urn^='urn:li:fsd_jobPosting:']");
    const id = panel?.getAttribute("data-job-id") || panel?.getAttribute("data-entity-urn")?.split(":").pop();
    return { panel, id };
  }
  // Visible text keeps line breaks between list items and paragraphs; textContent glues them together.
  const visibleText = (element) => (element?.innerText || element?.textContent || "").trim();
  // Text nodes under `root` (outside `exclude`) whose normalized text passes `test`, as their parent elements.
  function* textElements(root, test, exclude) {
    if (!root || !document.createTreeWalker) return;
    const walker = document.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const value = node.nodeValue.trim();
      if (!value || contains(exclude, node)) continue;
      if (test(detector.normalize(value), value)) yield node.parentElement;
    }
  }
  const aboutJob = /^(?:a propos de (?:l offre(?: d emploi)?|cette offre(?: d emploi)?|l emploi|ce poste)|a propos du poste|description (?:du poste|de l offre|de l emploi)|about (?:the|this) (?:job|role|position)|job description)\s*:?$/;
  // Fallback when LinkedIn renames its classes (new /jobs/search-results/ layout): the block under
  // the "About the job" heading, whatever tag carries it.
  function descriptionByHeading() {
    const labels = [...(document.querySelectorAll?.("h2, h3") || [])].filter((heading) => aboutJob.test(detector.normalize(heading.textContent?.trim())));
    if (!labels.length) labels.push(...textElements(document.body, (value, raw) => raw.length < 60 && aboutJob.test(value)));
    for (const label of labels) {
      const heading = label.textContent?.trim() || "";
      // Climb until the block holds more than the heading itself.
      let element = label;
      for (let depth = 0; element && element !== document.body && depth < 8; depth++) {
        if ((element.textContent || "").trim().length > heading.length + 15) break;
        element = element.parentElement;
      }
      if (!element || element === document.body) continue;
      const value = visibleText(element).replace(heading, "").trim();
      if (value) return { element, value };
    }
    return { value: "" };
  }
  function readDescription() {
    let found = field(".jobs-description__content, .jobs-box__html-content, .jobs-description-content__text, .show-more-less-html__markup, .jobs-description");
    if (found.value) found.value = visibleText(found.element) || found.value;
    else found = descriptionByHeading();
    const { element, value } = found;
    return { element, ...identity(element), value: value.slice(0, 30000) };
  }
  const contains = (outer, inner) => typeof outer?.contains === "function" && outer.contains(inner);
  const metaLine = (value) => /\b(?:il y a|ago|republie|reposted)\b/.test(value);
  // Among `candidates`, the one sharing the deepest ancestor with `reference`, i.e. the closest in
  // the page structure, however deep LinkedIn nests it.
  function closestTo(reference, candidates) {
    const distance = new Map();
    let level = 0;
    for (let node = reference; node; node = node.parentElement) distance.set(node, level++);
    let best = null;
    let bestDistance = Infinity;
    for (const candidate of candidates) {
      let node = candidate;
      while (node && !distance.has(node)) node = node.parentElement;
      const value = node ? distance.get(node) : Infinity;
      if (value < bestDistance) { best = candidate; bestDistance = value; }
    }
    return best;
  }
  // Text nodes joined with spaces: LinkedIn glues a screen-reader copy to the visible text
  // ("Posted 2 weeks ago" + "2 weeks ago" reads "ago2 weeks" with textContent).
  function spacedText(element) {
    if (!element || !document.createTreeWalker) return element?.textContent?.trim() || "";
    const parts = [];
    const walker = document.createTreeWalker(element, 4 /* NodeFilter.SHOW_TEXT */);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) parts.push(node.nodeValue);
    return parts.join(" ").replace(/\s+/g, " ").trim();
  }
  // The offer's title as displayed next to its company and date (the top card). Company and date
  // are searched around it, not around the description: other cards near the description (similar
  // offers, "About the company") carry their own company links and dates. When several elements
  // show the title (results list and detail panel), the one closest to the description wins.
  function titleAnchor(title, description) {
    const wanted = detector.normalize(title.value).replace(/\s+/g, " ").trim();
    const candidates = wanted ? [...textElements(document.body, (value) => value.replace(/\s+/g, " ") === wanted, description)] : [];
    if (title.element && !contains(description, title.element)) candidates.push(title.element);
    return closestTo(description, candidates) || description;
  }
  function companyNear(anchor, description) {
    const links = [...(document.querySelectorAll?.('a[href*="/company/"]') || [])]
      .filter((link) => link.textContent?.trim() && !contains(description, link));
    return closestTo(anchor, links)?.textContent.trim() || "";
  }
  // The "Paris · il y a 2 semaines · 80 candidats" line, outside the description itself.
  function metadataNear(anchor, description) {
    const element = closestTo(anchor, [...textElements(document.body, metaLine, description)]);
    const line = spacedText(element?.parentElement);
    return line.length < 300 ? line : spacedText(element);
  }
  function extract() {
    const description = readDescription();
    let scope = description.panel || document;
    let title = field(`${titleSelectors}, h1`, scope);
    if (description.panel && !title.value) {
      // Some layouts put the job title and the identified description in sibling blocks.
      for (let parent = scope.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        const candidate = field(titleSelectors, parent);
        if (!candidate.value) continue;
        const { id } = identity(candidate.element);
        if (!id || id === description.id) {
          title = candidate;
          scope = parent;
        }
        break;
      }
    }
    if (!title.value) {
      // Fallback: the offer title links to its own /jobs/view/<id> page.
      const id = currentUrl.split("/").pop();
      title = field(`a[href*="/jobs/view/"][href*="${id}"]`);
    }
    if (!title.value && /^\/jobs\/view\//.test(location.pathname || "")) {
      // Last resort on a single offer page: "(2) Title | Company | LinkedIn".
      const value = String(document.title || "").replace(/^\(\d+\+?\)\s*/, "").split(" | ")[0].trim();
      if (value && !/^linkedin$/i.test(value)) title = { value };
    }
    let company = text(".job-details-jobs-unified-top-card__company-name, .jobs-unified-top-card__company-name, .topcard__org-name-link", scope);
    const date = text(".jobs-unified-top-card__posted-date, .posted-time-ago, .posted-time-ago__text", scope);
    let subtitle = text(".job-details-jobs-unified-top-card__primary-description-container, .jobs-unified-top-card__subtitle", scope);
    const anchor = description.element && (!company || (!date && !subtitle)) ? titleAnchor(title, description.element) : null;
    if (!company && anchor) company = companyNear(anchor, description.element);
    if (!date && !subtitle && anchor) subtitle = metadataNear(anchor, description.element);
    const dateText = date || subtitle;
    const place = text(".job-details-jobs-unified-top-card__primary-description-container, .jobs-unified-top-card__bullet, .topcard__flavor--bullet", scope) ||
      (subtitle.includes("·") ? subtitle : "");
    return {
      description,
      dateText,
      job: {
        title: title.value,
        company,
        location: place.split("·")[0].trim(),
        description: description.value,
        publishedAt: detector.parseDate(dateText, { relativeOnly: !date }),
        reposted: /\b(?:republie|reposted)\b/.test(detector.normalize(`${date} ${subtitle}`)),
        url: currentUrl,
      },
    };
  }
  // What could be read on the page, shown in the popup to explain a failed or partial analysis.
  function diagnose({ description, dateText, job }) {
    return {
      dateText: job.publishedAt ? "" : String(dateText || "").slice(0, 120),
      title: Boolean(job.title),
      company: Boolean(job.company),
      description: Boolean(job.description),
      date: Boolean(job.publishedAt),
      mismatch: Boolean(description.id && !currentUrl.endsWith(`/${description.id}`)),
      stale: currentUrl !== previousDescription?.url && description.value === previousDescription?.value &&
        (!description.id || description.element === previousDescription.element),
    };
  }
  function stampFor(offer, diagnostic = diagnose(offer)) {
    const { description, dateText, job } = offer;
    if (!diagnostic.title || !diagnostic.description || diagnostic.mismatch || diagnostic.stale) return "";
    return JSON.stringify([description.id, job.title, job.company, job.location, dateText, job.description]);
  }
  function syncUrl() {
    const next = detector.canonicalUrl(location.href);
    if (next === currentUrl) return;
    // LinkedIn changes the URL before replacing the previous offer's DOM.
    if (currentUrl) {
      const description = observedDescription || readDescription();
      if (description.value && (!description.id || currentUrl.endsWith(`/${description.id}`))) {
        previousDescription = { ...description, url: currentUrl };
      }
    }
    currentUrl = next;
    observedDescription = null;
    lastSignature = "";
    generation++;
    dismissed = false;
    removeBadge();
  }
  function show(job) {
    if (dismissed) return;
    removeBadge();
    const badge = document.createElement("aside");
    badge.id = "wokra-ghost-job-badge";
    badge.setAttribute("role", "status");
    const title = document.createElement("strong");
    title.textContent = `Wokra · ${job.label}`;
    const detail = document.createElement("span");
    detail.textContent = job.signals.length ? `${job.signals.length} indice(s) à vérifier`
      : job.level === "none" ? "Offre lue en entier, rien de suspect repéré"
      : "Analyse partielle : la date de publication n’a pas pu être lue";
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "×";
    close.setAttribute("aria-label", "Masquer l’analyse");
    close.onclick = () => { dismissed = true; removeBadge(); };
    badge.append(title, detail, close);
    document.documentElement.appendChild(badge);
  }
  async function analyze(force = false) {
    syncUrl();
    if (!currentUrl) return null;
    const offer = extract();
    const diagnostic = diagnose(offer);
    const stamp = stampFor(offer, diagnostic);
    if (!stamp) {
      removeBadge();
      return { error: "Descriptif indisponible ou en cours de chargement. Affichez l’offre complète puis réessayez.", diagnostic };
    }
    observedDescription = offer.description;
    if (!force && stamp === lastSignature) return null;
    if (pending?.stamp === stamp && pending.generation === generation) return pending.promise;
    const version = generation;
    const url = currentUrl;
    const promise = (async () => {
      const job = await chrome.runtime.sendMessage({ type: "WOKRA_RECORD", job: offer.job });
      syncUrl();
      if (version !== generation || url !== currentUrl || stamp !== stampFor(extract())) return { error: "L’offre a changé pendant l’analyse. Réessayez." };
      if (!job || job.error) throw new Error(job?.error || "Analyse indisponible");
      lastSignature = stamp;
      show(job);
      return { ...job, diagnostic };
    })();
    pending = { stamp, generation: version, promise };
    try { return await promise; } finally { if (pending?.promise === promise) pending = null; }
  }
  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (message?.type !== "WOKRA_ANALYZE") return false;
    analyze(true).then(respond, () => {
      removeBadge();
      respond({ error: "Analyse indisponible. Rechargez l’offre puis réessayez." });
    });
    return true;
  });
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => analyze().catch(removeBadge), 300);
  }
  new MutationObserver((mutations) => {
    if (mutations.some((mutation) => !mutation.target.closest?.("#wokra-ghost-job-badge") &&
      [...mutation.addedNodes, ...mutation.removedNodes].some((node) => node.id !== "wokra-ghost-job-badge"))) schedule();
    else if (mutations.some((mutation) => mutation.type === "attributes" ||
      (mutation.type === "characterData" && !mutation.target.parentElement?.closest("#wokra-ghost-job-badge")))) schedule();
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributeFilter: ["data-job-id", "data-entity-urn"] });
  setInterval(() => { const previous = generation; syncUrl(); if (previous !== generation) schedule(); }, 500);
  schedule();
})();

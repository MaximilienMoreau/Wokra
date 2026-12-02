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
  // Fallback when LinkedIn renames its classes: the block under the "About the job" heading.
  function descriptionByHeading() {
    for (const heading of document.querySelectorAll?.("h2, h3") || []) {
      const label = heading.textContent?.trim() || "";
      if (!/^(?:a propos de l offre d emploi|a propos du poste|about the job)$/.test(detector.normalize(label))) continue;
      const element = heading.parentElement;
      const value = element?.textContent?.replace(label, "").trim();
      if (value) return { element, value };
    }
    return { value: "" };
  }
  function readDescription() {
    let found = field(".jobs-description__content, .jobs-box__html-content, .jobs-description-content__text, .show-more-less-html__markup, .jobs-description");
    if (!found.value) found = descriptionByHeading();
    const { element, value } = found;
    return { element, ...identity(element), value: value.slice(0, 30000) };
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
    const date = text(".jobs-unified-top-card__posted-date, .posted-time-ago, .posted-time-ago__text", scope);
    const subtitle = text(".job-details-jobs-unified-top-card__primary-description-container, .jobs-unified-top-card__subtitle", scope);
    const dateText = date || subtitle;
    return {
      description,
      dateText,
      job: {
        title: title.value,
        company: text(".job-details-jobs-unified-top-card__company-name, .jobs-unified-top-card__company-name, .topcard__org-name-link", scope),
        location: text(".job-details-jobs-unified-top-card__primary-description-container, .jobs-unified-top-card__bullet, .topcard__flavor--bullet", scope).split("·")[0].trim(),
        description: description.value,
        publishedAt: detector.parseDate(dateText, { relativeOnly: !date }),
        reposted: /\b(?:republie|reposted)\b/.test(detector.normalize(`${date} ${subtitle}`)),
        url: currentUrl,
      },
    };
  }
  // What could be read on the page, shown in the popup to explain a failed or partial analysis.
  function diagnose({ description, job }) {
    return {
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
    detail.textContent = job.signals.length ? `${job.signals.length} indice(s) à vérifier` : "Aucun indice identifié dans le texte disponible";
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

(function (root) {
  "use strict";

  function normalize(value) {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[’']/g, " ")
      .toLowerCase();
  }

  function canonicalUrl(input) {
    try {
      const url = new URL(input);
      if (url.protocol !== "https:" || !(url.hostname === "linkedin.com" || url.hostname.endsWith(".linkedin.com"))) return null;
      const match = url.pathname.match(/^\/jobs\/view\/(?:[^/]*-)?(\d+)\/?$/);
      // Search, collections and recommendations show the open offer through ?currentJobId=.
      const listed = /^\/jobs(?:\/|$)/.test(url.pathname) && url.searchParams.get("currentJobId")?.match(/^\d+$/);
      const id = match?.[1] || listed?.[0];
      return id ? `https://www.linkedin.com/jobs/view/${id}` : null;
    } catch { return null; }
  }

  function validDate(year, month, day) {
    const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
    return date.getUTCFullYear() === Number(year) && date.getUTCMonth() === Number(month) - 1 && date.getUTCDate() === Number(day)
      ? date.toISOString() : null;
  }

  function parseDate(text, { relativeOnly = false } = {}) {
    const value = normalize(text);
    if (relativeOnly) {
      // Lookarounds instead of \b: LinkedIn may glue texts together ("ago2 weeks ago").
      const relative = value.match(/\bil y a\s+(\d+\s*\+?\s*(?:jours?|semaines?|mois|ans?))(?![a-z])|(?<!\d)(\d+\s*\+?\s*(?:days?|weeks?|months?|years?))\s+ago(?![a-z])/);
      return relative ? parseDate(relative[1] || relative[2]) : null;
    }
    if (/\b(aujourd hui|today)\b/.test(value)) return new Date().toISOString();
    if (/\b(hier|yesterday)\b/.test(value)) return new Date(Date.now() - 86400000).toISOString();
    let match = value.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
    if (match) return validDate(match[1], match[2], match[3]);
    match = value.match(/\b(\d{1,2})[\s/-]+(\d{1,2})[\s/-]+(\d{4})\b/);
    if (match) return validDate(match[3], match[2], match[1]);
    const months = {
      janvier: 1, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, aout: 8,
      septembre: 9, octobre: 10, novembre: 11, decembre: 12, january: 1, february: 2,
      march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10,
      november: 11, december: 12,
    };
    const names = Object.keys(months).join("|");
    match = value.match(new RegExp(`\\b(\\d{1,2})\\s+(${names})\\s+(\\d{4})\\b`));
    if (match) return validDate(match[3], months[match[2]], match[1]);
    match = value.match(new RegExp(`\\b(${names})\\s+(\\d{1,2})(?:st|nd|rd|th)?[,]?\\s+(\\d{4})\\b`));
    if (match) return validDate(match[3], months[match[1]], match[2]);
    match = value.match(/\b(\d+)\s*\+?\s*(jours?|days?|semaines?|weeks?|mois|months?|ans?|years?)\b/);
    if (!match) return null;
    const units = { jour: 1, jours: 1, day: 1, days: 1, semaine: 7, semaines: 7, week: 7, weeks: 7, mois: 30, month: 30, months: 30, an: 365, ans: 365, year: 365, years: 365 };
    const date = new Date(Date.now() - Number(match[1]) * units[match[2]] * 86400000);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
  }

  // Normalizes while remembering, for each normalized character, its offset in the original text.
  function normalizeWithMap(text) {
    const source = String(text || "");
    let plain = "";
    const map = [];
    for (let i = 0; i < source.length;) {
      const char = String.fromCodePoint(source.codePointAt(i));
      const normalized = normalize(char);
      for (let k = 0; k < normalized.length; k++) map.push(i);
      plain += normalized;
      i += char.length;
    }
    map.push(source.length);
    return { source, plain, map };
  }

  // Negation is scoped to the clause containing a signal, never the entire offer.
  // Returns the [start, end) range of the first affirmative occurrence in `plain`, or null.
  function affirmativeMatch(plain, pattern) {
    const occurrences = new RegExp(pattern.source, pattern.flags + "g");
    // Questions are blanked with the same length so offsets stay aligned.
    const statements = plain.replace(/[^.!?\n]*\?/g, (question) => "\n".repeat(question.length));
    const clauses = [];
    let start = 0;
    for (const separator of statements.matchAll(/[,.!;\n]+|\b(?:mais|but)\b/g)) {
      clauses.push([start, statements.slice(start, separator.index)]);
      start = separator.index + separator[0].length;
    }
    clauses.push([start, statements.slice(start)]);
    for (const [offset, clause] of clauses) {
      for (const match of clause.matchAll(occurrences)) {
        const before = clause.slice(Math.max(0, match.index - 65), match.index);
        if (!/\b(?:ne|n|pas|aucun|sans|jamais|not|no|never|without|don t|doesn t)\b(?:\s+[a-z]+){0,5}\s*$/.test(before)) {
          return [offset + match.index, offset + match.index + match[0].length];
        }
      }
    }
    return null;
  }

  function excerpt({ source, map }, [start, end], context = 50) {
    const from = map[start];
    const to = map[end];
    let left = Math.max(0, from - context);
    let right = Math.min(source.length, to + context);
    if (left > 0) left = source.indexOf(" ", left) + 1 || left;
    if (left > from) left = from;
    if (right < source.length) right = Math.max(to, source.lastIndexOf(" ", right));
    const clean = (value) => value.replace(/\s+/g, " ");
    return `${left > 0 ? "…" : ""}${clean(source.slice(left, right)).trim()}${right < source.length ? "…" : ""}`;
  }

  const unknownCompany = "Entreprise non précisée";

  // Identifies the same offer published under several LinkedIn ids: title, company and city.
  function offerKey(job) {
    const company = String(job?.company || "").trim();
    if (!job?.title?.trim() || !company || company === unknownCompany) return null;
    const city = String(job.location || "").split("·")[0];
    return [job.title, company, city].map((value) => normalize(value).replace(/\s+/g, " ").trim()).join("|");
  }

  // Each rule belongs to a family; "multiple" requires two distinct families so one idea never counts twice.
  const textRules = [
    {
      family: "pool",
      title: "Mention d’un vivier de candidats",
      detail: "Le texte évoque une réserve de candidatures. Demandez si un poste est disponible maintenant.",
      pattern: /\b(?:(?:constitu(?:er|e|ons)|aliment(?:er|ons)|rejoindre) (?:notre |un |le )?(?:vivier|reserve de candidats)|constitution d un vivier|(?:join|build|building|maintain|maintaining) (?:our |a |the )?(?:talent pool|candidate pool))\b/,
    },
    {
      family: "pool",
      title: "Recrutement en continu ou besoins futurs",
      detail: "Le texte parle de recrutements réguliers ou d’opportunités à venir plutôt que d’un poste précis. Demandez si ce poste est ouvert aujourd’hui.",
      pattern: /\b(?:nous recrutons (?:en permanence|regulierement|toute l annee|tout au long de l annee)|recrutement (?:en continu|continu|tout au long de l annee)|(?:postes?|opportunites) (?:a pourvoir )?(?:regulierement|tout au long de l annee)|(?:futures|prochaines) opportunites|opportunites (?:futures|a venir)|candidatures? spontanees?|(?:we are|we re) always (?:looking|hiring|on the lookout)|ongoing (?:recruitment|hiring)|continuous(?:ly)? (?:recruitment|recruiting|hiring)|future (?:opportunities|openings|vacancies|positions|roles)|evergreen (?:role|position|requisition|job)|general application)\b/,
    },
    {
      family: "condition",
      title: "Recrutement soumis à une condition",
      detail: "Le poste semble dépendre d’un contrat, d’un marché ou d’un financement à obtenir.",
      pattern: /\b(?:(?:sous reserve (?:de|d)|conditionne a|dans l attente de) (?:la signature|l obtention|(?:un |du |le |d un )?(?:futur contrat|contrat|marche|financement))|(?:subject to|contingent on|pending) (?:the |a |an )?(?:contract|funding|financing|budget|approval))\b/,
    },
    {
      family: "condition",
      title: "Date de prise de poste indéterminée",
      detail: "Le démarrage n’est pas fixé. Demandez quand le poste doit réellement être pourvu.",
      pattern: /\b(?:date (?:de |d )?(?:demarrage|debut|prise de poste|embauche|integration) (?:a definir|a determiner|a confirmer|non definie|indeterminee)|start(?:ing)? date (?:tbd|tbc|to be (?:determined|confirmed|defined|announced)))\b/,
    },
    {
      family: "employer",
      title: "Employeur non identifié",
      detail: "L’offre semble publiée pour un client ou une entreprise anonyme. Demandez le nom de l’employeur avant d’envoyer des informations personnelles.",
      pattern: /\b(?:entreprise (?:confidentielle|anonyme)|client (?:confidentiel|anonyme)|pour le compte (?:de|d) (?:notre|un|un de nos|l un de nos) clients?|notre client|confidential (?:company|client|employer)|on behalf of (?:our|a|one of our) clients?|our client)\b/,
    },
  ];

  function assessText(text, publishedAt, history, context = {}) {
    const found = [];
    const add = (family, title, detail, quote) => {
      if (!found.some((signal) => signal.title === title)) found.push({ family, title, detail, ...(quote && { excerpt: quote }) });
    };
    const mapped = normalizeWithMap(text);
    if (publishedAt && Date.now() - Date.parse(publishedAt) >= 90 * 86400000) {
      add("temporal", "Publication ancienne",
        "L’annonce semble en ligne depuis au moins 90 jours. Cela peut aussi s’expliquer par un métier en tension ou un recrutement continu.");
    }
    if (
      history &&
      Date.parse(history.lastSeenAt) - Date.parse(history.firstSeenAt) >= 90 * 86400000 &&
      history.observations >= 2
    ) {
      add("temporal", "Offre observée sur la durée",
        "Wokra a observé cette même annonce sur au moins 90 jours. Cela ne prouve pas une présence continue.");
    }
    if (context.reposted) {
      add("temporal", "Offre republiée",
        "LinkedIn indique que l’annonce a été republiée. Une offre remise en avant plusieurs fois peut rester ouverte sans recrutement actif.");
    }
    if (context.duplicates?.count > 0) {
      const { count, firstSeenAt } = context.duplicates;
      const since = Date.parse(firstSeenAt) ? ` depuis le ${new Date(firstSeenAt).toLocaleDateString("fr-FR", { timeZone: "UTC" })}` : "";
      add("temporal", "Offre déjà publiée sous un autre identifiant",
        `Wokra a déjà vu ${count === 1 ? "une autre annonce" : `${count} autres annonces`} avec le même titre, la même entreprise et le même lieu${since}. Republier une offre sous un nouvel identifiant remet sa date de publication à zéro.`);
    }
    for (const rule of textRules) {
      const range = affirmativeMatch(mapped.plain, rule.pattern);
      if (range) add(rule.family, rule.title, rule.detail, excerpt(mapped, range));
    }
    if (/^(?:confidenti|anonym)/.test(normalize(context.company).trim())) {
      const rule = textRules.find((candidate) => candidate.family === "employer");
      add(rule.family, rule.title, rule.detail);
    }
    const families = new Set(found.map((signal) => signal.family)).size;
    // Without signals, "none" only when the offer was fully read (text and publication date):
    // otherwise an old offer whose date could not be read would look clean.
    const complete = Boolean(mapped.plain.trim() && publishedAt);
    const level = families >= 2 ? "multiple" : found.length ? "review" : complete ? "none" : "unknown";
    return {
      level,
      label: {
        none: "Aucun indice détecté",
        unknown: "Données insuffisantes",
        review: "Points à vérifier",
        multiple: "Plusieurs indices à vérifier",
      }[level],
      signals: found.map(({ family, ...signal }) => signal),
    };
  }

  function analyzeJob(input) {
    const title = input.title || "Offre LinkedIn";
    const description = input.description || input.text || "";
    return Object.assign(
      {
        title,
        company: input.company || unknownCompany,
        location: input.location || "Lieu non précisé",
        url: canonicalUrl(input.url) || "",
        publishedAt: input.publishedAt || null,
      },
      assessText(description, input.publishedAt, input.history, { reposted: Boolean(input.reposted), company: input.company, duplicates: input.duplicates }),
    );
  }

  root.WokraDetector = { normalize, canonicalUrl, parseDate, assessText, analyzeJob, offerKey };
})(typeof globalThis !== "undefined" ? globalThis : self);

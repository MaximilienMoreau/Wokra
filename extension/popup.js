(function () {
  const status = document.getElementById("status");
  const signals = document.getElementById("signals");
  const diagnosticLine = document.getElementById("diagnostic");
  function renderDiagnostic(diagnostic) {
    if (!diagnosticLine) return;
    diagnosticLine.hidden = !diagnostic;
    if (!diagnostic) return;
    const mark = (ok) => (ok ? "✓" : "✗");
    const parts = [
      `Titre ${mark(diagnostic.title)}`,
      `Entreprise ${mark(diagnostic.company)}`,
      `Descriptif ${mark(diagnostic.description)}`,
      `Date ${mark(diagnostic.date)}`,
    ];
    let note = "";
    if (!diagnostic.date) note += diagnostic.dateText ? ` Date lue mais non comprise : « ${diagnostic.dateText} ».` : " Aucune date trouvée près du descriptif.";
    if (diagnostic.mismatch) note += " Le panneau affiché ne correspond pas encore à l’offre sélectionnée.";
    else if (diagnostic.stale) note += " Le descriptif affiché est encore celui de l’offre précédente.";
    diagnosticLine.textContent = `Lu sur la page : ${parts.join(" · ")}.${note}`;
  }
  function render(job) {
    if (!job) {
      status.textContent = "Ouvrez une offre LinkedIn pour lancer l’analyse.";
      return;
    }
    status.textContent = job.label;
    status.dataset.level = job.level || "unknown";
    signals.replaceChildren(
      ...(job.signals || []).map((signal) => {
        const li = document.createElement("li");
        const title = document.createElement("strong");
        const detail = document.createElement("span");
        title.textContent = signal.title;
        detail.textContent = signal.detail;
        li.append(title, detail);
        if (signal.excerpt) {
          const quote = document.createElement("q");
          quote.textContent = signal.excerpt;
          li.append(quote);
        }
        return li;
      }),
    );
  }
  async function run() {
    signals.replaceChildren();
    renderDiagnostic(null);
    status.textContent = "Analyse en cours…";
    delete status.dataset.level;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      let isOffer = false;
      try {
        const url = new URL(tab?.url || "");
        isOffer = Boolean(globalThis.WokraDetector.canonicalUrl(url.href));
      } catch {
        isOffer = false;
      }
      if (!tab?.id || !isOffer) {
        render(null);
        return;
      }
      const result = await chrome.tabs.sendMessage(tab.id, { type: "WOKRA_ANALYZE" });
      renderDiagnostic(result?.diagnostic);
      if (result?.error) {
        status.textContent = result.error;
        signals.replaceChildren();
      } else {
        render(result);
      }
    } catch {
      status.textContent = "Rechargez l’offre LinkedIn puis réessayez.";
    }
  }
  document.getElementById("reanalyze").onclick = run;
  run();
})();

// ===== Composants d'interface : notifications, modales, volet, confirmations =====
(function () {
  const $ = (sel, root = document) => root.querySelector(sel);
  ERP.$ = $;
  ERP.$$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  // Petit bus d'événements : "data-changed" est émis après chaque opération
  // pour que le tableau de bord et les compteurs se rafraîchissent.
  const listeners = {};
  ERP.on = (evt, fn) => { (listeners[evt] = listeners[evt] || []).push(fn); return () => { listeners[evt] = listeners[evt].filter((f) => f !== fn); }; };
  ERP.emit = (evt, data) => (listeners[evt] || []).forEach((fn) => { try { fn(data); } catch (e) { console.error(e); } });

  // ---------------------------------------------------------------
  // Toasts
  // ---------------------------------------------------------------
  ERP.toast = function (message, type = "success", title) {
    let box = $(".toasts");
    if (!box) { box = document.createElement("div"); box.className = "toasts"; box.setAttribute("aria-live", "polite"); document.body.appendChild(box); }
    const el = document.createElement("div");
    el.className = "toast " + type;
    el.setAttribute("role", type === "error" ? "alert" : "status");
    el.innerHTML = `<div class="toast-text">${title ? `<strong>${ERP.esc(title)}</strong>` : ""}${ERP.esc(message)}</div>
      <button aria-label="Fermer">${ERP.icon("x", 16)}</button>`;
    el.querySelector("button").onclick = () => el.remove();
    box.appendChild(el);
    setTimeout(() => el.remove(), type === "error" ? 8000 : 4000);
  };

  // ---------------------------------------------------------------
  // Modale générique
  //   ERP.modal({ title, body: html|Node, size: 'sm'|'lg', actions: [{label, kind, onClick}] })
  //   onClick(close) peut renvoyer une promesse ; le bouton passe en chargement.
  // ---------------------------------------------------------------
  ERP.modal = function ({ title, body = "", size = "", actions = [], onClose } = {}) {
    const overlay = document.createElement("div");
    overlay.className = "overlay";
    overlay.innerHTML = `
      <div class="modal ${size}" role="dialog" aria-modal="true" aria-label="${ERP.esc(title)}">
        <div class="modal-head"><h2>${ERP.esc(title)}</h2>
          <button class="icon-btn" data-close aria-label="Fermer">${ERP.icon("x")}</button></div>
        <div class="modal-body"></div>
        ${actions.length ? '<div class="modal-foot"></div>' : ""}
      </div>`;
    const bodyEl = overlay.querySelector(".modal-body");
    if (typeof body === "string") bodyEl.innerHTML = body; else bodyEl.appendChild(body);

    const close = () => { overlay.remove(); document.removeEventListener("keydown", onKey); onClose && onClose(); };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) close(); });
    overlay.querySelector("[data-close]").onclick = close;

    const foot = overlay.querySelector(".modal-foot");
    actions.forEach((a) => {
      const b = document.createElement("button");
      b.className = "btn " + (a.kind ? "btn-" + a.kind : "");
      b.type = a.submit ? "submit" : "button";
      b.innerHTML = (a.icon ? ERP.icon(a.icon, 16) : "") + ERP.esc(a.label);
      b.onclick = async () => {
        if (!a.onClick) return close();
        const old = b.innerHTML;
        b.disabled = true; b.innerHTML = '<span class="spinner"></span>' + ERP.esc(a.label);
        try { await a.onClick(close, overlay); } finally { b.disabled = false; b.innerHTML = old; }
      };
      foot.appendChild(b);
    });
    document.body.appendChild(overlay);
    const first = overlay.querySelector("input, select, textarea");
    if (first) setTimeout(() => first.focus(), 30);
    return { el: overlay, body: bodyEl, close };
  };

  // Confirmation : renvoie une promesse booléenne
  ERP.confirm = function (message, { title = "Confirmation", ok = "Confirmer", danger = false } = {}) {
    return new Promise((resolve) => {
      let done = false;
      const m = ERP.modal({
        title, size: "sm", body: `<p style="margin:0">${message}</p>`,
        onClose: () => { if (!done) resolve(false); },
        actions: [
          { label: "Annuler" },
          { label: ok, kind: danger ? "danger solid" : "primary", onClick: (close) => { done = true; resolve(true); close(); } },
        ],
      });
      return m;
    });
  };

  // ---------------------------------------------------------------
  // Volet latéral de détail avec onglets
  //   ERP.drawer({ title, subtitle, badge, actions:[{label, icon, kind, run}], tabs:[{label, render(el)}] })
  // ---------------------------------------------------------------
  ERP.drawer = function ({ title, subtitle = "", badge = "", actions = [], tabs = [], onClose }) {
    const overlay = document.createElement("div");
    overlay.className = "overlay drawer-overlay";
    overlay.innerHTML = `
      <aside class="drawer" role="dialog" aria-modal="true" aria-label="${ERP.esc(title)}">
        <div class="drawer-head">
          <div class="drawer-title">
            <div><div class="row"><h2>${ERP.esc(title)}</h2>${badge}</div>
              ${subtitle ? `<div class="page-sub">${subtitle}</div>` : ""}</div>
            <button class="icon-btn" data-close aria-label="Fermer">${ERP.icon("x")}</button>
          </div>
          <div class="drawer-actions"></div>
          <div class="tabs" role="tablist"></div>
        </div>
        <div class="drawer-body"></div>
      </aside>`;
    const close = () => { overlay.remove(); document.removeEventListener("keydown", onKey); onClose && onClose(); };
    const onKey = (e) => { if (e.key === "Escape" && !document.querySelector(".overlay:not(.drawer-overlay)")) close(); };
    document.addEventListener("keydown", onKey);
    overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) close(); });
    overlay.querySelector("[data-close]").onclick = close;

    const actBox = overlay.querySelector(".drawer-actions");
    actions.filter(Boolean).forEach((a) => {
      const b = document.createElement("button");
      b.className = "btn btn-sm " + (a.kind ? "btn-" + a.kind : "");
      b.innerHTML = (a.icon ? ERP.icon(a.icon, 15) : "") + ERP.esc(a.label);
      b.onclick = async () => { b.disabled = true; try { await a.run(close); } finally { b.disabled = false; } };
      actBox.appendChild(b);
    });
    if (!actions.filter(Boolean).length) actBox.remove();

    const tabBox = overlay.querySelector(".tabs");
    const bodyEl = overlay.querySelector(".drawer-body");
    const show = (i) => {
      ERP.$$(".tab", tabBox).forEach((t, j) => { t.classList.toggle("active", i === j); t.setAttribute("aria-selected", i === j); });
      bodyEl.innerHTML = "";
      const el = document.createElement("div");
      bodyEl.appendChild(el);
      Promise.resolve(tabs[i].render(el)).catch((e) => { el.innerHTML = `<div class="callout danger">${ERP.esc(ERP.errorMessage(e))}</div>`; });
    };
    tabs.forEach((t, i) => {
      const b = document.createElement("button");
      b.className = "tab"; b.textContent = t.label; b.setAttribute("role", "tab");
      b.onclick = () => show(i);
      tabBox.appendChild(b);
    });
    if (tabs.length <= 1) tabBox.style.display = "none";
    document.body.appendChild(overlay);
    if (tabs.length) show(0);
    return { el: overlay, close, show };
  };

  ERP.loadingHtml = (text = "Chargement…") => `<div class="loading"><span class="spinner"></span>${ERP.esc(text)}</div>`;

  ERP.emptyHtml = (text = "Aucun élément", icon = "inbox") =>
    `<div class="empty">${ERP.icon(icon, 36)}<div>${ERP.esc(text)}</div></div>`;

  // Liste clé / valeur pour les fiches
  ERP.props = (items) => `<div class="props">${items.filter(Boolean).map(([k, v]) =>
    `<div class="prop"><label>${ERP.esc(k)}</label><div>${v === null || v === undefined || v === "" ? "—" : v}</div></div>`).join("")}</div>`;

  // Barre de progression
  ERP.progress = (pct, tone) => {
    const p = Math.max(0, Math.min(100, Number(pct) || 0));
    const t = tone || (p >= 95 ? "success" : p >= 70 ? "" : p >= 40 ? "warning" : "danger");
    return `<div class="row" style="gap:8px;flex-wrap:nowrap"><div class="progress ${t}" style="flex:1"><div style="width:${p}%"></div></div><span class="small num">${ERP.fmt.pct(p, 0)}</span></div>`;
  };

  // Ferme les menus déroulants au clic extérieur
  document.addEventListener("click", (e) => {
    ERP.$$("[data-dropdown]").forEach((dd) => {
      if (!dd.parentElement.contains(e.target)) dd.remove();
    });
  });

  // Export CSV (séparateur ; pour Excel en français)
  ERP.downloadCsv = function (filename, columns, rows) {
    const cell = (v) => {
      if (v === null || v === undefined) return "";
      const s = typeof v === "number" ? String(v).replace(".", ",") : String(v);
      return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const lines = [columns.map((c) => cell(c.label)).join(";")]
      .concat(rows.map((r) => columns.map((c) => cell(c.csv ? c.csv(r) : r[c.key])).join(";")));
    const blob = new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
})();

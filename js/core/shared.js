// ===== Fonctions métier partagées entre modules =====
(function () {
  // Exécute une opération métier (fonction PostgreSQL) avec message de succès
  ERP.run = async function (fn, args, successMsg) {
    const r = await ERP.db.rpc(fn, args);
    if (successMsg) ERP.toast(typeof successMsg === "function" ? successMsg(r) : successMsg);
    return r;
  };

  // Indicateurs d'un module (calculés par la base)
  ERP.kpi = (module, from, to) => ERP.db.call("kpi_module", { p_module: module, p_from: from || null, p_to: to || null });

  // Liste enfant intégrée dans une fiche (lignes de commande, interventions…)
  ERP.subList = function (el, cfg) {
    return ERP.crud(el, { pageSize: 10, embedded: true, ...cfg });
  };

  // Changement de statut simple avec confirmation optionnelle
  ERP.setStatus = async function (table, row, status, { confirm, message } = {}) {
    if (confirm && !(await ERP.confirm(confirm))) return false;
    await ERP.db.update(table, row.id, { status });
    ERP.toast(message || `Statut : ${ERP.STATUS[status]?.label || status}`);
    return true;
  };

  // Colonnes fréquentes
  ERP.COL = {
    product: (key = "products") => ({ key: key + ".reference", label: "Article", render: (r) => r[key] ? `<div class="cell-main">${ERP.esc(r[key].reference)}</div><div class="cell-sub">${ERP.esc(r[key].designation)}</div>` : "—" }),
    name: (key, label) => ({ key: key + ".name", label, render: (r) => ERP.esc(r[key]?.name ?? "—") }),
    employee: (key, label) => ({ key: key + ".last_name", label, render: (r) => r[key] ? ERP.esc(`${r[key].first_name} ${r[key].last_name}`) : '<span class="muted">—</span>' }),
  };

  // Sélection de lignes à cocher dans une fenêtre (ex. demandes d'achat → commande)
  ERP.pickRows = function ({ title, intro, columns, rows, submitLabel, extraFields = [], onSubmit }) {
    return new Promise(async (resolve) => {
      const wrap = document.createElement("div");
      if (intro) wrap.innerHTML = `<div class="callout" style="margin-bottom:12px">${intro}</div>`;
      const form = extraFields.length ? await ERP.form.build(extraFields, {}) : null;
      if (form) { form.el.style.marginBottom = "14px"; wrap.appendChild(form.el); }
      const tbl = document.createElement("div");
      tbl.className = "table-wrap";
      tbl.innerHTML = rows.length ? `<table class="data compact"><thead><tr><th><input type="checkbox" data-all checked aria-label="Tout sélectionner"></th>${columns.map((c) => `<th class="${["money", "num", "qty"].includes(c.type) ? "num" : ""}">${ERP.esc(c.label)}</th>`).join("")}</tr></thead>
        <tbody>${rows.map((r, i) => `<tr><td><input type="checkbox" data-i="${i}" checked aria-label="Sélectionner"></td>${columns.map((c) => `<td class="${["money", "num", "qty"].includes(c.type) ? "num" : ""}">${ERP.cell(c, r)}</td>`).join("")}</tr>`).join("")}</tbody></table>`
        : ERP.emptyHtml("Aucune ligne disponible");
      wrap.appendChild(tbl);
      const all = tbl.querySelector("[data-all]");
      if (all) all.onchange = () => ERP.$$("[data-i]", tbl).forEach((c) => (c.checked = all.checked));
      ERP.modal({
        title, size: "lg", body: wrap, onClose: () => resolve(null),
        actions: [{ label: "Annuler" }, {
          label: submitLabel || "Valider", kind: "primary", onClick: async (close) => {
            const picked = ERP.$$("[data-i]", tbl).filter((c) => c.checked).map((c) => rows[Number(c.dataset.i)]);
            if (!picked.length) return ERP.toast("Sélectionnez au moins une ligne", "warning");
            const extra = form ? form.read() : {};
            if (form && !extra) return;
            try { const r = await onSubmit(picked, extra); resolve(r); close(); } catch (e) { ERP.handleError(e); }
          },
        }],
      });
    });
  };

  // Carte avec titre + contenu (utilisé par les tableaux de bord)
  ERP.card = (title, bodyHtml = "", hint = "", id = "") =>
    `<div class="card"${id ? ` id="${id}"` : ""}><div class="card-head"><h3>${ERP.esc(title)}</h3>${hint ? `<span class="hint">${hint}</span>` : ""}</div><div class="card-body">${bodyHtml}</div></div>`;

  // Tableau simple (lecture seule) à partir de colonnes et lignes
  ERP.simpleTable = (columns, rows, opts = {}) => ERP.renderTable({ columns, rows, compact: true, ...opts });
})();

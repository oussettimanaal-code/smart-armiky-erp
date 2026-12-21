// ===== Page CRUD générique =====
// Une configuration suffit pour obtenir : liste paginée, recherche, filtres,
// tri, export CSV, création / modification / suppression en fenêtre modale,
// actions métier par ligne et fiche détaillée.
//
// ERP.crud(container, {
//   title, table, view, select, module, columns, fields,
//   searchCols, filters:[{key,label,options|lookup,op,default}], fixedFilters,
//   defaultSort:{key,asc}, pageSize,
//   create, edit, remove (bool ou fonction(row)), createLabel,
//   rowActions:[{label,icon,when(row),run(row,ctx),danger,primary,module,allow()}],
//   toolbar:[{label,icon,kind,run(ctx),when()}],
//   detail(row, ctx), transform(values,row,mode), onSaved(row,mode,ctx),
//   kpis(ctx) → html, defaults(), emptyText, embedded
// })
(function () {
  ERP.crud = function (container, cfg) {
    const canWrite = cfg.module ? ERP.can(cfg.module, "write") : true;
    const pageSize = cfg.pageSize || 20;
    const state = {
      page: 0, search: "", sort: cfg.defaultSort || { key: "created_at", asc: false },
      filters: Object.fromEntries((cfg.filters || []).map((f) => [f.key, f.default ?? ""])),
      rows: [], count: 0,
    };

    const allowed = (opt, row) => canWrite && (typeof opt === "function" ? opt(row) : opt !== false);

    container.innerHTML = `
      ${cfg.kpis ? '<div class="kpi-zone"></div>' : ""}
      <div class="card">
        ${cfg.embedded && cfg.title ? `<div class="card-head"><h3>${ERP.esc(cfg.title)}</h3></div>` : ""}
        <div class="toolbar">
          ${cfg.searchCols && cfg.searchCols.length ? `<div class="search">${ERP.icon("search", 16)}<input class="input" type="search" placeholder="Rechercher…" aria-label="Rechercher"></div>` : ""}
          <div class="filters row"></div>
          <div class="spacer"></div>
          <div class="tb-actions row"></div>
        </div>
        <div class="list">${ERP.loadingHtml()}</div>
        <div class="pager"></div>
      </div>`;

    const listEl = container.querySelector(".list");
    const pagerEl = container.querySelector(".pager");

    const ctx = {
      container, cfg, state, reload: () => load(),
      openCreate: (vals) => openForm(null, vals),
      openEdit: (row) => openForm(row),
    };

    // ---- Filtres ----
    (async () => {
      const box = container.querySelector(".filters");
      for (const f of cfg.filters || []) {
        let opts = [];
        if (f.options) opts = typeof f.options === "string" ? ERP.ENUMS[f.options] : f.options;
        else if (f.lookup) {
          const lk = typeof f.lookup === "string" ? ERP.LOOKUPS[f.lookup] : f.lookup;
          opts = await ERP.db.options(lk.table, { select: lk.select, label: lk.label, order: lk.order, filters: lk.filters || [] }).catch(() => []);
        }
        const sel = document.createElement("select");
        sel.className = "input";
        sel.setAttribute("aria-label", f.label);
        sel.innerHTML = `<option value="">${ERP.esc(f.label)} : tous</option>` +
          opts.map((o) => `<option value="${ERP.esc(o.value)}" ${String(state.filters[f.key]) === String(o.value) ? "selected" : ""}>${ERP.esc(o.label)}</option>`).join("");
        sel.onchange = () => { state.filters[f.key] = sel.value; state.page = 0; load(); };
        box.appendChild(sel);
      }
    })();

    // ---- Recherche (avec temporisation) ----
    const searchInput = container.querySelector(".toolbar input[type=search]");
    if (searchInput) {
      let t;
      searchInput.addEventListener("input", () => {
        clearTimeout(t);
        t = setTimeout(() => { state.search = searchInput.value; state.page = 0; load(); }, 300);
      });
    }

    // ---- Boutons de la barre d'outils ----
    const tb = container.querySelector(".tb-actions");
    const addBtn = (label, icon, kind, fn) => {
      const b = document.createElement("button");
      b.className = "btn " + (kind ? "btn-" + kind : "");
      b.innerHTML = ERP.icon(icon, 16) + `<span>${ERP.esc(label)}</span>`;
      b.onclick = async () => { b.disabled = true; try { await fn(); } catch (e) { ERP.handleError(e); } finally { b.disabled = false; } };
      tb.appendChild(b);
      return b;
    };
    addBtn("Exporter", "download", "ghost", exportCsv).title = "Exporter en CSV (Excel)";
    (cfg.toolbar || []).forEach((a) => {
      if (a.when && !a.when()) return;
      if (a.allow ? !a.allow() : a.needsWrite !== false && !(a.module ? ERP.can(a.module, "write") : canWrite)) return;
      addBtn(a.label, a.icon || "play", a.kind, () => a.run(ctx));
    });
    if (cfg.fields && allowed(cfg.create)) {
      addBtn(cfg.createLabel || "Nouveau", "plus", "primary", () => openForm(null, cfg.defaults ? cfg.defaults() : {}));
    }

    // ---- Chargement ----
    function buildFilters() {
      const list = [...(cfg.fixedFilters || [])];
      (cfg.filters || []).forEach((f) => {
        const v = state.filters[f.key];
        if (v === "" || v === undefined) return;
        if (f.apply) list.push(...[].concat(f.apply(v)));
        else list.push({ col: f.col || f.key, op: f.op || "eq", val: v });
      });
      return list;
    }

    async function load() {
      try {
        const { rows, count } = await ERP.db.list(cfg.view || cfg.table, {
          select: cfg.select || "*",
          filters: buildFilters(),
          search: state.search, searchCols: cfg.searchCols || [],
          order: state.sort.key, asc: state.sort.asc,
          from: state.page * pageSize, to: state.page * pageSize + pageSize - 1, count: true,
        });
        state.rows = rows; state.count = count || 0;
        draw();
        if (cfg.kpis) {
          const z = container.querySelector(".kpi-zone");
          Promise.resolve(cfg.kpis(ctx)).then((html) => { z.innerHTML = html || ""; }).catch((e) => console.error(e));
        }
      } catch (e) {
        listEl.innerHTML = `<div class="card-body"><div class="callout danger">${ERP.esc(ERP.errorMessage(e))}</div></div>`;
        pagerEl.innerHTML = "";
        console.error(e);
      }
    }

    function rowActions(row) {
      const acts = [];
      (cfg.rowActions || []).forEach((a) => {
        if (a.when && !a.when(row)) return;
        if (a.allow ? !a.allow() : a.needsWrite !== false && !(a.module ? ERP.can(a.module, "write") : canWrite)) return;
        acts.push({ ...a, run: async (r) => { try { await a.run(r, ctx); } catch (e) { ERP.handleError(e); } } });
      });
      if (cfg.detail) acts.push({ label: "Voir la fiche", icon: "eye", run: (r) => cfg.detail(r, ctx) });
      if (cfg.fields && allowed(cfg.edit, row)) acts.push({ label: "Modifier", icon: "edit", run: (r) => openForm(r) });
      if (allowed(cfg.remove ?? false, row)) acts.push({ label: "Supprimer", icon: "trash", danger: true, separator: true, run: (r) => removeRow(r) });
      return acts;
    }

    function draw() {
      listEl.innerHTML = "";
      listEl.appendChild(ERP.renderTable({
        columns: cfg.columns, rows: state.rows,
        actions: rowActions,
        onRowClick: cfg.detail ? (r) => cfg.detail(r, ctx) : (cfg.fields && canWrite && cfg.edit !== false ? (r) => allowed(cfg.edit, r) && openForm(r) : null),
        sort: state.sort,
        onSort: (s) => { state.sort = s; load(); },
        empty: state.search ? "Aucun résultat pour cette recherche" : cfg.emptyText || "Aucun élément",
      }));
      const pages = Math.max(1, Math.ceil(state.count / pageSize));
      const from = state.count ? state.page * pageSize + 1 : 0;
      pagerEl.innerHTML = `<span>${from}–${Math.min(state.count, (state.page + 1) * pageSize)} sur ${ERP.fmt.num(state.count)}</span>
        <div class="pages">
          <button class="btn btn-sm" data-p="prev" ${state.page === 0 ? "disabled" : ""} aria-label="Page précédente">${ERP.icon("chevronLeft", 14)}</button>
          <span>Page ${state.page + 1} / ${pages}</span>
          <button class="btn btn-sm" data-p="next" ${state.page >= pages - 1 ? "disabled" : ""} aria-label="Page suivante">${ERP.icon("chevron", 14)}</button>
        </div>`;
      pagerEl.querySelector('[data-p="prev"]').onclick = () => { state.page--; load(); };
      pagerEl.querySelector('[data-p="next"]').onclick = () => { state.page++; load(); };
    }

    // ---- Formulaire création / modification ----
    async function openForm(row, presets = {}) {
      const mode = row ? "edit" : "create";
      await ERP.form.open({
        title: (mode === "edit" ? "Modifier — " : "Nouveau — ") + (cfg.itemLabel || cfg.title),
        fields: typeof cfg.fields === "function" ? cfg.fields(mode, row) : cfg.fields,
        values: row || presets, mode, size: cfg.formSize,
        intro: cfg.formIntro,
        onSubmit: async (vals) => {
          let payload = { ...vals };
          (cfg.fixedFilters || []).forEach((f) => { if (f.op === "eq" || !f.op) payload[f.col] = f.val; });
          if (cfg.transform) payload = await cfg.transform(payload, row, mode);
          const saved = mode === "edit"
            ? await ERP.db.update(cfg.table, row.id, payload)
            : await ERP.db.insert(cfg.table, payload);
          ERP.toast(mode === "edit" ? "Modifications enregistrées" : "Enregistrement créé");
          await load();
          if (cfg.onSaved) await cfg.onSaved(saved, mode, ctx);
        },
      });
    }

    async function removeRow(row) {
      const label = cfg.rowLabel ? cfg.rowLabel(row) : row.number || row.reference || row.code || row.name || "#" + row.id;
      if (!(await ERP.confirm(`Supprimer définitivement <strong>${ERP.esc(label)}</strong> ? Cette action est irréversible.`, { danger: true, ok: "Supprimer" }))) return;
      try {
        await ERP.db.remove(cfg.table, row.id);
        ERP.toast("Élément supprimé");
        await load();
        if (cfg.onSaved) await cfg.onSaved(row, "delete", ctx);
      } catch (e) { ERP.handleError(e, "Suppression"); }
    }

    // ---- Export CSV (toutes les lignes filtrées, pas seulement la page) ----
    async function exportCsv() {
      const rows = await ERP.db.all(cfg.view || cfg.table, {
        select: cfg.select || "*", filters: buildFilters(), search: state.search,
        searchCols: cfg.searchCols || [], order: state.sort.key, asc: state.sort.asc, from: 0, to: 9999,
      });
      const cols = cfg.columns.filter((c) => !c.noExport).map((c) => ({
        label: c.label,
        csv: c.csv || ((r) => {
          const v = ERP.get(r, c.key);
          if (c.type === "status") return (ERP.STATUS[v] || {}).label || v;
          if (c.type === "enum") return ERP.enumLabel(c.enum, v);
          if (c.type === "bool") return v ? "Oui" : "Non";
          return v;
        }),
      }));
      ERP.downloadCsv(`${(cfg.table || "export")}_${ERP.today()}.csv`, cols, rows);
    }

    load().then(async () => {
      // Ouverture directe d'une fiche (lien depuis la recherche ou une notification)
      if (!cfg.openId) return;
      try {
        const row = await ERP.db.get(cfg.view || cfg.table, cfg.openId, cfg.select || "*");
        if (cfg.detail) cfg.detail(row, ctx); else if (cfg.fields && allowed(cfg.edit, row)) openForm(row);
      } catch (e) { ERP.handleError(e, "Ouverture de la fiche"); }
    });
    return ctx;
  };

  // Rafraîchissement : rendu d'une rangée de KPI
  ERP.kpiCards = function (items) {
    return `<div class="kpi-row">${items.filter(Boolean).map((k) => {
      if (k.locked) return `<div class="kpi tone-neutral locked"><div class="kpi-label">${ERP.icon("lock", 13)}${ERP.esc(k.label)}</div><div class="kpi-value">Accès restreint</div></div>`;
      return `<div class="kpi tone-${k.tone || "info"}">
        <div class="kpi-label">${ERP.esc(k.label)}</div>
        <div class="kpi-value">${k.value}</div>
        ${k.hint ? `<div class="kpi-hint">${k.hint}</div>` : ""}
        ${k.href ? `<a class="kpi-link" href="${k.href}" aria-label="${ERP.esc(k.label)}"></a>` : ""}
      </div>`;
    }).join("")}</div>`;
  };
})();

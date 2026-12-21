// ===== Module 8 : Gestion de la qualité =====
(function () {
  const F = ERP.fmt;
  const QI_SELECT = "*, products(reference, designation, unit), suppliers(name), purchase_orders(number), production_orders(number), warehouses(code)";
  const NC_SELECT = "*, products(reference, designation), suppliers(name), customers(name), employees:owner_id(first_name, last_name), quality_inspections:inspection_id(number)";

  async function dashboard(ctx) {
    const [k, d] = await Promise.all([ERP.kpi("qualite"), ERP.db.call("dashboard_data")]);
    const g = k.nc_par_gravite || {};
    ctx.body.innerHTML = ERP.kpiCards([
      { label: "Taux de non-conformité", value: F.pct(k.taux_non_conformite, 2), hint: "Pièces refusées / contrôlées", tone: k.taux_non_conformite > 2 ? "danger" : k.taux_non_conformite > 1 ? "warning" : "success" },
      { label: "Taux de rebut", value: F.pct(k.taux_rebut, 2), hint: "Rebut déclaré en production", tone: k.taux_rebut > 3 ? "danger" : "info" },
      { label: "NC ouvertes", value: F.num(k.nc_ouvertes), tone: k.nc_ouvertes ? "warning" : "success", href: "#/qualite/nc" },
      { label: "Taux de résolution", value: F.pct(k.taux_resolution), hint: "NC de l'année clôturées" },
      { label: "Coût de non-qualité", value: F.compactMoney(k.cout_non_qualite), hint: "Rebuts et NC de l'année", tone: "danger" },
      { label: "Contrôles à réaliser", value: F.num(k.controles_a_faire), href: "#/qualite/inspections", tone: k.controles_a_faire ? "warning" : "success" },
      { label: "CAPA en retard", value: F.num(k.capa_en_retard), href: "#/qualite/capa", tone: k.capa_en_retard ? "danger" : "success" },
    ]) + `<div class="grid grid-2">
      <div class="card"><div class="card-head"><h3>Non-conformités par mois</h3></div><div class="card-body" id="q-nc"></div></div>
      <div class="card"><div class="card-head"><h3>Non-conformités de l'année par gravité</h3></div><div class="card-body" id="q-sev"></div></div></div>`;
    const s = d.series.qualite || [];
    ERP.chart.bar(ctx.body.querySelector("#q-nc"), { labels: s.map((x) => F.month(x.mois)), series: [{ name: "Non-conformités", values: s.map((x) => x.nc) }], format: (v) => F.num(v), axisFormat: (v) => F.num(v) });
    ERP.chart.hbar(ctx.body.querySelector("#q-sev"), { labels: ["Critique", "Majeure", "Mineure"], values: [g.critique || 0, g.majeure || 0, g.mineure || 0], format: (v) => F.num(v) });
  }

  // ---------------------------------------------------------------
  // Contrôles qualité (réception, production, final)
  // ---------------------------------------------------------------
  function recordResult(row, onDone) {
    const effect = row.type === "reception" ? "Les pièces acceptées restent en stock ; les refusées sortent en rebut et une NC est ouverte avec le fournisseur."
      : row.type === "final" ? "Les pièces acceptées passent de la quarantaine au stock (produits finis ou matières pour un semi-fini) ; les refusées sont rebutées et une NC est ouverte."
      : "Contrôle en cours de fabrication : seules les pièces refusées créent une non-conformité.";
    ERP.form.open({
      title: "Résultat du contrôle " + row.number, submitLabel: "Enregistrer le résultat",
      intro: `<strong>${ERP.esc(row.products?.reference)}</strong> — ${F.qty(row.quantity_inspected)} ${ERP.esc(row.products?.unit || "")} à contrôler${row.lot_number ? ", lot " + ERP.esc(row.lot_number) : ""}.<br>${effect}`,
      fields: [
        { key: "accepted", label: "Quantité acceptée", type: "number", min: 0, required: true, default: row.quantity_inspected,
          onChange: (v, f) => f.set("rejected", Math.max(0, row.quantity_inspected - (v || 0))) },
        { key: "rejected", label: "Quantité refusée", type: "number", min: 0, required: true, default: 0,
          validate: (v, a) => (Math.abs((a.accepted || 0) + (v || 0) - row.quantity_inspected) > 0.0001 ? `Acceptées + refusées = ${F.qty(row.quantity_inspected)}` : "") },
        { key: "severity", label: "Gravité (si refus)", type: "select", options: "severity", default: "majeure", showIf: (v) => v.rejected > 0 },
        { key: "nc_title", label: "Défaut constaté", full: true, showIf: (v) => v.rejected > 0, validate: (v, a) => (a.rejected > 0 && !v ? "Décrivez le défaut" : "") },
        { key: "notes", label: "Mesures et observations", type: "textarea" },
      ],
      onSubmit: async (v) => {
        const r = await ERP.run("record_inspection", { p_insp_id: row.id, p_accepted: v.accepted, p_rejected: v.rejected, p_notes: v.notes, p_severity: v.severity || "majeure", p_nc_title: v.nc_title });
        ERP.toast(r.non_conformity_id ? "Une non-conformité a été ouverte pour les pièces refusées" : "Lot libéré", r.non_conformity_id ? "warning" : "success", "Contrôle " + ERP.STATUS[r.status].label.toLowerCase());
        onDone && onDone();
      },
    });
  }

  const inspectionsPage = (ctx) => ERP.crud(ctx.body, {
    title: "Contrôles qualité", itemLabel: "contrôle", table: "quality_inspections", select: QI_SELECT, module: "qualite", openId: ctx.params.open,
    searchCols: ["number", "lot_number"], defaultSort: { key: "created_at", asc: false },
    filters: [{ key: "status", label: "Statut", options: "inspStatus" }, { key: "type", label: "Type", options: "inspType" }],
    columns: [
      { key: "number", label: "Contrôle", type: "main", sub: (r) => ERP.enumLabel("inspType", r.type) },
      ERP.COL.product(),
      { key: "origin", label: "Origine", render: (r) => ERP.esc(r.purchase_orders?.number || r.production_orders?.number || "—") + (r.suppliers ? `<div class="cell-sub">${ERP.esc(r.suppliers.name)}</div>` : "") },
      { key: "lot_number", label: "Lot" },
      { key: "quantity_inspected", label: "Qté", type: "qty" },
      { key: "quantity_rejected", label: "Refusé", render: (r) => r.quantity_rejected > 0 ? `<span class="badge danger plain">${F.qty(r.quantity_rejected)}</span>` : (["a_faire", "en_cours"].includes(r.status) ? "—" : "0"), align: "right" },
      { key: "inspection_date", label: "Contrôlé le", type: "datetime" },
      { key: "status", label: "Statut", type: "status" },
    ],
    fields: [
      { key: "type", label: "Type", type: "select", options: [{ value: "production", label: "En cours de production" }], default: "production", required: true },
      { key: "production_order_id", label: "Ordre de fabrication", type: "fk", lookup: { table: "production_orders", select: "id,number,status", order: "number", label: (r) => r.number, filters: [{ col: "status", op: "in", val: ["lance", "en_cours"] }] } },
      { key: "product_id", label: "Article", type: "fk", lookup: "products", required: true, full: true },
      { key: "quantity_inspected", label: "Quantité contrôlée", type: "number", min: 0.001, required: true },
      { key: "lot_number", label: "Lot" },
      { key: "criteria", label: "Critères de contrôle", type: "textarea" },
    ],
    formIntro: "Les contrôles de réception et finaux sont créés automatiquement par les réceptions fournisseurs et les déclarations de production. Créez ici un contrôle en cours de fabrication.",
    create: true, createLabel: "Contrôle en production",
    rowActions: [{ label: "Saisir le résultat", icon: "check", primary: true, when: (r) => ["a_faire", "en_cours"].includes(r.status), run: (r, c) => recordResult(r, c.reload) }],
    detail: (row) => ERP.drawer({
      title: "Contrôle " + row.number, subtitle: `${ERP.esc(ERP.enumLabel("inspType", row.type))} · ${ERP.esc(row.products?.reference)} — ${ERP.esc(row.products?.designation)}`, badge: ERP.badge(row.status),
      tabs: [{ label: "Détail", render: (el) => { el.innerHTML = `<div class="card card-body">${ERP.props([
        ["Origine", ERP.esc(row.purchase_orders?.number || row.production_orders?.number)], ["Fournisseur", ERP.esc(row.suppliers?.name)], ["Lot", row.lot_number ? `<a href="#/stocks/tracabilite?lot=${encodeURIComponent(row.lot_number)}">${ERP.esc(row.lot_number)}</a>` : ""],
        ["Emplacement", ERP.esc(row.warehouses?.code)], ["Quantité contrôlée", F.qty(row.quantity_inspected)], ["Acceptée", F.qty(row.quantity_accepted)], ["Refusée", F.qty(row.quantity_rejected)],
        ["Date du contrôle", F.datetime(row.inspection_date)], ["Critères", ERP.esc(row.criteria)], ["Observations", ERP.esc(row.notes)]])}</div>`; } },
        { label: "Non-conformités", render: (el) => ERP.subList(el, { ...ncCfg(), fixedFilters: [{ col: "inspection_id", val: row.id }], filters: [], toolbar: [] }) }],
    }),
  });

  // ---------------------------------------------------------------
  // Non-conformités et CAPA
  // ---------------------------------------------------------------
  const capaCfg = (ncId) => ({
    title: "Actions correctives et préventives", itemLabel: "action", table: "corrective_actions",
    select: "*, employees:owner_id(first_name, last_name), non_conformities(number, title)", module: "qualite",
    fixedFilters: ncId ? [{ col: "non_conformity_id", val: ncId }] : [],
    searchCols: ncId ? [] : ["number", "description"], defaultSort: { key: "due_date", asc: true },
    filters: ncId ? [] : [{ key: "status", label: "Statut", options: "capaStatus" }, { key: "type", label: "Type", options: "capaType" }],
    columns: [
      { key: "number", label: "N°", type: "main", sub: (r) => ERP.enumLabel("capaType", r.type) },
      !ncId && { key: "non_conformities.number", label: "NC", render: (r) => ERP.esc(r.non_conformities?.number || "—") },
      { key: "description", label: "Action" },
      ERP.COL.employee("employees", "Responsable"),
      { key: "due_date", label: "Échéance", render: (r) => r.due_date && r.due_date < ERP.today() && ["a_faire", "en_cours"].includes(r.status) ? `<span class="badge danger plain">${F.date(r.due_date)}</span>` : F.date(r.due_date) },
      { key: "effectiveness", label: "Efficacité", type: "enum", enum: "effectiveness" },
      { key: "status", label: "Statut", type: "status" },
    ].filter(Boolean),
    fields: [
      !ncId && { key: "non_conformity_id", label: "Non-conformité", type: "fk", full: true, lookup: { table: "non_conformities", select: "id,number,title", order: "number", label: (r) => `${r.number} — ${r.title}` } },
      { key: "type", label: "Type", type: "select", options: "capaType", required: true, default: "corrective" },
      { key: "owner_id", label: "Responsable", type: "fk", lookup: "employees" },
      { key: "description", label: "Description de l'action", type: "textarea", required: true },
      { key: "due_date", label: "Échéance", type: "date", default: () => ERP.addDays(ERP.today(), 14) },
      { key: "status", label: "Statut", type: "select", options: "capaStatus", default: "a_faire", required: true },
      { key: "completed_at", label: "Réalisée le", type: "date", showIf: (v) => ["realisee", "verifiee"].includes(v.status) },
      { key: "effectiveness", label: "Efficacité (vérification)", type: "select", options: "effectiveness", showIf: (v) => v.status === "verifiee" },
    ].filter(Boolean),
    create: true, edit: true, remove: true,
  });

  const ncCfg = () => ({
    title: "Non-conformités", itemLabel: "non-conformité", table: "non_conformities", select: NC_SELECT, module: "qualite",
    searchCols: ["number", "title", "description", "root_cause"], defaultSort: { key: "detected_at", asc: false },
    filters: [{ key: "status", label: "Statut", options: "ncStatus" }, { key: "severity", label: "Gravité", options: "severity" }, { key: "source", label: "Origine", options: "ncSource" }],
    columns: [
      { key: "number", label: "N°", type: "main", sub: (r) => ERP.enumLabel("ncSource", r.source) },
      { key: "title", label: "Non-conformité", render: (r) => `<div class="cell-main">${ERP.esc(r.title)}</div><div class="cell-sub">${ERP.esc(r.products?.reference || "")} ${ERP.esc(r.suppliers?.name || r.customers?.name || "")}</div>` },
      { key: "severity", label: "Gravité", type: "status" },
      { key: "quantity", label: "Qté", type: "qty" },
      { key: "cost", label: "Coût", type: "money" },
      { key: "detected_at", label: "Détectée le", type: "date" },
      { key: "status", label: "Statut", type: "status" },
    ],
    fields: [
      { key: "title", label: "Intitulé", required: true, full: true },
      { key: "source", label: "Origine", type: "select", options: "ncSource", required: true, default: "interne" },
      { key: "severity", label: "Gravité", type: "select", options: "severity", required: true, default: "majeure" },
      { key: "product_id", label: "Article", type: "fk", lookup: "products" },
      { key: "quantity", label: "Quantité concernée", type: "number", min: 0, default: 0 },
      { key: "customer_id", label: "Client (réclamation)", type: "fk", lookup: "customers", showIf: (v) => v.source === "client" },
      { key: "supplier_id", label: "Fournisseur", type: "fk", lookup: "suppliers", showIf: (v) => v.source === "reception" },
      { key: "detected_at", label: "Date de détection", type: "date", default: ERP.today, required: true },
      { key: "owner_id", label: "Pilote", type: "fk", lookup: "employees" },
      { key: "description", label: "Description", type: "textarea" },
      { key: "section", type: "section", label: "Analyse et traitement" },
      { key: "root_cause", label: "Cause racine (5 pourquoi, Ishikawa…)", type: "textarea" },
      { key: "disposition", label: "Décision", type: "select", options: "disposition" },
      { key: "cost", label: "Coût de non-qualité (MAD)", type: "number", min: 0, default: 0 },
      { key: "status", label: "Statut", type: "select", options: "ncStatus", default: "ouverte", required: true },
    ],
    create: true, edit: true, remove: (r) => r.status === "ouverte" && !r.inspection_id,
    detail: ncDetail,
  });

  function ncDetail(row) {
    ERP.drawer({
      title: row.number + " — " + row.title, badge: ERP.badge(row.status),
      subtitle: `${ERP.esc(ERP.enumLabel("ncSource", row.source))} · gravité ${ERP.esc(ERP.enumLabel("severity", row.severity))} · détectée le ${F.date(row.detected_at)}`,
      tabs: [
        { label: "Fiche", render: (el) => { el.innerHTML = `<div class="card card-body">${ERP.props([
          ["Article", ERP.esc(row.products ? row.products.reference + " — " + row.products.designation : "")], ["Fournisseur", ERP.esc(row.suppliers?.name)], ["Client", ERP.esc(row.customers?.name)],
          ["Contrôle d'origine", ERP.esc(row.quality_inspections?.number)], ["Quantité", F.qty(row.quantity)], ["Coût", F.money(row.cost)],
          ["Pilote", row.employees ? ERP.esc(row.employees.first_name + " " + row.employees.last_name) : ""], ["Décision", ERP.esc(ERP.enumLabel("disposition", row.disposition))],
          ["Clôturée le", F.date(row.closed_at)], ["Description", ERP.esc(row.description)], ["Cause racine", ERP.esc(row.root_cause)]])}</div>`; } },
        { label: "Actions CAPA", render: (el) => ERP.subList(el, capaCfg(row.id)) },
      ],
    });
  }

  ERP.registerModule({
    id: "qualite", label: "Qualité", icon: "qualite", perm: "qualite", section: "operations",
    pages: [
      { id: "tableau", label: "Vue d'ensemble", title: "Qualité — vue d'ensemble", render: dashboard },
      { id: "inspections", label: "Contrôles", title: "Contrôles qualité", subtitle: "Réception, en production et final — traçabilité par lot", render: inspectionsPage },
      { id: "nc", label: "Non-conformités", render: (ctx) => ERP.crud(ctx.body, { ...ncCfg(), openId: ctx.params.open }) },
      { id: "capa", label: "Actions CAPA", title: "Actions correctives et préventives (CAPA)", render: (ctx) => ERP.crud(ctx.body, capaCfg()) },
      { id: "documents", label: "Documents qualité", render: (ctx) => ERP.crud(ctx.body, {
        title: "Documents qualité", itemLabel: "document", table: "quality_documents", select: "*, employees:owner_id(first_name, last_name)", module: "qualite",
        searchCols: ["code", "title"], defaultSort: { key: "code", asc: true },
        filters: [{ key: "type", label: "Type", options: "docType" }, { key: "status", label: "Statut", options: "docStatus" }],
        columns: [{ key: "code", label: "Code", type: "main", sub: (r) => "Version " + r.version }, { key: "title", label: "Titre" },
          { key: "type", label: "Type", type: "enum", enum: "docType" }, ERP.COL.employee("employees", "Propriétaire"),
          { key: "review_date", label: "Prochaine revue", render: (r) => r.review_date && r.review_date < ERP.today() ? `<span class="badge danger plain">${F.date(r.review_date)}</span>` : F.date(r.review_date) },
          { key: "file_url", label: "Fichier", render: (r) => r.file_url ? `<a href="${ERP.esc(r.file_url)}" target="_blank" rel="noopener">Ouvrir</a>` : "—" },
          { key: "status", label: "Statut", type: "status" }],
        fields: [{ key: "code", label: "Code", required: true }, { key: "version", label: "Version", required: true, default: "A" },
          { key: "title", label: "Titre", required: true, full: true }, { key: "type", label: "Type", type: "select", options: "docType", required: true },
          { key: "status", label: "Statut", type: "select", options: "docStatus", default: "brouillon", required: true },
          { key: "owner_id", label: "Propriétaire", type: "fk", lookup: "employees" }, { key: "approved_at", label: "Approuvé le", type: "date" },
          { key: "review_date", label: "Prochaine revue", type: "date" },
          { key: "file_url", label: "Lien vers le fichier", type: "text", full: true, validate: (v) => (v && !/^https?:\/\//.test(v) ? "Lien http(s) attendu" : "") }],
        create: true, edit: true, remove: true,
      }) },
    ],
  });
})();

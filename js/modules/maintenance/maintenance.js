// ===== Module 7 : Maintenance et GMAO =====
(function () {
  const F = ERP.fmt;
  const MO_SELECT = "*, machines(id, code, name, status), employees:assigned_to(first_name, last_name), maintenance_plans:plan_id(name)";

  async function dashboard(ctx) {
    const [k, d, machines] = await Promise.all([ERP.kpi("maintenance"), ERP.db.call("dashboard_data"), ERP.db.all("v_machine_kpi", { order: "code", asc: true })]);
    ctx.body.innerHTML = ERP.kpiCards([
      { label: "MTBF", value: F.num(k.mtbf_heures, 0) + "<small>h</small>", hint: "Temps moyen entre pannes (parc)" },
      { label: "MTTR", value: F.num(k.mttr_heures, 2) + "<small>h</small>", hint: "Temps moyen de réparation", tone: k.mttr_heures > 4 ? "warning" : "success" },
      { label: "Disponibilité", value: F.pct(k.disponibilite, 2), tone: k.disponibilite >= 98 ? "success" : "warning" },
      { label: "Nombre de pannes", value: F.num(k.nombre_pannes), hint: "Depuis janvier" },
      { label: "Coût de maintenance", value: F.compactMoney(k.cout_maintenance), hint: "Pièces + main-d'œuvre + externe" },
      { label: "Taux de préventif", value: F.pct(k.taux_preventif), hint: "Part des OT terminés", tone: k.taux_preventif >= 60 ? "success" : "warning" },
      { label: "Machines arrêtées", value: F.num(k.machines_arretees), tone: k.machines_arretees ? "danger" : "success", href: "#/maintenance/machines" },
      { label: "Préventifs en retard", value: F.num(k.preventifs_en_retard), tone: k.preventifs_en_retard ? "warning" : "success", href: "#/maintenance/plans" },
    ]) + `<div class="grid grid-2">
      <div class="card"><div class="card-head"><h3>Pannes et préventifs par mois</h3></div><div class="card-body" id="m-chart"></div></div>
      <div class="card"><div class="card-head"><h3>Fiabilité par machine</h3><span class="hint">12 derniers mois</span></div><div class="card-body flush" id="m-mach"></div></div></div>`;
    const s = d.series.maintenance || [];
    ERP.chart.bar(ctx.body.querySelector("#m-chart"), { labels: s.map((x) => F.month(x.mois)), series: [
      { name: "Pannes", values: s.map((x) => x.pannes) }, { name: "Préventifs réalisés", values: s.map((x) => x.preventif) }], format: (v) => F.num(v), axisFormat: (v) => F.num(v) });
    ctx.body.querySelector("#m-mach").appendChild(ERP.simpleTable([
      { key: "code", label: "Machine", type: "main", sub: (r) => r.name }, { key: "criticality", label: "Crit." },
      { key: "pannes_12m", label: "Pannes", type: "num" }, { key: "mtbf_h", label: "MTBF (h)", type: "num" }, { key: "mttr_h", label: "MTTR (h)", type: "num", digits: 2 },
      { key: "cout_12m", label: "Coût", type: "money", digits: 0 }, { key: "status", label: "État", type: "status" }], machines));
  }

  // ---------------------------------------------------------------
  // Ordres de travail
  // ---------------------------------------------------------------
  const moFields = (mode) => [
    { key: "machine_id", label: "Machine", type: "fk", lookup: "machines", required: true, full: true, readonly: mode === "edit" },
    { key: "type", label: "Type", type: "select", options: "moType", required: true, default: "corrective" },
    { key: "priority", label: "Priorité", type: "select", options: "moPriority", required: true, default: "normale" },
    { key: "title", label: "Intitulé", required: true, full: true },
    { key: "failure_description", label: "Description de la panne / du travail", type: "textarea" },
    { key: "machine_stopped", label: "La machine est arrêtée", type: "checkbox", showIf: (v) => v.type === "corrective" },
    { key: "planned_date", label: "Date planifiée", type: "date" },
    { key: "assigned_to", label: "Technicien", type: "fk", lookup: "employees" },
    { key: "external_cost", label: "Coût externe (sous-traitance, MAD)", type: "number", min: 0, default: 0 },
    { key: "status", label: "Statut", type: "select", options: [{ value: "ouvert", label: "Ouvert" }, { value: "planifie", label: "Planifié" }], default: "ouvert", hideOnEdit: true },
  ];

  function finish(row, onDone) {
    ERP.form.open({
      title: "Clôturer l'ordre " + row.number, submitLabel: "Clôturer",
      intro: row.machine_stopped ? "La durée d'arrêt est calculée depuis la déclaration. La machine repasse « en service » s'il n'y a plus d'ordre bloquant." : "",
      fields: [{ key: "cause", label: row.type === "corrective" ? "Cause de la panne" : "Compte rendu", type: "textarea", required: row.type === "corrective" }],
      onSubmit: async (v) => { await ERP.run("maintenance_finish", { p_order_id: row.id, p_cause: v.cause }, "Ordre de travail clôturé"); onDone && onDone(); },
    });
  }

  function moDetail(row, ctx) {
    const can = ERP.can("maintenance", "write");
    const reload = (close) => () => { close(); ctx && ctx.reload(); };
    const open = ["ouvert", "planifie", "en_cours"].includes(row.status);
    ERP.drawer({
      title: "OT " + row.number + " — " + row.title, badge: ERP.badge(row.status),
      subtitle: `${ERP.esc(row.machines?.code)} ${ERP.esc(row.machines?.name)} · ${ERP.esc(ERP.enumLabel("moType", row.type))} · priorité ${ERP.esc(row.priority)}`,
      actions: can ? [
        ["ouvert", "planifie"].includes(row.status) && { label: "Démarrer", icon: "play", kind: "primary", run: async (close) => { await ERP.run("maintenance_start", { p_order_id: row.id }, "Intervention démarrée"); reload(close)(); } },
        open && { label: "Clôturer", icon: "check", kind: "primary", run: (close) => finish(row, reload(close)) },
      ] : [],
      tabs: [
        { label: "Informations", render: (el) => { el.innerHTML = `<div class="card card-body">${ERP.props([
          ["Machine", ERP.esc(row.machines?.code + " — " + row.machines?.name)], ["Technicien", row.employees ? ERP.esc(row.employees.first_name + " " + row.employees.last_name) : ""],
          ["Plan préventif", ERP.esc(row.maintenance_plans?.name)], ["Déclaré le", F.datetime(row.reported_at)], ["Planifié le", F.date(row.planned_date)],
          ["Démarré le", F.datetime(row.started_at)], ["Terminé le", F.datetime(row.finished_at)], ["Arrêt machine", row.machine_stopped ? F.num(row.downtime_minutes / 60, 1) + " h" : "Non"],
          ["Coût pièces", F.money(row.parts_cost)], ["Coût main-d'œuvre", F.money(row.labor_cost)], ["Coût externe", F.money(row.external_cost)],
          ["Total", `<strong>${F.money(Number(row.parts_cost) + Number(row.labor_cost) + Number(row.external_cost))}</strong>`],
          ["Description", ERP.esc(row.failure_description)], ["Cause", ERP.esc(row.failure_cause)]])}</div>`; } },
        { label: "Interventions", render: (el) => ERP.subList(el, {
          table: "maintenance_interventions", select: "*, employees:technician_id(first_name, last_name)", module: "maintenance",
          fixedFilters: [{ col: "maintenance_order_id", val: row.id }], defaultSort: { key: "start_time", asc: true }, itemLabel: "intervention",
          columns: [ERP.COL.employee("employees", "Technicien"), { key: "start_time", label: "Début", type: "datetime" }, { key: "end_time", label: "Fin", type: "datetime" },
            { key: "duration_minutes", label: "Durée (min)", type: "num" }, { key: "work_done", label: "Travaux réalisés" }],
          fields: [{ key: "technician_id", label: "Technicien", type: "fk", lookup: "employees", required: true },
            { key: "hourly_rate", label: "Taux horaire (MAD)", type: "number", min: 0, default: 150 },
            { key: "start_time", label: "Début", type: "datetime", required: true }, { key: "end_time", label: "Fin", type: "datetime", required: true, validate: (v, a) => (v && a.start_time && v <= a.start_time ? "La fin doit être après le début" : "") },
            { key: "work_done", label: "Travaux réalisés", type: "textarea", required: true }],
          create: open, edit: open, remove: open,
        }) },
        { label: "Pièces de rechange", render: (el) => ERP.subList(el, {
          table: "maintenance_parts", select: "*, products(reference, designation, unit), warehouses(code)", module: "maintenance",
          fixedFilters: [{ col: "maintenance_order_id", val: row.id }], defaultSort: { key: "id", asc: true }, itemLabel: "pièce consommée", createLabel: "Consommer une pièce",
          formIntro: "La pièce est sortie du stock immédiatement et son coût est ajouté à l'ordre de travail.",
          columns: [ERP.COL.product(), { key: "warehouses.code", label: "Entrepôt", render: (r) => ERP.esc(r.warehouses?.code) }, { key: "quantity", label: "Quantité", type: "qty" },
            { key: "unit_cost", label: "Coût unitaire", type: "money" }, { key: "total", label: "Total", render: (r) => F.money(r.quantity * r.unit_cost), align: "right" }],
          fields: [{ key: "product_id", label: "Pièce", type: "fk", required: true, full: true, lookup: { ...ERP.LOOKUPS.products, filters: [{ col: "type", val: "piece_rechange" }] } },
            { key: "warehouse_id", label: "Entrepôt", type: "fk", required: true, lookup: { ...ERP.LOOKUPS.warehouses, filters: [{ col: "type", val: "pieces_rechange" }] } },
            { key: "quantity", label: "Quantité", type: "number", min: 0.001, required: true, default: 1 }],
          create: open, edit: false, remove: false,
        }) },
      ],
    });
  }

  const ordersCfg = (ctx, fixed = [], extra = {}) => ({
    title: "Ordres de travail", itemLabel: "ordre de travail", table: "maintenance_orders", select: MO_SELECT, openId: ctx?.params?.open,
    module: ERP.canAny(["maintenance", "production"], "write") ? null : "maintenance",
    fixedFilters: fixed, searchCols: ["number", "title", "failure_description"], defaultSort: { key: "reported_at", asc: false },
    filters: [{ key: "status", label: "Statut", options: "moStatus" }, { key: "type", label: "Type", options: "moType" }, { key: "machine_id", label: "Machine", lookup: "machines" }],
    columns: [
      { key: "number", label: "OT", type: "main", sub: (r) => ERP.enumLabel("moType", r.type) },
      { key: "title", label: "Intitulé", render: (r) => `<div class="cell-main">${ERP.esc(r.title)}</div><div class="cell-sub">${ERP.esc(r.machines?.code)} — ${ERP.esc(r.machines?.name)}</div>` },
      { key: "priority", label: "Priorité", render: (r) => `<span class="badge plain ${r.priority === "urgente" ? "danger" : r.priority === "haute" ? "warning" : ""}">${ERP.esc(ERP.enumLabel("moPriority", r.priority))}</span>` },
      { key: "reported_at", label: "Déclaré le", type: "datetime" },
      ERP.COL.employee("employees", "Technicien"),
      { key: "downtime_minutes", label: "Arrêt (h)", render: (r) => r.machine_stopped ? F.num(r.downtime_minutes / 60, 1) : "—", align: "right" },
      { key: "status", label: "Statut", type: "status" },
    ],
    fields: moFields, create: true, createLabel: "Déclarer une panne / un OT",
    defaults: () => ({ type: "corrective", priority: "normale", machine_stopped: true }),
    edit: (r) => ["ouvert", "planifie"].includes(r.status), remove: (r) => r.status === "ouvert" && ERP.can("maintenance", "write"),
    detail: moDetail,
    rowActions: [
      { label: "Démarrer", icon: "play", primary: true, module: "maintenance", when: (r) => ["ouvert", "planifie"].includes(r.status), run: async (r, c) => { await ERP.run("maintenance_start", { p_order_id: r.id }, "Intervention démarrée"); c.reload(); } },
      { label: "Clôturer", icon: "check", primary: true, module: "maintenance", when: (r) => r.status === "en_cours", run: (r, c) => finish(r, c.reload) },
    ],
    ...extra,
  });

  // ---------------------------------------------------------------
  // Parc machines
  // ---------------------------------------------------------------
  function machineDetail(row) {
    ERP.drawer({
      title: row.code + " — " + row.name, subtitle: `${ERP.esc(row.manufacturer || "")} ${ERP.esc(row.model || "")} · ${ERP.esc(row.location || "")}`,
      badge: ERP.badge(row.status),
      actions: ERP.canAny(["maintenance", "production"], "write") ? [{ label: "Déclarer une panne", icon: "alert", kind: "danger", run: (close) => {
        close(); ERP.go("#/maintenance/ordres?panne=" + row.id);
      } }] : [],
      tabs: [
        { label: "Fiche technique", render: async (el) => {
          const kpi = (await ERP.db.all("v_machine_kpi", { filters: [{ col: "machine_id", val: row.id }] }))[0] || {};
          el.innerHTML = ERP.kpiCards([
            { label: "Pannes (12 mois)", value: F.num(kpi.pannes_12m) }, { label: "MTBF", value: F.num(kpi.mtbf_h) + "<small>h</small>" },
            { label: "MTTR", value: F.num(kpi.mttr_h, 2) + "<small>h</small>" }, { label: "Coût (12 mois)", value: F.compactMoney(kpi.cout_12m) }]) +
            `<div class="card card-body">${ERP.props([
              ["Catégorie", ERP.esc(row.category)], ["Fabricant", ERP.esc(row.manufacturer)], ["Modèle", ERP.esc(row.model)], ["N° de série", ERP.esc(row.serial_number)],
              ["Mise en service", F.date(row.commissioning_date)], ["Criticité", ERP.esc(ERP.enumLabel("criticality", row.criticality))],
              ["Heures de fonctionnement / jour", F.num(row.hours_per_day, 1)], ["Coût d'arrêt / heure", F.money(row.downtime_cost_per_hour)],
              ["Caractéristiques techniques", ERP.esc(row.technical_specs)]])}</div>`;
        } },
        { label: "Historique des interventions", render: (el) => ERP.subList(el, ordersCfg(null, [{ col: "machine_id", val: row.id }], { filters: [{ key: "type", label: "Type", options: "moType" }], create: false, toolbar: [] })) },
        { label: "Plans préventifs", render: (el) => ERP.subList(el, plansCfg(row.id)) },
      ],
    });
  }

  const plansCfg = (machineId) => ({
    title: "Plans de maintenance préventive", itemLabel: "plan préventif", table: "maintenance_plans", select: "*, machines(code, name)", module: "maintenance",
    fixedFilters: machineId ? [{ col: "machine_id", val: machineId }] : [], defaultSort: { key: "next_due_date", asc: true },
    filters: machineId ? [] : [{ key: "machine_id", label: "Machine", lookup: "machines" }], searchCols: machineId ? [] : ["name"],
    columns: [
      !machineId && { key: "machines.code", label: "Machine", render: (r) => ERP.esc(r.machines?.code + " — " + r.machines?.name) },
      { key: "name", label: "Opération", type: "main" }, { key: "frequency_days", label: "Fréquence (j)", type: "num" },
      { key: "estimated_minutes", label: "Durée (min)", type: "num" }, { key: "last_done_date", label: "Dernière réalisation", type: "date" },
      { key: "next_due_date", label: "Prochaine échéance", render: (r) => r.next_due_date < ERP.today() ? `<span class="badge danger plain">${F.date(r.next_due_date)} · en retard</span>` : F.date(r.next_due_date) },
      { key: "active", label: "Actif", type: "bool" },
    ].filter(Boolean),
    fields: [
      !machineId && { key: "machine_id", label: "Machine", type: "fk", lookup: "machines", required: true, full: true },
      { key: "name", label: "Opération", required: true, full: true },
      { key: "frequency_days", label: "Fréquence (jours)", type: "number", min: 1, step: 1, required: true },
      { key: "estimated_minutes", label: "Durée estimée (min)", type: "number", min: 1, step: 1, default: 60, required: true },
      { key: "next_due_date", label: "Prochaine échéance", type: "date", required: true, default: ERP.today },
      { key: "active", label: "Actif", type: "checkbox", default: true },
      { key: "checklist", label: "Gamme / liste de contrôle", type: "textarea" },
    ].filter(Boolean),
    create: true, edit: true, remove: true,
    toolbar: machineId ? [] : [{ label: "Générer les OT préventifs", icon: "calendar", kind: "navy", run: async (c) => {
      const n = await ERP.run("generate_preventive_orders", { p_days: 7 });
      ERP.toast(n ? `${n} ordre(s) préventif(s) planifié(s) pour les 7 prochains jours` : "Aucune échéance dans les 7 prochains jours (ou OT déjà créés)", n ? "success" : "warning");
      c.reload();
    } }],
  });

  ERP.registerModule({
    id: "maintenance", label: "Maintenance (GMAO)", icon: "maintenance", perm: "maintenance", section: "operations",
    pages: [
      { id: "tableau", label: "Vue d'ensemble", title: "Maintenance — vue d'ensemble", render: dashboard },
      { id: "ordres", label: "Ordres de travail", subtitle: "Maintenance corrective et préventive, interventions et pièces", render: (ctx) => {
        const c = ERP.crud(ctx.body, ordersCfg(ctx));
        // Lien « Déclarer une panne » depuis la fiche machine
        if (ctx.params.panne) setTimeout(() => c.openCreate({ machine_id: Number(ctx.params.panne), type: "corrective", priority: "haute", machine_stopped: true }), 200);
      } },
      { id: "machines", label: "Parc machines", render: (ctx) => ERP.crud(ctx.body, {
        title: "Parc machines", itemLabel: "machine", table: "machines", module: "maintenance", openId: ctx.params.open,
        searchCols: ["code", "name", "manufacturer", "model", "location"], defaultSort: { key: "code", asc: true },
        filters: [{ key: "status", label: "État", options: "machineStatus" }, { key: "criticality", label: "Criticité", options: "criticality" }],
        columns: [{ key: "code", label: "Code", type: "main", sub: (r) => r.name }, { key: "category", label: "Catégorie" },
          { key: "manufacturer", label: "Fabricant", render: (r) => ERP.esc([r.manufacturer, r.model].filter(Boolean).join(" ")) }, { key: "location", label: "Emplacement" },
          { key: "criticality", label: "Criticité" }, { key: "commissioning_date", label: "Mise en service", type: "date" }, { key: "status", label: "État", type: "status" }],
        fields: [{ key: "code", label: "Code", required: true }, { key: "name", label: "Désignation", required: true },
          { key: "category", label: "Catégorie" }, { key: "location", label: "Emplacement" },
          { key: "manufacturer", label: "Fabricant" }, { key: "model", label: "Modèle" }, { key: "serial_number", label: "N° de série" },
          { key: "commissioning_date", label: "Date de mise en service", type: "date" },
          { key: "criticality", label: "Criticité", type: "select", options: "criticality", default: "B", required: true },
          { key: "status", label: "État", type: "select", options: "machineStatus", default: "en_service", required: true },
          { key: "hours_per_day", label: "Heures de fonctionnement / jour", type: "number", min: 0, max: 24, default: 16, required: true },
          { key: "downtime_cost_per_hour", label: "Coût d'un arrêt / heure (MAD)", type: "number", min: 0, default: 0 },
          { key: "technical_specs", label: "Fiche technique", type: "textarea" }],
        create: true, edit: true, remove: true, detail: machineDetail,
      }) },
      { id: "plans", label: "Maintenance préventive", title: "Plans de maintenance préventive", render: (ctx) => ERP.crud(ctx.body, plansCfg()) },
      { id: "pannes", label: "Historique des pannes", title: "Historique des pannes", render: (ctx) => ERP.crud(ctx.body, ordersCfg(ctx, [{ col: "type", val: "corrective" }], {
        filters: [{ key: "machine_id", label: "Machine", lookup: "machines" }, { key: "status", label: "Statut", options: "moStatus" }], create: false,
        columns: [{ key: "number", label: "OT", type: "main" }, { key: "machines.code", label: "Machine", render: (r) => ERP.esc(r.machines?.code) }, { key: "title", label: "Panne" },
          { key: "failure_cause", label: "Cause" }, { key: "reported_at", label: "Déclarée le", type: "datetime" },
          { key: "repair", label: "Réparation (h)", render: (r) => r.finished_at ? F.num((new Date(r.finished_at) - new Date(r.started_at || r.reported_at)) / 36e5, 1) : "—", align: "right" },
          { key: "downtime_minutes", label: "Arrêt (h)", render: (r) => F.num(r.downtime_minutes / 60, 1), align: "right" }, { key: "status", label: "Statut", type: "status" }],
      })) },
      { id: "pieces", label: "Pièces de rechange", render: (ctx) => ERP.crud(ctx.body, {
        title: "Pièces de rechange", table: "v_stock", fixedFilters: [{ col: "type", val: "piece_rechange" }], searchCols: ["reference", "designation"], defaultSort: { key: "reference", asc: true },
        columns: [{ key: "reference", label: "Référence", type: "main", sub: (r) => r.designation }, { key: "quantity", label: "Stock", type: "qty" }, { key: "min_stock", label: "Seuil", type: "qty" },
          { key: "unit_cost", label: "Coût", type: "money" }, { key: "stock_value", label: "Valeur", type: "money" }, { key: "stock_status", label: "État", type: "status" }],
        rowActions: [{ label: "Demander l'achat", icon: "achats", allow: () => ERP.can("maintenance", "write"), run: (r) => ERP.form.open({
          title: "Demande d'achat — " + r.reference, submitLabel: "Envoyer la demande",
          fields: [{ key: "quantity", label: "Quantité", type: "number", min: 1, required: true, default: r.reorder_qty || 1 }, { key: "notes", label: "Justification", type: "textarea" }],
          onSubmit: async (v) => { await ERP.db.insert("purchase_requests", { product_id: r.product_id, quantity: v.quantity, notes: v.notes, source: "maintenance", status: "soumise", suggested_supplier_id: r.default_supplier_id }); ERP.toast("Demande d'achat transmise aux achats"); },
        }) }],
      }) },
    ],
  });
})();

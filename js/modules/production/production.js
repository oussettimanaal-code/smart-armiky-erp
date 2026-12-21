// ===== Module 5 : Production et planification (MRP) =====
(function () {
  const F = ERP.fmt;
  const OF_SELECT = "*, products(id, reference, designation, unit, type), sales_orders(number), warehouses:material_warehouse_id(code)";

  // ---------------------------------------------------------------
  // Tableau de bord production
  // ---------------------------------------------------------------
  async function dashboard(ctx) {
    const [k, d] = await Promise.all([ERP.kpi("production"), ERP.db.call("dashboard_data")]);
    ctx.body.innerHTML = ERP.kpiCards([
      { label: "Quantité produite", value: F.compact(k.quantite_produite) + "<small>u.</small>", hint: "OF de l'année" },
      { label: "Réalisation du programme", value: F.pct(k.taux_realisation), hint: "Produit / planifié", tone: k.taux_realisation >= 95 ? "success" : "warning" },
      { label: "Taux de rendement", value: F.pct(k.taux_rendement), hint: "Bonnes / (bonnes + rebut)", tone: "success" },
      { label: "Taux de rebut", value: F.pct(k.taux_rebut, 2), tone: k.taux_rebut > 3 ? "danger" : k.taux_rebut > 1.5 ? "warning" : "success" },
      { label: "Respect des délais", value: F.pct(k.respect_delais), hint: "OF terminés à la date prévue", tone: k.respect_delais >= 90 ? "success" : "warning" },
      { label: "OF en cours", value: F.num(k.of_en_cours), hint: `${k.of_planifies} planifié(s) à lancer`, href: "#/production/ordres" },
    ]) + `<div class="grid grid-2">
      <div class="card"><div class="card-head"><h3>Programme de production</h3><span class="hint">Planifié, produit et rebut par mois</span></div><div class="card-body" id="p-chart"></div></div>
      <div class="card"><div class="card-head"><h3>Charge des postes</h3><span class="hint">Opérations restantes sur OF lancés</span></div><div class="card-body flush" id="p-load"></div></div>
    </div>`;
    const s = d.series.production || [];
    ERP.chart.bar(ctx.body.querySelector("#p-chart"), { labels: s.map((x) => F.month(x.mois)), series: [
      { name: "Planifié", values: s.map((x) => x.planifie) }, { name: "Produit", values: s.map((x) => x.produit) }, { name: "Rebut", values: s.map((x) => x.rebut) },
    ], format: (v) => F.num(v) + " u." });
    const load = (k.charge_postes || []).map((x) => ({ ...x, pct: x.capacite_h_semaine ? x.charge_h / x.capacite_h_semaine * 100 : 0 }));
    ctx.body.querySelector("#p-load").appendChild(ERP.simpleTable([
      { key: "poste", label: "Poste de charge", type: "main" },
      { key: "charge_h", label: "Charge (h)", type: "num", digits: 1 },
      { key: "capacite_h_semaine", label: "Capacité / semaine (h)", type: "num" },
      { key: "pct", label: "Saturation (1 semaine)", render: (r) => ERP.progress(r.pct, r.pct > 100 ? "danger" : r.pct > 85 ? "warning" : "success") },
    ], load));
  }

  // ---------------------------------------------------------------
  // Ordres de fabrication
  // ---------------------------------------------------------------
  const ofFields = (mode) => [
    { key: "product_id", label: "Article à fabriquer", type: "fk", required: true, full: true, readonly: mode === "edit",
      lookup: { ...ERP.LOOKUPS.products, filters: [{ col: "type", op: "in", val: ["produit_fini", "semi_fini"] }, { col: "active", val: true }] } },
    { key: "quantity_planned", label: "Quantité à produire", type: "number", min: 0.001, required: true },
    { key: "priority", label: "Priorité (1 = urgente)", type: "number", min: 1, max: 5, step: 1, default: 3, required: true },
    { key: "planned_start", label: "Début prévu", type: "date", required: true, default: ERP.today },
    { key: "planned_end", label: "Fin prévue", type: "date", default: () => ERP.addDays(ERP.today(), 5),
      validate: (v, a) => (v && a.planned_start && v < a.planned_start ? "Doit être après le début" : "") },
    { key: "sales_order_id", label: "Commande client servie (facultatif)", type: "fk", full: true,
      help: "Reliez l'OF à une commande pour qu'elle passe « prête » à la fin du contrôle qualité",
      lookup: { table: "sales_orders", select: "id,number,status,customers(name)", order: "number", label: (r) => `${r.number} — ${r.customers?.name || ""}`, filters: [{ col: "status", op: "in", val: ["confirmee", "en_production"] }] } },
    { key: "material_warehouse_id", label: "Entrepôt des matières", type: "fk", lookup: { ...ERP.LOOKUPS.warehouses, filters: [{ col: "type", op: "in", val: ["matieres", "production"] }] } },
    { key: "notes", label: "Notes", type: "textarea" },
  ];

  async function release(row) {
    if (!(await ERP.confirm(`Lancer l'OF <strong>${row.number}</strong> ? Les besoins en matières seront calculés ; les manques créeront des OF de semi-finis et des demandes d'achat.`, { ok: "Lancer" }))) return false;
    const r = await ERP.run("release_production_order", { p_of_id: row.id });
    if (r.materials_ok) ERP.toast("Toutes les matières sont disponibles", "success", "OF lancé");
    else ERP.toast(`${r.purchase_requests} demande(s) d'achat et ${r.child_orders} OF de semi-fini créés pour couvrir les manques`, "warning", "OF lancé — matières manquantes");
  }

  function declare(row, onDone) {
    const left = Math.max(0, row.quantity_planned - row.quantity_produced);
    ERP.form.open({
      title: "Déclarer la production — " + row.number, submitLabel: "Déclarer",
      intro: `Reste à produire : <strong>${F.qty(left)} ${ERP.esc(row.products?.unit || "")}</strong>. Les composants sont consommés au prorata, les pièces bonnes entrent en <strong>quarantaine</strong> et un contrôle qualité final est créé.`,
      fields: [
        { key: "good", label: "Quantité bonne", type: "number", min: 0, required: true, default: left },
        { key: "scrap", label: "Quantité rebutée", type: "number", min: 0, default: 0 },
        { key: "lot", label: "N° de lot (vide = automatique)", full: true },
      ],
      onSubmit: async (v) => {
        if (!v.good && !v.scrap) throw new Error("Saisissez une quantité");
        const r = await ERP.run("declare_production", { p_of_id: row.id, p_qty_good: v.good || 0, p_qty_scrap: v.scrap || 0, p_lot: v.lot });
        ERP.toast(`Lot ${r.lot} en attente de contrôle final`, "success", r.completed ? "OF terminé" : "Production déclarée");
        onDone && onDone();
      },
    });
  }

  function ofDetail(row, ctx) {
    const reload = (close) => () => { close(); ctx && ctx.reload(); };
    const can = ERP.can("production", "write");
    const actions = can ? [
      row.status === "planifie" && { label: "Lancer (MRP)", icon: "play", kind: "primary", run: async (close) => { if ((await release(row)) !== false) reload(close)(); } },
      row.status === "lance" && { label: "Démarrer", icon: "play", kind: "primary", run: async (close) => { await ERP.run("start_production_order", { p_of_id: row.id }, "OF démarré"); reload(close)(); } },
      ["lance", "en_cours"].includes(row.status) && { label: "Déclarer la production", icon: "check", kind: "primary", run: (close) => declare(row, reload(close)) },
      ["planifie", "lance"].includes(row.status) && row.quantity_produced == 0 && { label: "Annuler l'OF", icon: "x", run: async (close) => {
        if (await ERP.setStatus("production_orders", row, "annule", { confirm: "Annuler cet ordre de fabrication ?" })) reload(close)(); } },
    ] : [];
    const pct = row.quantity_planned ? row.quantity_produced / row.quantity_planned * 100 : 0;
    ERP.drawer({
      title: "OF " + row.number,
      subtitle: `${ERP.esc(row.products?.reference)} — ${ERP.esc(row.products?.designation)} · ${F.qty(row.quantity_planned)} ${ERP.esc(row.products?.unit || "")}${row.sales_orders ? " · Commande " + ERP.esc(row.sales_orders.number) : ""}`,
      badge: ERP.badge(row.status), actions,
      tabs: [
        { label: "Avancement", render: (el) => {
          el.innerHTML = `<div class="card card-body stack">${ERP.progress(pct)}${ERP.props([
            ["Quantité planifiée", F.qty(row.quantity_planned)], ["Quantité produite", F.qty(row.quantity_produced)], ["Rebut", F.qty(row.quantity_scrapped)],
            ["Début prévu", F.date(row.planned_start)], ["Fin prévue", F.date(row.planned_end)], ["Priorité", row.priority],
            ["Démarré le", F.datetime(row.actual_start)], ["Terminé le", F.datetime(row.actual_end)], ["Entrepôt matières", ERP.esc(row.warehouses?.code)],
            ["Notes", ERP.esc(row.notes)]])}</div>`;
        } },
        { label: "Besoins matières", render: (el) => materialsTab(el, row) },
        { label: "Opérations", render: (el) => ERP.subList(el, {
          table: "production_operations", select: "*, work_centers(code, name), employees(first_name, last_name)", module: "production",
          fixedFilters: [{ col: "production_order_id", val: row.id }], defaultSort: { key: "sequence", asc: true },
          columns: [{ key: "sequence", label: "N°", type: "num" }, { key: "name", label: "Opération", type: "main", sub: (r) => r.work_centers?.name },
            { key: "planned_minutes", label: "Prévu (min)", type: "num" }, { key: "actual_minutes", label: "Réel (min)", type: "num" },
            ERP.COL.employee("employees", "Opérateur"), { key: "status", label: "Statut", type: "status" }],
          fields: [
            { key: "status", label: "Statut", type: "select", options: "opStatus", required: true },
            { key: "operator_id", label: "Opérateur", type: "fk", lookup: "employees" },
            { key: "actual_minutes", label: "Temps réel (min)", type: "number", min: 0 },
            { key: "quantity_done", label: "Quantité réalisée", type: "number", min: 0 },
          ],
          create: false, edit: (r) => !["cloture", "annule"].includes(row.status),
          transform: (v, r) => ({ ...v, started_at: v.status !== "a_faire" ? r.started_at || new Date().toISOString() : null,
            finished_at: v.status === "termine" ? r.finished_at || new Date().toISOString() : null }),
          emptyText: "Les opérations de la gamme sont copiées au lancement de l'OF",
        }) },
        ERP.can("qualite") && { label: "Contrôles qualité", render: (el) => ERP.subList(el, {
          table: "quality_inspections", fixedFilters: [{ col: "production_order_id", val: row.id }], defaultSort: { key: "id", asc: false },
          columns: [{ key: "number", label: "Contrôle", type: "main" }, { key: "lot_number", label: "Lot" }, { key: "quantity_inspected", label: "Contrôlé", type: "qty" },
            { key: "quantity_accepted", label: "Accepté", type: "qty" }, { key: "quantity_rejected", label: "Refusé", type: "qty" }, { key: "status", label: "Statut", type: "status" }],
        }) },
        { label: "OF liés", render: (el) => ERP.subList(el, {
          table: "production_orders", select: OF_SELECT, fixedFilters: [{ col: "parent_order_id", val: row.id }],
          columns: [{ key: "number", label: "OF semi-fini", type: "main" }, ERP.COL.product(), { key: "quantity_planned", label: "Quantité", type: "qty" }, { key: "status", label: "Statut", type: "status" }],
          detail: (r) => ofDetail(r, ctx), emptyText: "Aucun OF de semi-fini lié",
        }) },
      ].filter(Boolean),
    });
  }

  async function materialsTab(el, row) {
    let rows;
    if (row.status === "planifie") {
      rows = await ERP.db.call("mrp_requirements", { p_product_id: row.product_id, p_qty: row.quantity_planned });
      el.innerHTML = `<div class="callout" style="margin-bottom:12px">Simulation : besoins calculés sur le stock actuel. Ils seront figés au lancement.</div>`;
    } else {
      rows = (await ERP.db.all("production_order_materials", { select: "*, products(reference, designation, type)", filters: [{ col: "production_order_id", val: row.id }], order: "id", asc: true }))
        .map((r) => ({ ...r, reference: r.products.reference, designation: r.products.designation, type: r.products.type }));
      el.innerHTML = "";
    }
    const card = document.createElement("div"); card.className = "card";
    card.appendChild(ERP.simpleTable([
      { key: "reference", label: "Composant", type: "main", sub: (r) => r.designation },
      { key: "type", label: "Type", type: "enum", enum: "productType" },
      { key: "required_qty", label: "Besoin brut", type: "qty" },
      { key: "available_qty", label: "Disponible", type: "qty" },
      { key: "shortage_qty", label: "Manque", render: (r) => r.shortage_qty > 0 ? `<span class="badge danger plain">${F.qty(r.shortage_qty)}</span>` : '<span class="badge success plain">0</span>' },
      row.status !== "planifie" && { key: "consumed_qty", label: "Consommé", type: "qty" },
      row.status !== "planifie" && { key: "action", label: "Couverture", render: (r) => ({ stock: "Stock", demande_achat: "Demande d'achat", of_semi_fini: "OF semi-fini" }[r.action] || "—") },
    ].filter(Boolean), rows, { empty: "Aucune nomenclature active pour cet article" }));
    el.appendChild(card);
  }

  function ordersPage(ctx) {
    ERP.crud(ctx.body, {
      title: "Ordres de fabrication", itemLabel: "ordre de fabrication", table: "production_orders", select: OF_SELECT, module: "production",
      openId: ctx.params.open, searchCols: ["number", "notes"],
      filters: [{ key: "status", label: "Statut", options: "ofStatus", default: ctx.params.status || "" },
        { key: "product_id", label: "Article", lookup: { ...ERP.LOOKUPS.products, filters: [{ col: "type", op: "in", val: ["produit_fini", "semi_fini"] }] } }],
      defaultSort: { key: "planned_start", asc: false },
      columns: [
        { key: "number", label: "OF", type: "main", sub: (r) => r.sales_orders ? "Cde " + r.sales_orders.number : "Stock" },
        ERP.COL.product(),
        { key: "quantity_planned", label: "Planifié", type: "qty" },
        { key: "quantity_produced", label: "Avancement", render: (r) => ERP.progress(r.quantity_planned ? r.quantity_produced / r.quantity_planned * 100 : 0) },
        { key: "planned_start", label: "Début", type: "date" }, { key: "planned_end", label: "Fin prévue", type: "date" },
        { key: "priority", label: "Prio.", type: "num" },
        { key: "status", label: "Statut", type: "status" },
      ],
      fields: ofFields, create: true, createLabel: "Nouvel OF",
      edit: (r) => r.status === "planifie", remove: (r) => r.status === "planifie",
      transform: async (v, row, mode) => {
        if (mode === "create") {
          const bom = await ERP.db.all("bills_of_materials", { select: "id", filters: [{ col: "product_id", val: v.product_id }, { col: "is_active", val: true }] });
          if (!bom.length) throw new Error("Cet article n'a pas de nomenclature active : créez-la dans Production > Nomenclatures.");
          v.bom_id = bom[0].id;
        }
        return v;
      },
      detail: ofDetail,
      rowActions: [
        { label: "Lancer", icon: "play", primary: true, when: (r) => r.status === "planifie", run: async (r, c) => { if ((await release(r)) !== false) c.reload(); } },
        { label: "Démarrer", icon: "play", primary: true, when: (r) => r.status === "lance", run: async (r, c) => { await ERP.run("start_production_order", { p_of_id: r.id }, "OF démarré"); c.reload(); } },
        { label: "Déclarer", icon: "check", primary: true, when: (r) => r.status === "en_cours", run: (r, c) => declare(r, () => c.reload()) },
      ],
    });
  }

  // ---------------------------------------------------------------
  // Planning (vue Gantt sur 3 semaines)
  // ---------------------------------------------------------------
  async function planning(ctx) {
    let offset = 0;
    ctx.action("Semaine précédente", "chevronLeft", () => { offset -= 7; draw(); });
    ctx.action("Semaine suivante", "chevron", () => { offset += 7; draw(); });
    const draw = async () => {
      const start = ERP.addDays(ERP.today(), offset - 3);
      const days = Array.from({ length: 21 }, (_, i) => ERP.addDays(start, i));
      const end = days[days.length - 1];
      const ofs = await ERP.db.all("production_orders", {
        select: OF_SELECT, order: "planned_start", asc: true,
        filters: [{ col: "status", op: "in", val: ["planifie", "lance", "en_cours", "termine"] }, { col: "planned_start", op: "lte", val: end }],
      });
      const visible = ofs.filter((o) => (o.planned_end || o.planned_start) >= start);
      const idx = (d) => Math.max(0, Math.min(21, Math.round((new Date(d + "T00:00:00") - new Date(start + "T00:00:00")) / 864e5)));
      const today = ERP.today();
      ctx.body.innerHTML = `<div class="card"><div class="card-head"><h3>Du ${F.date(start)} au ${F.date(end)}</h3>
        <div class="legend" style="margin:0"><span><i style="background:#8FB3F2"></i>Planifié</span><span><i style="background:var(--blue-500)"></i>Lancé</span><span><i style="background:var(--success)"></i>En cours</span><span><i style="border:2px solid var(--danger)"></i>En retard</span></div></div>
        <div class="gantt"><div class="gantt-grid">
          <div class="gantt-row head"><div class="gantt-label">Ordre de fabrication</div><div class="gantt-days" style="grid-template-columns:repeat(21,1fr)">
            ${days.map((d) => { const dt = new Date(d + "T00:00:00"); return `<div class="${[0, 6].includes(dt.getDay()) ? "we" : ""} ${d === today ? "today" : ""}">${dt.getDate()}</div>`; }).join("")}</div></div>
          ${visible.length ? visible.map((o) => {
            const a = idx(o.planned_start), b = idx(ERP.addDays(o.planned_end || o.planned_start, 1));
            const late = (o.planned_end || o.planned_start) < today && o.status !== "termine";
            return `<div class="gantt-row"><div class="gantt-label"><div class="cell-main">${ERP.esc(o.number)}</div><div class="cell-sub">${ERP.esc(o.products.reference)} · ${F.qty(o.quantity_planned)}</div></div>
              <div class="gantt-track"><div class="gantt-days" style="grid-template-columns:repeat(21,1fr)">${days.map((d) => `<div class="${[0, 6].includes(new Date(d + "T00:00:00").getDay()) ? "we" : ""} ${d === today ? "today" : ""}"></div>`).join("")}</div>
              <div class="gantt-bar ${o.status} ${late ? "late" : ""}" data-id="${o.id}" style="left:${a / 21 * 100}%;width:${Math.max(b - a, 1) / 21 * 100}%" title="${ERP.esc(o.number)} — ${ERP.STATUS[o.status].label}">${ERP.esc(o.products.reference)}</div></div></div>`;
          }).join("") : `<div class="empty">Aucun OF sur cette période</div>`}
        </div></div></div>`;
      ERP.$$(".gantt-bar", ctx.body).forEach((bar) => bar.onclick = () => ofDetail(visible.find((o) => String(o.id) === bar.dataset.id), { reload: draw }));
    };
    await draw();
  }

  // ---------------------------------------------------------------
  // Calcul des besoins (simulation MRP)
  // ---------------------------------------------------------------
  async function mrp(ctx) {
    const form = await ERP.form.build([
      { key: "product_id", label: "Article à fabriquer", type: "fk", required: true, lookup: { ...ERP.LOOKUPS.products, filters: [{ col: "type", op: "in", val: ["produit_fini", "semi_fini"] }] } },
      { key: "qty", label: "Quantité", type: "number", min: 1, required: true, default: 1000 },
    ]);
    ctx.body.innerHTML = `<div class="card card-body" id="mrp-form"></div><div id="mrp-out" style="margin-top:16px"></div>`;
    const box = ctx.body.querySelector("#mrp-form");
    box.appendChild(form.el);
    const btn = document.createElement("button");
    btn.className = "btn btn-primary"; btn.style.marginTop = "14px";
    btn.innerHTML = ERP.icon("play", 16) + "Calculer les besoins";
    box.appendChild(btn);
    const run = async () => {
      const v = form.read(); if (!v) return;
      const out = ctx.body.querySelector("#mrp-out");
      out.innerHTML = ERP.loadingHtml("Calcul…");
      const [direct, tree] = await Promise.all([
        ERP.db.call("mrp_requirements", { p_product_id: v.product_id, p_qty: v.qty }),
        ERP.db.call("mrp_explode", { p_product_id: v.product_id, p_qty: v.qty }),
      ]);
      out.innerHTML = `<div class="grid grid-2"><div class="card"><div class="card-head"><h3>Besoins nets — premier niveau</h3><span class="hint">Brut − stock disponible</span></div><div class="card-body flush" id="m1"></div></div>
        <div class="card"><div class="card-head"><h3>Explosion complète de la nomenclature</h3><span class="hint">Besoins bruts tous niveaux</span></div><div class="card-body flush" id="m2"></div></div></div>`;
      out.querySelector("#m1").appendChild(ERP.simpleTable([
        { key: "reference", label: "Composant", type: "main", sub: (r) => r.designation },
        { key: "required_qty", label: "Brut", type: "qty" }, { key: "available_qty", label: "Disponible", type: "qty" },
        { key: "shortage_qty", label: "Net à couvrir", render: (r) => r.shortage_qty > 0 ? `<span class="badge danger plain">${F.qty(r.shortage_qty)}</span>` : '<span class="badge success plain">0</span>' },
        { key: "type", label: "Couverture", render: (r) => r.shortage_qty > 0 ? (r.type === "semi_fini" ? "OF semi-fini" : "Achat") : "Stock" },
      ], direct, { empty: "Aucune nomenclature active" }));
      out.querySelector("#m2").appendChild(ERP.simpleTable([
        { key: "level", label: "Niveau", type: "num" },
        { key: "reference", label: "Composant", type: "main", sub: (r) => r.designation },
        { key: "gross_qty", label: "Besoin brut", type: "qty" },
      ], tree, { empty: "Aucune nomenclature active" }));
    };
    btn.onclick = () => run().catch((e) => ERP.handleError(e));
  }

  // ---------------------------------------------------------------
  // Nomenclatures, gammes, postes
  // ---------------------------------------------------------------
  function bomDetail(row) {
    ERP.drawer({
      title: "Nomenclature " + row.products.reference + " — " + row.version, subtitle: ERP.esc(row.products.designation),
      badge: row.is_active ? ERP.badge("actif", "Active") : ERP.badge("inactif", "Inactive"),
      tabs: [
        { label: "Composants", render: (el) => ERP.subList(el, {
          table: "bom_items", select: "*, products:component_id(reference, designation, type, unit)", module: "production",
          fixedFilters: [{ col: "bom_id", val: row.id }], defaultSort: { key: "id", asc: true }, pageSize: 50,
          itemLabel: "composant", createLabel: "Ajouter un composant",
          columns: [ERP.COL.product(), { key: "products.type", label: "Type", render: (r) => ERP.esc(ERP.enumLabel("productType", r.products?.type)) },
            { key: "quantity", label: `Qté pour ${F.qty(row.base_quantity)}`, render: (r) => F.qty(r.quantity) + " " + ERP.esc(r.products?.unit || "") },
            { key: "scrap_pct", label: "Rebut prévu", type: "pct" }],
          fields: [
            { key: "component_id", label: "Composant", type: "fk", required: true, full: true,
              lookup: { ...ERP.LOOKUPS.products, filters: [{ col: "type", op: "in", val: ["matiere_premiere", "composant", "semi_fini"] }, { col: "id", op: "neq", val: row.product_id }] } },
            { key: "quantity", label: "Quantité", type: "number", min: 0.0001, required: true },
            { key: "scrap_pct", label: "Taux de rebut prévu (%)", type: "number", min: 0, max: 50, default: 0 },
          ],
          create: true, edit: true, remove: true,
        }) },
        { label: "Explosion multi-niveaux", render: async (el) => {
          const tree = await ERP.db.call("mrp_explode", { p_product_id: row.product_id, p_qty: row.base_quantity });
          const c = document.createElement("div"); c.className = "card";
          c.appendChild(ERP.simpleTable([{ key: "level", label: "Niveau", render: (r) => "—".repeat(r.level - 1) + " " + r.level },
            { key: "reference", label: "Composant", type: "main", sub: (r) => r.designation }, { key: "gross_qty", label: `Besoin pour ${F.qty(row.base_quantity)}`, type: "qty" }], tree));
          el.appendChild(c);
        } },
        { label: "Gamme", render: (el) => ERP.subList(el, routingCfg(row.product_id)) },
      ],
    });
  }

  const routingCfg = (productId) => ({
    title: "Gamme de fabrication", itemLabel: "opération", table: "routing_operations", module: "production",
    select: "*, products(reference, designation), work_centers(code, name)",
    fixedFilters: productId ? [{ col: "product_id", val: productId }] : [],
    filters: productId ? [] : [{ key: "product_id", label: "Article", lookup: { ...ERP.LOOKUPS.products, filters: [{ col: "type", op: "in", val: ["produit_fini", "semi_fini"] }] } }],
    defaultSort: { key: productId ? "sequence" : "product_id", asc: true }, pageSize: 50, searchCols: productId ? [] : ["name"],
    columns: [
      !productId && ERP.COL.product(),
      { key: "sequence", label: "N°", type: "num" }, { key: "name", label: "Opération", type: "main" },
      { key: "work_centers.code", label: "Poste", render: (r) => ERP.esc(r.work_centers?.name) },
      { key: "setup_time_min", label: "Réglage (min)", type: "num", digits: 1 }, { key: "run_time_min_unit", label: "Temps / unité (min)", type: "num", digits: 2 },
    ].filter(Boolean),
    fields: [
      !productId && { key: "product_id", label: "Article", type: "fk", required: true, full: true, lookup: { ...ERP.LOOKUPS.products, filters: [{ col: "type", op: "in", val: ["produit_fini", "semi_fini"] }] } },
      { key: "sequence", label: "N° d'ordre", type: "number", min: 1, step: 1, required: true, default: 10 },
      { key: "name", label: "Opération", required: true },
      { key: "work_center_id", label: "Poste de charge", type: "fk", lookup: "work_centers", required: true },
      { key: "setup_time_min", label: "Temps de réglage (min)", type: "number", min: 0, default: 0 },
      { key: "run_time_min_unit", label: "Temps par unité (min)", type: "number", min: 0, default: 0, required: true },
      { key: "instructions", label: "Instructions", type: "textarea" },
    ].filter(Boolean),
    create: true, edit: true, remove: true,
  });

  ERP.registerModule({
    id: "production", label: "Production", icon: "production", perm: "production", section: "operations",
    pages: [
      { id: "tableau", label: "Vue d'ensemble", title: "Production — vue d'ensemble", render: dashboard },
      { id: "ordres", label: "Ordres de fabrication", subtitle: "Lancement, suivi de l'avancement et déclaration de production", render: ordersPage },
      { id: "planning", label: "Planning", title: "Planning de production", render: planning },
      { id: "mrp", label: "Calcul des besoins", title: "Calcul des besoins en matières (MRP)", subtitle: "Simulez les besoins d'une fabrication avant de créer l'OF", render: mrp },
      { id: "nomenclatures", label: "Nomenclatures", title: "Nomenclatures (BOM)", render: (ctx) => ERP.crud(ctx.body, {
        title: "Nomenclatures", itemLabel: "nomenclature", table: "bills_of_materials", select: "*, products(id, reference, designation, type)", module: "production",
        defaultSort: { key: "product_id", asc: true }, filters: [{ key: "is_active", label: "Version", options: [{ value: "true", label: "Active" }, { value: "false", label: "Inactive" }] }],
        columns: [ERP.COL.product(), { key: "products.type", label: "Type", render: (r) => ERP.esc(ERP.enumLabel("productType", r.products?.type)) },
          { key: "version", label: "Version" }, { key: "base_quantity", label: "Quantité de base", type: "qty" }, { key: "is_active", label: "Active", type: "bool" }],
        fields: (mode) => [
          { key: "product_id", label: "Article fabriqué", type: "fk", required: true, full: true, readonly: mode === "edit", lookup: { ...ERP.LOOKUPS.products, filters: [{ col: "type", op: "in", val: ["produit_fini", "semi_fini"] }] } },
          { key: "version", label: "Version", required: true, default: "V1" },
          { key: "base_quantity", label: "Quantité de base", type: "number", min: 0.001, default: 1, required: true },
          { key: "is_active", label: "Version active", type: "checkbox", default: true },
          { key: "notes", label: "Notes", type: "textarea" },
        ],
        create: true, edit: true, remove: true, detail: bomDetail,
        onSaved: (saved, mode) => { if (mode === "create") ERP.db.get("bills_of_materials", saved.id, "*, products(id, reference, designation, type)").then(bomDetail); },
      }) },
      { id: "gammes", label: "Gammes", title: "Gammes de fabrication", render: (ctx) => ERP.crud(ctx.body, routingCfg()) },
      { id: "postes", label: "Postes de charge", title: "Ressources et capacités", render: (ctx) => ERP.crud(ctx.body, {
        title: "Postes de charge", itemLabel: "poste", table: "work_centers", select: "*, machines(code, name)", module: "production",
        defaultSort: { key: "code", asc: true }, searchCols: ["code", "name"],
        columns: [{ key: "code", label: "Code", type: "main", sub: (r) => r.name }, { key: "machines.code", label: "Machine", render: (r) => ERP.esc(r.machines ? r.machines.code + " — " + r.machines.name : "—") },
          { key: "capacity_hours_day", label: "Capacité (h/jour)", type: "num", digits: 1 }, { key: "efficiency_pct", label: "Efficience", type: "pct", digits: 0 }, { key: "hourly_cost", label: "Coût horaire", type: "money" }],
        fields: [
          { key: "code", label: "Code", required: true }, { key: "name", label: "Nom", required: true },
          { key: "machine_id", label: "Machine", type: "fk", lookup: "machines" },
          { key: "capacity_hours_day", label: "Capacité (heures par jour)", type: "number", min: 0.5, max: 72, required: true, default: 8 },
          { key: "efficiency_pct", label: "Efficience (%)", type: "number", min: 1, max: 150, default: 100 },
          { key: "hourly_cost", label: "Coût horaire (MAD)", type: "number", min: 0, default: 0 },
        ],
        create: true, edit: true, remove: true,
      }) },
    ],
  });

  ERP.production = { ofDetail };
})();

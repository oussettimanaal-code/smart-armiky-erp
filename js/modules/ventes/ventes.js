// ===== Module 6 : Ventes et CRM =====
(function () {
  const F = ERP.fmt;
  const SO_SELECT = "*, customers(id, code, name, payment_terms_days)";

  // ---------------------------------------------------------------
  // Tableau de bord ventes
  // ---------------------------------------------------------------
  async function dashboard(ctx) {
    const k = await ERP.kpi("ventes");
    const d = await ERP.db.call("dashboard_data");
    ctx.body.innerHTML = ERP.kpiCards([
      { label: "Chiffre d'affaires", value: F.compactMoney(k.chiffre_affaires), hint: "Facturé depuis janvier" },
      { label: "Nombre de commandes", value: F.num(k.nombre_commandes), hint: "Confirmées depuis janvier" },
      { label: "Commandes en attente", value: F.num(k.commandes_en_attente), hint: "Confirmées, en production ou prêtes", tone: k.commandes_en_attente ? "warning" : "success", href: "#/ventes/commandes" },
      { label: "Taux de conversion", value: F.pct(k.taux_conversion), hint: "Devis transformés en commandes" },
      { label: "Satisfaction client", value: k.satisfaction ? F.num(k.satisfaction, 2) + "<small>/ 5</small>" : "—", hint: "Moyenne des 12 derniers mois", tone: k.satisfaction >= 4 ? "success" : "warning" },
      { label: "Prospects", value: F.num(k.prospects), hint: `${k.devis_ouverts} devis ouvert(s)`, href: "#/ventes/prospects" },
    ]) + `<div class="grid grid-2">
      <div class="card"><div class="card-head"><h3>Chiffre d'affaires mensuel</h3></div><div class="card-body" id="v-ca"></div></div>
      <div class="card"><div class="card-head"><h3>Meilleurs clients</h3><span class="hint">Commandes de l'année (HT)</span></div><div class="card-body" id="v-top"></div></div>
    </div>`;
    const ca = d.series.ca || [];
    ERP.chart.bar(ctx.body.querySelector("#v-ca"), { labels: ca.map((x) => F.month(x.mois)), series: [{ name: "CA HT", values: ca.map((x) => x.valeur) }], format: (v) => F.money(v, 0) });
    ERP.chart.hbar(ctx.body.querySelector("#v-top"), { labels: (k.top_clients || []).map((x) => x.client), values: (k.top_clients || []).map((x) => x.ca), format: (v) => F.compactMoney(v) });
  }

  // ---------------------------------------------------------------
  // Clients / prospects
  // ---------------------------------------------------------------
  const customerFields = [
    { key: "code", label: "Code", required: true, placeholder: "C013" },
    { key: "name", label: "Raison sociale", required: true },
    { key: "status", label: "Statut", type: "select", options: "customerStatus", required: true, default: "client" },
    { key: "segment", label: "Segment" },
    { key: "contact_name", label: "Contact" },
    { key: "email", label: "E-mail", type: "email" },
    { key: "phone", label: "Téléphone", type: "tel" },
    { key: "city", label: "Ville" },
    { key: "address", label: "Adresse", full: true },
    { key: "payment_terms_days", label: "Délai de paiement (jours)", type: "number", min: 0, max: 180, default: 30, required: true },
    { key: "credit_limit", label: "Encours autorisé (MAD)", type: "number", min: 0, default: 0 },
    { key: "source", label: "Origine du contact" },
    { key: "notes", label: "Notes", type: "textarea" },
  ];

  function customerDetail(row) {
    ERP.drawer({
      title: row.name, subtitle: `${row.code} · ${row.city || ""}`, badge: ERP.badge(row.status),
      actions: [ERP.can("ventes", "write") && { label: "Nouveau devis", icon: "plus", kind: "primary", run: (close) => { close(); ERP.go("#/ventes/devis?client=" + row.id); } }],
      tabs: [
        { label: "Fiche", render: (el) => { el.innerHTML = `<div class="card card-body">${ERP.props([
          ["Contact", ERP.esc(row.contact_name)], ["E-mail", ERP.esc(row.email)], ["Téléphone", ERP.esc(row.phone)],
          ["Adresse", ERP.esc([row.address, row.city, row.country].filter(Boolean).join(", "))], ["Segment", ERP.esc(row.segment)],
          ["Délai de paiement", row.payment_terms_days + " jours"], ["Encours autorisé", F.money(row.credit_limit)], ["Notes", ERP.esc(row.notes)],
        ])}</div>`; } },
        { label: "Commandes", render: (el) => ERP.subList(el, {
          table: "sales_orders", select: "id, number, order_date, status, total_ht", fixedFilters: [{ col: "customer_id", val: row.id }],
          defaultSort: { key: "order_date", asc: false }, module: "ventes",
          columns: [{ key: "number", label: "N°", type: "main" }, { key: "order_date", label: "Date", type: "date" }, { key: "status", label: "Statut", type: "status" }, { key: "total_ht", label: "Total HT", type: "money" }],
        }) },
        { label: "Suivi client", render: (el) => ERP.subList(el, interactionsCfg({ fixed: row.id })) },
        ERP.can("finance") && { label: "Factures", render: (el) => ERP.subList(el, {
          table: "v_invoices", fixedFilters: [{ col: "customer_id", val: row.id }], defaultSort: { key: "invoice_date", asc: false },
          columns: [{ key: "number", label: "N°", type: "main" }, { key: "invoice_date", label: "Date", type: "date" }, { key: "due_date", label: "Échéance", type: "date" },
            { key: "amount_ttc", label: "TTC", type: "money" }, { key: "amount_due", label: "Reste dû", type: "money" }, { key: "status", label: "Statut", type: "status" }],
        }) },
      ].filter(Boolean),
    });
  }

  function customersPage(prospects) {
    return (ctx) => ERP.crud(ctx.body, {
      title: prospects ? "Prospects" : "Clients", itemLabel: prospects ? "prospect" : "client",
      table: "customers", module: "ventes", openId: ctx.params.open,
      fixedFilters: prospects ? [{ col: "status", val: "prospect" }] : [{ col: "status", op: "neq", val: "prospect" }],
      searchCols: ["name", "code", "city", "contact_name"],
      filters: prospects ? [] : [{ key: "status", label: "Statut", options: [{ value: "client", label: "Client" }, { value: "inactif", label: "Inactif" }] }],
      defaultSort: { key: "name", asc: true },
      columns: [
        { key: "name", label: "Raison sociale", type: "main", sub: (r) => r.code },
        { key: "segment", label: "Segment" }, { key: "city", label: "Ville" }, { key: "contact_name", label: "Contact" },
        { key: "phone", label: "Téléphone" }, { key: "payment_terms_days", label: "Délai (j)", type: "num" },
        { key: "status", label: "Statut", type: "status" },
      ],
      fields: customerFields, defaults: () => ({ status: prospects ? "prospect" : "client" }),
      create: true, edit: true, remove: true, detail: customerDetail,
      rowActions: prospects ? [{ label: "Convertir en client", icon: "check", primary: true, run: async (r, c) => {
        await ERP.db.update("customers", r.id, { status: "client" }); ERP.toast(`${r.name} est maintenant client`); c.reload();
      } }] : [],
    });
  }

  // ---------------------------------------------------------------
  // Devis et commandes
  // ---------------------------------------------------------------
  const soFields = (mode) => [
    { key: "customer_id", label: "Client", type: "fk", lookup: "customers", required: true, full: true, readonly: mode === "edit" },
    { key: "order_date", label: "Date", type: "date", required: true, default: ERP.today },
    { key: "requested_date", label: "Date de livraison souhaitée", type: "date", default: () => ERP.addDays(ERP.today(), 14),
      validate: (v, a) => (v && a.order_date && v < a.order_date ? "Doit être après la date de commande" : "") },
    { key: "valid_until", label: "Validité du devis", type: "date", default: () => ERP.addDays(ERP.today(), 30) },
    { key: "notes", label: "Notes", type: "textarea" },
  ];

  // Met à jour le total affiché dans l'en-tête de la fiche après une modification de ligne
  async function refreshHeader(so) {
    const fresh = await ERP.db.get("sales_orders", so.id, SO_SELECT);
    const sub = document.querySelector(".drawer .page-sub");
    if (sub) sub.innerHTML = `${ERP.esc(fresh.customers?.name)} · ${F.date(fresh.order_date)} · Total HT <strong>${F.money(fresh.total_ht)}</strong>`;
    Object.assign(so, fresh);
  }

  const itemsTab = (so) => (el) => ERP.subList(el, {
    onSaved: () => refreshHeader(so),
    table: "sales_order_items", select: "*, products(reference, designation, unit)", module: "ventes",
    fixedFilters: [{ col: "sales_order_id", val: so.id }], defaultSort: { key: "id", asc: true }, pageSize: 50,
    itemLabel: "ligne", createLabel: "Ajouter une ligne",
    columns: [ERP.COL.product(), { key: "quantity", label: "Quantité", type: "qty" }, { key: "unit_price", label: "Prix unitaire", type: "money" },
      { key: "discount_pct", label: "Remise", type: "pct" }, { key: "delivered_qty", label: "Livré", type: "qty" }, { key: "line_total", label: "Total HT", type: "money" }],
    fields: [
      { key: "product_id", label: "Article", type: "fk", required: true, full: true,
        lookup: { ...ERP.LOOKUPS.products, filters: [{ col: "type", val: "produit_fini" }, { col: "active", val: true }] } },
      { key: "quantity", label: "Quantité", type: "number", min: 0.001, required: true },
      { key: "unit_price", label: "Prix unitaire HT (vide = prix catalogue)", type: "number", min: 0 },
      { key: "discount_pct", label: "Remise (%)", type: "number", min: 0, max: 100, default: 0 },
    ],
    create: so.status === "devis", edit: so.status === "devis", remove: so.status === "devis",
  });

  function soDetail(row, ctx) {
    const isQuote = row.status === "devis";
    // fn renvoie false si l'utilisateur annule ; sinon la fiche se ferme et la liste se recharge
    const done = (close) => () => { close(); ctx && ctx.reload(); };
    const act = (label, icon, kind, fn) => ({ label, icon, kind, run: async (close) => {
      try { if ((await fn(done(close))) !== false) done(close)(); } catch (e) { ERP.handleError(e); } } });
    const actions = [];
    if (ERP.can("ventes", "write")) {
      if (isQuote) {
        actions.push(act("Confirmer la commande", "check", "primary", () => confirmOrder(row)));
        actions.push(act("Marquer comme perdu", "x", "", () => ERP.setStatus("sales_orders", row, "perdue", { confirm: "Marquer ce devis comme perdu ?" })));
      }
      if (["prete", "confirmee", "en_production"].includes(row.status)) actions.push({ label: "Livrer", icon: "truck", kind: "primary", run: (close) => deliver(row, done(close)) });
    }
    if (row.status === "livree" && ERP.canAny(["ventes", "finance"], "write")) actions.push(act("Facturer", "file", "primary", () => invoice(row)));
    actions.push({ label: "Imprimer", icon: "file", run: () => printOrder(row) });

    ERP.drawer({
      title: (isQuote ? "Devis " : "Commande ") + row.number,
      subtitle: `${ERP.esc(row.customers?.name)} · ${F.date(row.order_date)} · Total HT <strong>${F.money(row.total_ht)}</strong>`,
      badge: ERP.badge(row.status), actions,
      tabs: [
        { label: "Lignes", render: itemsTab(row) },
        { label: "Informations", render: (el) => { el.innerHTML = `<div class="card card-body">${ERP.props([
          ["Client", ERP.esc(row.customers?.name)], ["Date", F.date(row.order_date)], ["Livraison souhaitée", F.date(row.requested_date)],
          ["Validité du devis", F.date(row.valid_until)], ["Confirmée le", F.datetime(row.confirmed_at)], ["Livrée le", F.datetime(row.delivered_at)],
          ["Total HT", F.money(row.total_ht)], ["Notes", ERP.esc(row.notes)]])}</div>`; } },
        !isQuote && ERP.can("production") && { label: "Production", render: (el) => ERP.subList(el, {
          table: "production_orders", select: "id, number, status, quantity_planned, quantity_produced, planned_end, products(reference, designation)",
          fixedFilters: [{ col: "sales_order_id", val: row.id }], defaultSort: { key: "id", asc: true },
          columns: [{ key: "number", label: "OF", type: "main" }, ERP.COL.product(), { key: "quantity_planned", label: "Planifié", type: "qty" },
            { key: "quantity_produced", label: "Produit", type: "qty" }, { key: "planned_end", label: "Fin prévue", type: "date" }, { key: "status", label: "Statut", type: "status" }],
          emptyText: "Aucun OF : la commande a été servie depuis le stock",
        }) },
        !isQuote && { label: "Livraisons", render: (el) => ERP.subList(el, deliveriesCfg([{ col: "sales_order_id", val: row.id }])) },
      ].filter(Boolean),
    });
  }

  async function confirmOrder(row) {
    if (!(await ERP.confirm(`Confirmer le devis <strong>${row.number}</strong> ? Le stock disponible sera vérifié et les ordres de fabrication nécessaires seront créés.`))) return false;
    const r = await ERP.run("confirm_sales_order", { p_so_id: row.id });
    const n = (r.production_orders || []).length;
    ERP.toast(n ? `${n} ordre(s) de fabrication créé(s) pour les quantités manquantes` : "Stock suffisant : commande prête à livrer", "success", "Commande confirmée");
  }
  async function deliver(row, onDone) {
    const whs = await ERP.db.options("warehouses", { ...ERP.LOOKUPS.warehouses, filters: [{ col: "type", val: "produits_finis" }] });
    ERP.form.open({
      title: "Livrer la commande " + row.number, submitLabel: "Valider la livraison",
      intro: "Toutes les quantités restant à livrer sortent du stock produits finis. L'opération est refusée si le stock est insuffisant.",
      fields: [
        { key: "wh", label: "Entrepôt d'expédition", type: "select", options: whs, required: true, default: whs[0]?.value },
        { key: "carrier", label: "Transporteur" },
      ],
      onSubmit: async (v) => {
        await ERP.run("deliver_sales_order", { p_so_id: row.id, p_warehouse_id: Number(v.wh), p_carrier: v.carrier }, "Livraison enregistrée, stock mis à jour");
        onDone && onDone();
      },
    });
  }
  async function invoice(row) {
    const id = await ERP.run("invoice_sales_order", { p_so_id: row.id });
    ERP.toast("Facture créée et transmise à la finance", "success");
    if (ERP.can("finance")) ERP.go("#/finance/clients?open=" + id);
  }

  function printOrder(row) {
    ERP.db.all("sales_order_items", { select: "*, products(reference, designation, unit)", filters: [{ col: "sales_order_id", val: row.id }], order: "id", asc: true }).then((items) => {
      const w = window.open("", "_blank");
      w.document.write(`<html><head><title>${row.number}</title><style>body{font-family:Arial,sans-serif;padding:32px;color:#111}table{width:100%;border-collapse:collapse;margin-top:20px}th,td{border-bottom:1px solid #ddd;padding:8px;text-align:left}td.n,th.n{text-align:right}h1{color:#0B1F3A}</style></head><body>
        <h1>${row.status === "devis" ? "Devis" : "Commande"} ${row.number}</h1>
        <p><strong>${ERP.esc(row.customers?.name)}</strong><br>Date : ${F.date(row.order_date)}${row.valid_until && row.status === "devis" ? " · Valable jusqu'au " + F.date(row.valid_until) : ""}</p>
        <table><thead><tr><th>Article</th><th class="n">Qté</th><th class="n">PU HT</th><th class="n">Remise</th><th class="n">Total HT</th></tr></thead><tbody>
        ${items.map((i) => `<tr><td>${ERP.esc(i.products.reference)} — ${ERP.esc(i.products.designation)}</td><td class="n">${F.qty(i.quantity)}</td><td class="n">${F.money(i.unit_price)}</td><td class="n">${F.pct(i.discount_pct, 0)}</td><td class="n">${F.money(i.line_total)}</td></tr>`).join("")}
        </tbody></table><p style="text-align:right;font-size:18px"><strong>Total HT : ${F.money(row.total_ht)}</strong><br>TVA 20 % : ${F.money(row.total_ht * 0.2)}<br><strong>Total TTC : ${F.money(row.total_ht * 1.2)}</strong></p>
        <p style="color:#666;font-size:12px;margin-top:40px">Smart Armiky ERP — document généré le ${F.datetime(new Date())}</p></body></html>`);
      w.document.close(); w.focus(); w.print();
    }).catch((e) => ERP.handleError(e));
  }

  function ordersPage(quotes) {
    return (ctx) => {
      const c = ERP.crud(ctx.body, {
        title: quotes ? "Devis" : "Commandes clients", itemLabel: quotes ? "devis" : "commande",
        table: "sales_orders", select: SO_SELECT, module: "ventes", openId: ctx.params.open,
        fixedFilters: quotes ? [{ col: "status", op: "in", val: ["devis", "perdue"] }] : [{ col: "status", op: "notin", val: ["devis", "perdue"] }],
        searchCols: ["number", "notes"],
        filters: [
          { key: "status", label: "Statut", options: ERP.ENUMS.soStatus.filter((o) => quotes ? ["devis", "perdue"].includes(o.value) : !["devis", "perdue"].includes(o.value)) },
          { key: "customer_id", label: "Client", lookup: "customers" },
        ],
        defaultSort: { key: "order_date", asc: false },
        columns: [
          { key: "number", label: "N°", type: "main", sub: (r) => r.customers?.name },
          { key: "order_date", label: "Date", type: "date" },
          { key: "requested_date", label: "Livraison souhaitée", type: "date" },
          { key: "total_ht", label: "Total HT", type: "money" },
          { key: "status", label: "Statut", type: "status" },
        ],
        fields: soFields, create: quotes, createLabel: "Nouveau devis",
        edit: (r) => r.status === "devis", remove: (r) => r.status === "devis",
        detail: soDetail,
        onSaved: (saved, mode, cx) => { if (mode === "create") ERP.db.get("sales_orders", saved.id, SO_SELECT).then((r) => soDetail(r, cx)); },
        rowActions: quotes
          ? [{ label: "Confirmer", icon: "check", primary: true, when: (r) => r.status === "devis", run: async (r, cx) => { if ((await confirmOrder(r)) !== false) cx.reload(); } }]
          : [
            { label: "Livrer", icon: "truck", primary: true, when: (r) => ["prete", "confirmee", "en_production"].includes(r.status), run: (r, cx) => deliver(r, () => cx.reload()) },
            { label: "Facturer", icon: "file", primary: true, module: "ventes", when: (r) => r.status === "livree", run: async (r, cx) => { await invoice(r); cx.reload(); } },
          ],
      });
      // Lien « Nouveau devis » depuis la fiche client
      if (quotes && ctx.params.client) setTimeout(() => c.openCreate({ customer_id: Number(ctx.params.client) }), 300);
    };
  }

  // ---------------------------------------------------------------
  // Livraisons et CRM
  // ---------------------------------------------------------------
  const deliveriesCfg = (fixed = []) => ({
    title: "Livraisons", table: "deliveries", module: "ventes",
    select: "*, sales_orders(number, customers(name)), warehouses(code)", fixedFilters: fixed,
    searchCols: ["number", "carrier", "tracking_number"], defaultSort: { key: "delivery_date", asc: false },
    filters: fixed.length ? [] : [{ key: "status", label: "Statut", options: "deliveryStatus" }],
    columns: [
      { key: "number", label: "Bon de livraison", type: "main", sub: (r) => r.sales_orders?.customers?.name },
      { key: "sales_orders.number", label: "Commande", render: (r) => ERP.esc(r.sales_orders?.number) },
      { key: "delivery_date", label: "Date", type: "date" }, { key: "warehouses.code", label: "Entrepôt" },
      { key: "carrier", label: "Transporteur" }, { key: "tracking_number", label: "Suivi" }, { key: "status", label: "Statut", type: "status" },
    ],
    fields: [
      { key: "status", label: "Statut", type: "select", options: "deliveryStatus", required: true },
      { key: "carrier", label: "Transporteur" }, { key: "tracking_number", label: "N° de suivi" }, { key: "notes", label: "Notes", type: "textarea" },
    ],
    create: false, edit: true,
  });

  const interactionsCfg = ({ fixed } = {}) => ({
    title: "Suivi de la relation client", itemLabel: "échange", table: "customer_interactions", module: "ventes",
    select: "*, customers(name), profiles(full_name, username)",
    fixedFilters: fixed ? [{ col: "customer_id", val: fixed }] : [],
    searchCols: ["subject", "notes", "next_action"], defaultSort: { key: "interaction_date", asc: false },
    filters: fixed ? [] : [{ key: "type", label: "Type", options: "interactionType" }, { key: "customer_id", label: "Client", lookup: "customers" }],
    columns: [
      { key: "interaction_date", label: "Date", type: "date" },
      !fixed && { key: "customers.name", label: "Client", render: (r) => ERP.esc(r.customers?.name) },
      { key: "type", label: "Type", type: "enum", enum: "interactionType" },
      { key: "subject", label: "Objet", type: "main" },
      { key: "satisfaction", label: "Satisfaction", render: (r) => r.satisfaction ? "★".repeat(r.satisfaction) + '<span class="muted">' + "★".repeat(5 - r.satisfaction) + "</span>" : "—" },
      { key: "next_action_date", label: "Prochaine action", render: (r) => r.next_action ? `${ERP.esc(r.next_action)}<div class="cell-sub">${F.date(r.next_action_date)}</div>` : "—" },
    ].filter(Boolean),
    fields: [
      !fixed && { key: "customer_id", label: "Client", type: "fk", lookup: "customers", required: true, full: true },
      { key: "interaction_date", label: "Date", type: "date", required: true, default: ERP.today },
      { key: "type", label: "Type", type: "select", options: "interactionType", required: true },
      { key: "subject", label: "Objet", required: true, full: true },
      { key: "notes", label: "Compte rendu", type: "textarea" },
      { key: "satisfaction", label: "Satisfaction (1 à 5)", type: "number", min: 1, max: 5, step: 1 },
      { key: "next_action_date", label: "Date de la prochaine action", type: "date" },
      { key: "next_action", label: "Prochaine action", full: true },
    ].filter(Boolean),
    create: true, edit: true, remove: true,
  });

  ERP.registerModule({
    id: "ventes", label: "Ventes et CRM", icon: "ventes", perm: "ventes", section: "operations",
    pages: [
      { id: "tableau", label: "Vue d'ensemble", title: "Ventes — vue d'ensemble", render: dashboard },
      { id: "devis", label: "Devis", subtitle: "Création des devis et transformation en commandes", render: ordersPage(true) },
      { id: "commandes", label: "Commandes clients", subtitle: "Suivi des commandes, livraisons et facturation", render: ordersPage(false) },
      { id: "livraisons", label: "Livraisons", render: (ctx) => ERP.crud(ctx.body, { ...deliveriesCfg(), openId: ctx.params.open }) },
      { id: "clients", label: "Clients", render: customersPage(false) },
      { id: "prospects", label: "Prospects", render: customersPage(true) },
      { id: "crm", label: "Suivi client", title: "Suivi de la relation client", render: (ctx) => ERP.crud(ctx.body, interactionsCfg()) },
    ],
  });

  ERP.ventes = { soDetail };
})();

// ===== Module 1 : Finance et comptabilité =====
(function () {
  const F = ERP.fmt;

  async function dashboard(ctx) {
    const k = await ERP.kpi("finance");
    ctx.body.innerHTML = ERP.kpiCards([
      { label: "Chiffre d'affaires", value: F.compactMoney(k.chiffre_affaires), hint: "Factures clients HT depuis janvier" },
      { label: "Dépenses totales", value: F.compactMoney(k.depenses_totales), hint: "Achats + frais généraux + salaires" },
      { label: "Résultat", value: F.compactMoney(k.resultat), tone: k.resultat >= 0 ? "success" : "danger", hint: "CA − dépenses (vue de gestion)" },
      { label: "Factures impayées", value: F.num(k.factures_impayees), hint: `${F.compactMoney(k.montant_impaye)} · ${k.factures_en_retard} en retard`, tone: k.factures_en_retard ? "warning" : "success", href: "#/finance/clients" },
      { label: "Trésorerie", value: F.compactMoney(k.tresorerie), hint: "Soldes d'ouverture + encaissements − décaissements", tone: k.tresorerie >= 0 ? "info" : "danger", href: "#/finance/tresorerie" },
    ]) + `<div class="grid grid-2">
      <div class="card"><div class="card-head"><h3>Évolution mensuelle des dépenses</h3><span class="hint">Achats fournisseurs et frais généraux</span></div><div class="card-body" id="f-dep"></div></div>
      <div class="card"><div class="card-head"><h3>Comptabilité analytique</h3><span class="hint">Budget annuel et réalisé par centre de coût</span></div><div class="card-body flush" id="f-ana"></div></div>
    </div>`;
    const m = k.depenses_mensuelles || [];
    ERP.chart.bar(ctx.body.querySelector("#f-dep"), { labels: m.map((x) => F.month(x.mois)), series: [
      { name: "Achats", values: m.map((x) => x.achats) }, { name: "Frais généraux", values: m.map((x) => x.frais) }], format: (v) => F.money(v, 0) });
    ctx.body.querySelector("#f-ana").appendChild(analyticTable(k.analytique || []));
  }

  const analyticTable = (rows) => ERP.simpleTable([
    { key: "code", label: "Centre", type: "main", sub: (r) => r.centre },
    { key: "budget", label: "Budget", type: "money", digits: 0 },
    { key: "realise", label: "Réalisé", type: "money", digits: 0 },
    { key: "conso", label: "Consommation", render: (r) => r.budget ? ERP.progress(r.realise / r.budget * 100, r.realise > r.budget ? "danger" : r.realise > r.budget * 0.85 ? "warning" : "success") : '<span class="muted">pas de budget</span>' },
    { key: "ecart", label: "Écart", render: (r) => `<span style="color:${r.budget - r.realise < 0 ? "var(--danger)" : "inherit"}">${F.money(r.budget - r.realise, 0)}</span>`, align: "right" },
  ], rows, { empty: "Aucun centre de coût" });

  // ---------------------------------------------------------------
  // Factures et paiements
  // ---------------------------------------------------------------
  function addPayment(inv, onDone) {
    ERP.form.open({
      title: "Enregistrer un paiement — " + inv.number, submitLabel: "Enregistrer",
      intro: `Montant TTC : <strong>${F.money(inv.amount_ttc)}</strong> · déjà réglé : ${F.money(inv.amount_paid)} · <strong>reste dû : ${F.money(inv.amount_ttc - inv.amount_paid)}</strong>`,
      fields: [
        { key: "amount", label: "Montant (MAD)", type: "number", min: 0.01, required: true, default: Math.round((inv.amount_ttc - inv.amount_paid) * 100) / 100,
          validate: (v) => (v > inv.amount_ttc - inv.amount_paid + 0.01 ? "Supérieur au reste dû" : "") },
        { key: "payment_date", label: "Date", type: "date", required: true, default: ERP.today },
        { key: "method", label: "Mode de règlement", type: "select", options: "paymentMethod", required: true, default: "virement" },
        { key: "bank_account_id", label: "Compte bancaire", type: "fk", lookup: "bank_accounts" },
        { key: "reference", label: "Référence (n° de chèque, virement…)", full: true },
      ],
      onSubmit: async (v) => {
        await ERP.db.insert("payments", { ...v, invoice_id: inv.id });
        ERP.toast("Paiement enregistré, statut de la facture mis à jour");
        onDone && onDone();
      },
    });
  }

  function invoiceDetail(row, ctx) {
    const can = ERP.can("finance", "write");
    const reload = (close) => () => { close(); ctx && ctx.reload(); };
    const open = ["emise", "partiellement_payee"].includes(row.status);
    ERP.drawer({
      title: `Facture ${row.type === "client" ? "client" : "fournisseur"} ${row.number}`, badge: ERP.badge(row.status) + (row.is_overdue ? ' <span class="badge danger">En retard</span>' : ""),
      subtitle: `${ERP.esc(row.partner_name)} · émise le ${F.date(row.invoice_date)} · échéance ${F.date(row.due_date)}`,
      actions: can ? [
        row.status === "brouillon" && { label: "Émettre", icon: "send", kind: "primary", run: async (close) => { await ERP.setStatus("invoices", row, "emise"); reload(close)(); } },
        open && { label: "Enregistrer un paiement", icon: "money", kind: "primary", run: (close) => addPayment(row, reload(close)) },
        ["brouillon", "emise"].includes(row.status) && Number(row.amount_paid) === 0 && { label: "Annuler la facture", icon: "x", run: async (close) => {
          if (await ERP.setStatus("invoices", row, "annulee", { confirm: "Annuler cette facture ? Elle restera dans l'historique." })) reload(close)(); } },
        { label: "Imprimer", icon: "file", run: () => printInvoice(row) },
      ] : [{ label: "Imprimer", icon: "file", run: () => printInvoice(row) }],
      tabs: [
        { label: "Lignes", render: (el) => {
          el.insertAdjacentHTML("beforeend", `${ERP.kpiCards([{ label: "Montant HT", value: F.money(row.amount_ht) }, { label: `TVA ${F.num(row.tax_rate, 0)} %`, value: F.money(row.amount_tva) },
            { label: "Montant TTC", value: F.money(row.amount_ttc) }, { label: "Reste dû", value: F.money(row.amount_due), tone: row.amount_due > 0 ? "warning" : "success" }])}<div></div>`);
          ERP.subList(el.lastElementChild, {
            table: "invoice_items", select: "*, products(reference)", module: "finance", fixedFilters: [{ col: "invoice_id", val: row.id }], defaultSort: { key: "id", asc: true }, pageSize: 50,
            itemLabel: "ligne", createLabel: "Ajouter une ligne",
            columns: [{ key: "description", label: "Désignation", type: "main" }, { key: "quantity", label: "Quantité", type: "qty" }, { key: "unit_price", label: "PU HT", type: "money" }, { key: "line_total", label: "Total HT", type: "money" }],
            fields: [{ key: "product_id", label: "Article (facultatif)", type: "fk", lookup: "products", full: true },
              { key: "description", label: "Désignation", required: true, full: true },
              { key: "quantity", label: "Quantité", type: "number", min: 0.001, required: true, default: 1 }, { key: "unit_price", label: "Prix unitaire HT", type: "number", min: 0, required: true }],
            create: row.status === "brouillon", edit: row.status === "brouillon", remove: row.status === "brouillon",
          });
        } },
        { label: "Paiements", render: (el) => ERP.subList(el, paymentsCfg([{ col: "invoice_id", val: row.id }])) },
        { label: "Informations", render: (el) => { el.innerHTML = `<div class="card card-body">${ERP.props([
          ["Tiers", ERP.esc(row.partner_name)], ["N° fournisseur", ERP.esc(row.supplier_ref)], ["Date", F.date(row.invoice_date)], ["Échéance", F.date(row.due_date)],
          ["Retard", row.days_overdue ? row.days_overdue + " jours" : "—"], ["Notes", ERP.esc(row.notes)]])}</div>`; } },
      ],
    });
  }

  async function printInvoice(row) {
    const items = await ERP.db.all("invoice_items", { filters: [{ col: "invoice_id", val: row.id }], order: "id", asc: true });
    const w = window.open("", "_blank");
    w.document.write(`<html><head><title>${row.number}</title><style>body{font-family:Arial,sans-serif;padding:32px;color:#111}table{width:100%;border-collapse:collapse;margin-top:20px}th,td{border-bottom:1px solid #ddd;padding:8px;text-align:left}.n{text-align:right}h1{color:#0B1F3A}</style></head><body>
      <h1>Facture ${row.number}</h1><p><strong>${ERP.esc(row.partner_name)}</strong><br>Date : ${F.date(row.invoice_date)} · Échéance : ${F.date(row.due_date)}</p>
      <table><thead><tr><th>Désignation</th><th class="n">Qté</th><th class="n">PU HT</th><th class="n">Total HT</th></tr></thead><tbody>
      ${items.map((i) => `<tr><td>${ERP.esc(i.description)}</td><td class="n">${F.qty(i.quantity)}</td><td class="n">${F.money(i.unit_price)}</td><td class="n">${F.money(i.line_total)}</td></tr>`).join("")}</tbody></table>
      <p class="n" style="font-size:16px">Total HT : ${F.money(row.amount_ht)}<br>TVA ${F.num(row.tax_rate, 0)} % : ${F.money(row.amount_tva)}<br><strong>Total TTC : ${F.money(row.amount_ttc)}</strong></p></body></html>`);
    w.document.close(); w.focus(); w.print();
  }

  const invoicesPage = (type) => (ctx) => ERP.crud(ctx.body, {
    title: type === "client" ? "Factures clients" : "Factures fournisseurs", itemLabel: "facture",
    table: "invoices", view: "v_invoices", module: "finance", openId: ctx.params.open,
    fixedFilters: [{ col: "type", val: type }], searchCols: ["number", "partner_name", "supplier_ref"], defaultSort: { key: "invoice_date", asc: false },
    filters: [{ key: "status", label: "Statut", options: "invoiceStatus" },
      { key: "overdue", label: "Échéance", options: [{ value: "1", label: "En retard" }], apply: () => ({ col: "is_overdue", val: true }) },
      { key: type === "client" ? "customer_id" : "supplier_id", label: type === "client" ? "Client" : "Fournisseur", lookup: type === "client" ? "customers" : "suppliers" }],
    columns: [
      { key: "number", label: "N°", type: "main", sub: (r) => r.partner_name },
      type === "fournisseur" && { key: "supplier_ref", label: "Réf. fournisseur" },
      { key: "invoice_date", label: "Date", type: "date" },
      { key: "due_date", label: "Échéance", render: (r) => r.is_overdue ? `<span class="badge danger plain">${F.date(r.due_date)} · ${r.days_overdue} j</span>` : F.date(r.due_date) },
      { key: "amount_ht", label: "HT", type: "money" }, { key: "amount_ttc", label: "TTC", type: "money" },
      { key: "amount_due", label: "Reste dû", type: "money" },
      { key: "status", label: "Statut", type: "status" },
    ].filter(Boolean),
    fields: (mode) => [
      type === "client"
        ? { key: "customer_id", label: "Client", type: "fk", lookup: "customers", required: true, full: true, readonly: mode === "edit" }
        : { key: "supplier_id", label: "Fournisseur", type: "fk", lookup: "suppliers", required: true, full: true, readonly: mode === "edit" },
      type === "fournisseur" && { key: "supplier_ref", label: "N° de facture du fournisseur", required: true },
      { key: "invoice_date", label: "Date", type: "date", required: true, default: ERP.today },
      { key: "due_date", label: "Échéance", type: "date", required: true, default: () => ERP.addDays(ERP.today(), 30), validate: (v, a) => (v < a.invoice_date ? "Doit être après la date de facture" : "") },
      { key: "tax_rate", label: "Taux de TVA (%)", type: "number", min: 0, max: 100, default: 20, required: true },
      { key: "cost_center_id", label: "Centre de coût", type: "fk", lookup: "cost_centers" },
      { key: "notes", label: "Notes", type: "textarea" },
    ].filter(Boolean),
    formIntro: "La facture est créée en brouillon : ajoutez ses lignes puis émettez-la. Les factures issues des commandes sont générées automatiquement.",
    transform: (v, row, mode) => ({ ...v, type, ...(mode === "create" ? { status: "brouillon" } : {}) }),
    create: true, edit: (r) => r.status === "brouillon", remove: (r) => r.status === "brouillon",
    detail: invoiceDetail,
    onSaved: (s, mode, c) => { if (mode === "create") ERP.db.get("v_invoices", s.id).then((r) => invoiceDetail(r, c)); },
    rowActions: [{ label: "Paiement", icon: "money", primary: true, when: (r) => ["emise", "partiellement_payee"].includes(r.status), run: (r, c) => addPayment(r, c.reload) }],
    toolbar: type === "fournisseur" ? [{ label: "Depuis une commande reçue", icon: "inbox", run: async (c) => {
      const [pos, invs] = await Promise.all([
        ERP.db.all("purchase_orders", { select: "id, number, received_date, total_amount, suppliers(name)", filters: [{ col: "status", op: "in", val: ["recue", "partielle"] }], order: "received_date", asc: false, from: 0, to: 199 }),
        ERP.db.all("invoices", { select: "purchase_order_id", filters: [{ col: "type", val: "fournisseur" }, { col: "status", op: "neq", val: "annulee" }], from: 0, to: 4999 }),
      ]);
      const done = new Set(invs.map((i) => i.purchase_order_id));
      const todo = pos.filter((p) => !done.has(p.id));
      if (!todo.length) return ERP.toast("Toutes les commandes reçues sont déjà facturées", "warning");
      ERP.form.open({
        title: "Facture depuis une commande reçue", submitLabel: "Créer la facture",
        fields: [{ key: "po", label: "Commande", type: "select", required: true, full: true, options: todo.map((p) => ({ value: p.id, label: `${p.number} — ${p.suppliers?.name} — ${F.money(p.total_amount)}` })) },
          { key: "ref", label: "N° de facture du fournisseur", required: true, full: true }],
        onSubmit: async (v) => { const id = await ERP.run("invoice_purchase_order", { p_po_id: Number(v.po), p_supplier_ref: v.ref }, "Facture fournisseur créée"); c.reload(); ERP.db.get("v_invoices", id).then((r) => invoiceDetail(r, c)); },
      });
    } }] : [],
  });

  const paymentsCfg = (fixed = []) => ({
    title: "Paiements", table: "payments", select: "*, invoices(number, type), bank_accounts(name)", module: "finance",
    fixedFilters: fixed, searchCols: fixed.length ? [] : ["number", "reference"], defaultSort: { key: "payment_date", asc: false },
    filters: fixed.length ? [] : [{ key: "method", label: "Mode", options: "paymentMethod" }],
    columns: [
      { key: "number", label: "N°", type: "main" },
      !fixed.length && { key: "invoices.number", label: "Facture", render: (r) => `${ERP.esc(r.invoices?.number)} <span class="cell-sub">${r.invoices?.type === "client" ? "encaissement" : "décaissement"}</span>` },
      { key: "payment_date", label: "Date", type: "date" }, { key: "method", label: "Mode", type: "enum", enum: "paymentMethod" },
      { key: "bank_accounts.name", label: "Compte", render: (r) => ERP.esc(r.bank_accounts?.name || "—") }, { key: "reference", label: "Référence" },
      { key: "amount", label: "Montant", type: "money" },
    ].filter(Boolean),
    remove: true,
  });

  // ---------------------------------------------------------------
  // Trésorerie
  // ---------------------------------------------------------------
  async function treasury(ctx) {
    const k = await ERP.kpi("finance");
    const m = k.depenses_mensuelles || [];
    ctx.body.innerHTML = ERP.kpiCards([
      { label: "Trésorerie disponible", value: F.compactMoney(k.tresorerie), tone: k.tresorerie >= 0 ? "success" : "danger" },
      { label: "Créances clients", value: F.compactMoney(k.montant_impaye), hint: `${k.factures_impayees} facture(s) à encaisser` },
    ]) + `<div class="card" style="margin-bottom:16px"><div class="card-head"><h3>Encaissements et dépenses par mois</h3></div><div class="card-body" id="t-chart"></div></div><div id="t-banks"></div>`;
    ERP.chart.bar(ctx.body.querySelector("#t-chart"), { labels: m.map((x) => F.month(x.mois)), series: [
      { name: "Encaissements clients", values: m.map((x) => x.recettes) }, { name: "Achats + frais", values: m.map((x) => Number(x.achats) + Number(x.frais)) }], format: (v) => F.money(v, 0) });
    ERP.crud(ctx.body.querySelector("#t-banks"), {
      title: "Comptes bancaires", embedded: true, itemLabel: "compte", table: "bank_accounts", module: "finance", defaultSort: { key: "name", asc: true },
      columns: [{ key: "name", label: "Compte", type: "main", sub: (r) => r.bank_name }, { key: "opening_balance", label: "Solde d'ouverture", type: "money" },
        { key: "opening_date", label: "Au", type: "date" }, { key: "active", label: "Actif", type: "bool" }],
      fields: [{ key: "name", label: "Nom du compte", required: true }, { key: "bank_name", label: "Banque" },
        { key: "opening_balance", label: "Solde d'ouverture (MAD)", type: "number", required: true, default: 0 }, { key: "opening_date", label: "Date du solde", type: "date", required: true, default: ERP.today },
        { key: "active", label: "Actif", type: "checkbox", default: true }],
      formIntro: "Pour des raisons de sécurité, aucun numéro de compte (RIB / IBAN) n'est enregistré dans l'ERP.",
      create: true, edit: true, remove: true,
    });
  }

  // ---------------------------------------------------------------
  // Comptabilité analytique
  // ---------------------------------------------------------------
  async function analytics(ctx) {
    const k = await ERP.kpi("finance");
    ctx.body.innerHTML = `<div class="card" style="margin-bottom:16px"><div class="card-head"><h3>Budget et réalisé ${new Date().getFullYear()}</h3><span class="hint">Factures fournisseurs + dépenses imputées</span></div><div class="card-body flush" id="an"></div></div><div id="cc"></div>`;
    ctx.body.querySelector("#an").appendChild(analyticTable(k.analytique || []));
    ERP.crud(ctx.body.querySelector("#cc"), {
      title: "Centres de coût", embedded: true, itemLabel: "centre de coût", table: "cost_centers", select: "*, departments(name)", module: "finance", defaultSort: { key: "code", asc: true },
      columns: [{ key: "code", label: "Code", type: "main", sub: (r) => r.name }, { key: "departments.name", label: "Département", render: (r) => ERP.esc(r.departments?.name || "—") }, { key: "active", label: "Actif", type: "bool" }],
      fields: [{ key: "code", label: "Code", required: true }, { key: "name", label: "Nom", required: true }, { key: "department_id", label: "Département", type: "fk", lookup: "departments" }, { key: "active", label: "Actif", type: "checkbox", default: true }],
      create: true, edit: true, remove: true,
    });
  }

  ERP.registerModule({
    id: "finance", label: "Finance", icon: "finance", perm: "finance", section: "support",
    pages: [
      { id: "tableau", label: "Vue d'ensemble", title: "Finance — vue d'ensemble", render: dashboard },
      { id: "clients", label: "Factures clients", subtitle: "Facturation, échéances et encaissements", render: invoicesPage("client") },
      { id: "fournisseurs", label: "Factures fournisseurs", render: invoicesPage("fournisseur") },
      { id: "paiements", label: "Paiements", render: (ctx) => ERP.crud(ctx.body, paymentsCfg()) },
      { id: "depenses", label: "Dépenses", title: "Dépenses et frais généraux", render: (ctx) => ERP.crud(ctx.body, {
        title: "Dépenses", itemLabel: "dépense", table: "expenses", select: "*, cost_centers(code, name), suppliers(name)", module: "finance",
        searchCols: ["description"], defaultSort: { key: "expense_date", asc: false },
        filters: [{ key: "category", label: "Catégorie", options: "expenseCategory" }, { key: "cost_center_id", label: "Centre de coût", lookup: "cost_centers" }],
        columns: [{ key: "expense_date", label: "Date", type: "date" }, { key: "description", label: "Libellé", type: "main" }, { key: "category", label: "Catégorie", type: "enum", enum: "expenseCategory" },
          { key: "cost_centers.code", label: "Centre", render: (r) => ERP.esc(r.cost_centers?.code || "—") }, { key: "suppliers.name", label: "Fournisseur", render: (r) => ERP.esc(r.suppliers?.name || "—") },
          { key: "is_paid", label: "Payée", type: "bool" }, { key: "amount", label: "Montant", type: "money" }],
        fields: [{ key: "expense_date", label: "Date", type: "date", required: true, default: ERP.today }, { key: "category", label: "Catégorie", type: "select", options: "expenseCategory", required: true },
          { key: "description", label: "Libellé", required: true, full: true }, { key: "amount", label: "Montant (MAD)", type: "number", min: 0.01, required: true },
          { key: "cost_center_id", label: "Centre de coût", type: "fk", lookup: "cost_centers" }, { key: "supplier_id", label: "Fournisseur", type: "fk", lookup: "suppliers" },
          { key: "bank_account_id", label: "Compte de paiement", type: "fk", lookup: "bank_accounts" }, { key: "is_paid", label: "Déjà payée", type: "checkbox", default: true }],
        create: true, edit: true, remove: true,
      }) },
      { id: "budgets", label: "Budgets", render: (ctx) => ERP.crud(ctx.body, {
        title: "Budgets", itemLabel: "budget", table: "budgets", select: "*, cost_centers(code, name)", module: "finance", defaultSort: { key: "year", asc: false },
        filters: [{ key: "year", label: "Année", options: [0, 1, -1].map((d) => ({ value: new Date().getFullYear() + d, label: String(new Date().getFullYear() + d) })) }],
        columns: [{ key: "year", label: "Année" }, { key: "month", label: "Mois", render: (r) => r.month ? String(r.month).padStart(2, "0") : "Annuel" },
          { key: "cost_centers.code", label: "Centre de coût", render: (r) => ERP.esc(r.cost_centers ? r.cost_centers.code + " — " + r.cost_centers.name : "") }, { key: "category", label: "Catégorie" }, { key: "amount", label: "Montant", type: "money" }],
        fields: [{ key: "year", label: "Année", type: "number", min: 2000, max: 2100, step: 1, required: true, default: new Date().getFullYear() },
          { key: "month", label: "Mois (vide = annuel)", type: "number", min: 1, max: 12, step: 1 },
          { key: "cost_center_id", label: "Centre de coût", type: "fk", lookup: "cost_centers", required: true }, { key: "category", label: "Catégorie", required: true, default: "global" },
          { key: "amount", label: "Montant (MAD)", type: "number", min: 0, required: true }, { key: "notes", label: "Notes", type: "textarea" }],
        create: true, edit: true, remove: true,
      }) },
      { id: "tresorerie", label: "Trésorerie", title: "Suivi de la trésorerie", render: treasury },
      { id: "analytique", label: "Analytique", title: "Comptabilité analytique", render: analytics },
    ],
  });
})();

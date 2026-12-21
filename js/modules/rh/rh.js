// ===== Module 2 : Ressources humaines =====
(function () {
  const F = ERP.fmt;
  // employees ↔ departments a deux relations (département de l'employé, chef du département) :
  // on précise la contrainte à utiliser pour PostgREST.
  const EMP_SELECT = "*, departments:departments!employees_department_id_fkey(id, name)";
  const empLabel = (e) => (e ? `${e.first_name} ${e.last_name}` : "—");

  async function dashboard(ctx) {
    const k = await ERP.kpi("rh");
    ctx.body.innerHTML = ERP.kpiCards([
      { label: "Effectif total", value: F.num(k.effectif), hint: "Employés actifs" },
      { label: "Taux d'absentéisme", value: F.pct(k.taux_absenteisme, 2), hint: "Maladie, sans solde, absences injustifiées", tone: k.taux_absenteisme > 5 ? "danger" : k.taux_absenteisme > 3 ? "warning" : "success" },
      { label: "Congés pris", value: F.num(k.nombre_conges), hint: "Congés payés et récupérations depuis janvier" },
      { label: "Demandes à valider", value: F.num(k.conges_en_attente), tone: k.conges_en_attente ? "warning" : "success", href: "#/rh/conges" },
      { label: "Heures de formation", value: F.num(k.heures_formation) + "<small>h</small>", hint: "Formations réalisées × participants" },
    ]) + `<div class="card"><div class="card-head"><h3>Répartition des employés par département</h3></div><div class="card-body" id="rh-dep"></div></div>`;
    const dep = k.par_departement || [];
    ERP.chart.hbar(ctx.body.querySelector("#rh-dep"), { labels: dep.map((x) => x.departement), values: dep.map((x) => x.effectif), format: (v) => F.num(v) + " pers." });
  }

  // ---------------------------------------------------------------
  // Configurations réutilisées dans la fiche employé
  // ---------------------------------------------------------------
  const contractsCfg = (empId) => ({
    title: "Contrats", itemLabel: "contrat", table: "employment_contracts", select: "*, employees(first_name, last_name, matricule)", module: "rh",
    fixedFilters: empId ? [{ col: "employee_id", val: empId }] : [], defaultSort: { key: "start_date", asc: false },
    filters: empId ? [] : [{ key: "type", label: "Type", options: "contractType" }, { key: "status", label: "Statut", options: "contractStatus" }],
    columns: [
      !empId && ERP.COL.employee("employees", "Employé"),
      { key: "type", label: "Type", type: "enum", enum: "contractType" }, { key: "start_date", label: "Début", type: "date" },
      { key: "end_date", label: "Fin", render: (r) => r.end_date ? (r.status === "actif" && r.end_date < ERP.addDays(ERP.today(), 30) ? `<span class="badge warning plain">${F.date(r.end_date)}</span>` : F.date(r.end_date)) : "—" },
      { key: "base_salary", label: "Salaire brut mensuel", type: "money" }, { key: "weekly_hours", label: "H / sem.", type: "num" },
      { key: "status", label: "Statut", type: "status" },
    ].filter(Boolean),
    fields: [
      !empId && { key: "employee_id", label: "Employé", type: "fk", lookup: "employees", required: true, full: true },
      { key: "type", label: "Type de contrat", type: "select", options: "contractType", required: true, default: "CDI" },
      { key: "status", label: "Statut", type: "select", options: "contractStatus", required: true, default: "actif" },
      { key: "start_date", label: "Date de début", type: "date", required: true, default: ERP.today },
      { key: "end_date", label: "Date de fin", type: "date", showIf: (v) => v.type !== "CDI", validate: (v, a) => (a.type !== "CDI" && !v ? "Obligatoire hors CDI" : v && v < a.start_date ? "Doit être après le début" : "") },
      { key: "trial_end", label: "Fin de période d'essai", type: "date" },
      { key: "base_salary", label: "Salaire brut mensuel (MAD)", type: "number", min: 0, required: true },
      { key: "weekly_hours", label: "Heures par semaine", type: "number", min: 1, max: 60, default: 44, required: true },
      { key: "notes", label: "Notes", type: "textarea" },
    ].filter(Boolean),
    transform: (v) => ({ ...v, end_date: v.type === "CDI" ? null : v.end_date }),
    create: true, edit: true, remove: true,
  });

  const leavesCfg = (empId) => ({
    title: "Congés et absences", itemLabel: "absence", table: "leave_requests", select: "*, employees(first_name, last_name, matricule)",
    module: "rh", fixedFilters: empId ? [{ col: "employee_id", val: empId }] : [], defaultSort: { key: "start_date", asc: false },
    filters: empId ? [] : [{ key: "status", label: "Statut", options: "leaveStatus" }, { key: "type", label: "Type", options: "leaveType" }, { key: "employee_id", label: "Employé", lookup: "employees" }],
    columns: [
      !empId && ERP.COL.employee("employees", "Employé"),
      { key: "type", label: "Type", type: "enum", enum: "leaveType" }, { key: "start_date", label: "Du", type: "date" }, { key: "end_date", label: "Au", type: "date" },
      { key: "days", label: "Jours", type: "num", digits: 1 }, { key: "reason", label: "Motif" }, { key: "status", label: "Statut", type: "status" },
    ].filter(Boolean),
    fields: [
      !empId && { key: "employee_id", label: "Employé", type: "fk", lookup: "employees", required: true, full: true },
      { key: "type", label: "Type", type: "select", options: "leaveType", required: true, default: "conge_paye" },
      { key: "status", label: "Statut", type: "select", options: "leaveStatus", default: "demandee", required: true },
      { key: "start_date", label: "Du", type: "date", required: true },
      { key: "end_date", label: "Au (inclus)", type: "date", required: true, validate: (v, a) => (v && a.start_date && v < a.start_date ? "Doit être après la date de début" : "") },
      { key: "reason", label: "Motif", type: "textarea" },
    ].filter(Boolean),
    create: true, edit: (r) => r.status === "demandee", remove: (r) => r.status !== "approuvee",
    rowActions: [
      { label: "Approuver", icon: "check", primary: true, when: (r) => r.status === "demandee", run: async (r, c) => { await ERP.setStatus("leave_requests", r, "approuvee", { message: "Absence approuvée" }); c.reload(); } },
      { label: "Refuser", icon: "x", danger: true, when: (r) => r.status === "demandee", run: async (r, c) => { if (await ERP.setStatus("leave_requests", r, "refusee", { confirm: "Refuser cette demande ?" })) c.reload(); } },
    ],
  });

  const payrollCfg = (empId) => ({
    title: "Paie", itemLabel: "bulletin", table: "payrolls", select: "*, employees(first_name, last_name, matricule)", module: "rh",
    fixedFilters: empId ? [{ col: "employee_id", val: empId }] : [], defaultSort: { key: "period", asc: false }, pageSize: 30,
    filters: empId ? [] : [{ key: "status", label: "Statut", options: "payrollStatus" },
      { key: "period", label: "Mois", options: Array.from({ length: 12 }, (_, i) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - i); const v = ERP.ymd(d).slice(0, 8) + "01"; return { value: v, label: F.month(v) }; }) }],
    columns: [
      !empId && ERP.COL.employee("employees", "Employé"),
      { key: "period", label: "Mois", render: (r) => F.month(r.period) },
      { key: "gross_salary", label: "Brut", type: "money" }, { key: "bonuses", label: "Primes", type: "money" }, { key: "overtime", label: "Heures sup.", type: "money" },
      { key: "deductions", label: "Retenues", type: "money" }, { key: "net_salary", label: "Net à payer", type: "money" }, { key: "status", label: "Statut", type: "status" },
    ].filter(Boolean),
    fields: [
      !empId && { key: "employee_id", label: "Employé", type: "fk", lookup: "employees", required: true, full: true },
      { key: "period", label: "Mois (1er jour)", type: "date", required: true, validate: (v) => (v && !v.endsWith("-01") ? "Choisissez le 1er jour du mois" : "") },
      { key: "gross_salary", label: "Salaire brut", type: "number", min: 0, required: true },
      { key: "bonuses", label: "Primes", type: "number", min: 0, default: 0 }, { key: "overtime", label: "Heures supplémentaires", type: "number", min: 0, default: 0 },
      { key: "deductions", label: "Retenues (CNSS, AMO, IR…)", type: "number", min: 0, default: 0 },
      { key: "status", label: "Statut", type: "select", options: "payrollStatus", default: "brouillon", required: true },
    ].filter(Boolean),
    create: true, edit: (r) => r.status !== "paye", remove: (r) => r.status === "brouillon",
    rowActions: [
      { label: "Valider", icon: "check", primary: true, when: (r) => r.status === "brouillon", run: async (r, c) => { await ERP.setStatus("payrolls", r, "valide"); c.reload(); } },
      { label: "Marquer payé", icon: "money", primary: true, when: (r) => r.status === "valide", run: async (r, c) => { await ERP.setStatus("payrolls", r, "paye"); c.reload(); } },
    ],
    toolbar: empId ? [] : [{ label: "Générer la paie du mois", icon: "calendar", kind: "navy", run: (c) => ERP.form.open({
      title: "Générer les bulletins", submitLabel: "Générer",
      intro: "Un bulletin brouillon est créé pour chaque employé actif ayant un contrat actif. Les retenues CNSS et AMO sont pré-calculées ; l'IR est à compléter. Les bulletins existants ne sont pas modifiés.",
      fields: [{ key: "period", label: "Mois", type: "date", required: true, default: () => ERP.today().slice(0, 8) + "01" }],
      onSubmit: async (v) => { const n = await ERP.run("generate_payroll", { p_period: v.period }); ERP.toast(`${n} bulletin(s) créé(s)`); c.reload(); },
    }) }],
  });

  const trainingsDetail = (row) => ERP.drawer({
    title: row.title, subtitle: `${ERP.esc(row.provider || "")} · ${F.date(row.start_date)} · ${F.num(row.hours, 1)} h · ${F.money(row.cost)}`, badge: ERP.badge(row.status),
    tabs: [{ label: "Participants", render: (el) => ERP.subList(el, {
      table: "training_participants", select: "*, employees(first_name, last_name, matricule)", module: "rh", pageSize: 50,
      fixedFilters: [{ col: "training_id", val: row.id }], defaultSort: { key: "id", asc: true }, itemLabel: "participant", createLabel: "Inscrire",
      columns: [ERP.COL.employee("employees", "Employé"), { key: "status", label: "Statut", type: "status" }, { key: "score", label: "Note", type: "num", digits: 1 }],
      fields: [{ key: "employee_id", label: "Employé", type: "fk", lookup: "employees", required: true, full: true },
        { key: "status", label: "Statut", type: "select", options: "participantStatus", default: "inscrit", required: true }, { key: "score", label: "Note / évaluation", type: "number", min: 0, max: 100 }],
      create: true, edit: true, remove: true,
    }) }],
  });

  function employeeDetail(row) {
    ERP.drawer({
      title: empLabel(row), subtitle: `${ERP.esc(row.matricule)} · ${ERP.esc(row.job_title || "")} · ${ERP.esc(row.departments?.name || "")}`, badge: ERP.badge(row.status),
      tabs: [
        { label: "Fiche", render: (el) => { el.innerHTML = `<div class="card card-body">${ERP.props([
          ["Matricule", ERP.esc(row.matricule)], ["Poste", ERP.esc(row.job_title)], ["Département", ERP.esc(row.departments?.name)],
          ["E-mail", ERP.esc(row.email)], ["Téléphone", ERP.esc(row.phone)], ["Date d'embauche", F.date(row.hire_date)], ["Date de sortie", F.date(row.exit_date)]])}</div>`; } },
        { label: "Contrats", render: (el) => ERP.subList(el, contractsCfg(row.id)) },
        { label: "Congés et absences", render: (el) => ERP.subList(el, leavesCfg(row.id)) },
        { label: "Formations", render: (el) => ERP.subList(el, {
          table: "training_participants", select: "*, trainings(title, start_date, hours, status)", fixedFilters: [{ col: "employee_id", val: row.id }], defaultSort: { key: "id", asc: false },
          columns: [{ key: "trainings.title", label: "Formation", render: (r) => `<div class="cell-main">${ERP.esc(r.trainings?.title)}</div><div class="cell-sub">${F.date(r.trainings?.start_date)} · ${F.num(r.trainings?.hours, 1)} h</div>` },
            { key: "status", label: "Participation", type: "status" }, { key: "score", label: "Note", type: "num" }],
        }) },
        { label: "Paie", render: (el) => ERP.subList(el, payrollCfg(row.id)) },
      ],
    });
  }

  ERP.registerModule({
    id: "rh", label: "Ressources humaines", icon: "rh", perm: "rh", section: "support",
    pages: [
      { id: "tableau", label: "Vue d'ensemble", title: "Ressources humaines — vue d'ensemble", render: dashboard },
      { id: "employes", label: "Employés", render: (ctx) => ERP.crud(ctx.body, {
        title: "Employés", itemLabel: "employé", table: "employees", select: EMP_SELECT, module: "rh", openId: ctx.params.open,
        searchCols: ["last_name", "first_name", "matricule", "job_title", "email"], defaultSort: { key: "last_name", asc: true },
        filters: [{ key: "department_id", label: "Département", lookup: "departments" }, { key: "status", label: "Statut", options: "empStatus", default: "actif" }],
        columns: [{ key: "last_name", label: "Nom", type: "main", render: (r) => `<div class="cell-main">${ERP.esc(empLabel(r))}</div><div class="cell-sub">${ERP.esc(r.matricule)}</div>` },
          { key: "job_title", label: "Poste" }, { key: "departments.name", label: "Département", render: (r) => ERP.esc(r.departments?.name || "—") },
          { key: "hire_date", label: "Embauche", type: "date" }, { key: "phone", label: "Téléphone" }, { key: "status", label: "Statut", type: "status" }],
        fields: [{ key: "matricule", label: "Matricule", required: true }, { key: "status", label: "Statut", type: "select", options: "empStatus", default: "actif", required: true },
          { key: "first_name", label: "Prénom", required: true }, { key: "last_name", label: "Nom", required: true },
          { key: "email", label: "E-mail professionnel", type: "email" }, { key: "phone", label: "Téléphone", type: "tel" },
          { key: "department_id", label: "Département / service", type: "fk", lookup: "departments" }, { key: "job_title", label: "Poste" },
          { key: "hire_date", label: "Date d'embauche", type: "date" }, { key: "exit_date", label: "Date de sortie", type: "date", validate: (v, a) => (v && a.hire_date && v < a.hire_date ? "Avant la date d'embauche" : "") },
          { key: "profile_id", label: "Compte utilisateur ERP (facultatif)", type: "fk", lookup: "profiles", full: true }],
        create: true, edit: true, remove: true, detail: employeeDetail,
      }) },
      { id: "departements", label: "Départements", title: "Services et départements", render: (ctx) => ERP.crud(ctx.body, {
        title: "Départements", itemLabel: "département", table: "departments", select: "*, manager:employees!departments_manager_fkey(first_name, last_name)", module: "rh",
        defaultSort: { key: "name", asc: true }, searchCols: ["name", "code"],
        columns: [{ key: "code", label: "Code", type: "main", sub: (r) => r.name }, { key: "manager.last_name", label: "Responsable", render: (r) => ERP.esc(r.manager ? empLabel(r.manager) : "—") }],
        fields: [{ key: "code", label: "Code", required: true }, { key: "name", label: "Nom", required: true }, { key: "manager_id", label: "Responsable", type: "fk", lookup: "employees" },
          { key: "parent_id", label: "Département parent", type: "fk", lookup: "departments" }],
        create: true, edit: true, remove: true,
      }) },
      { id: "contrats", label: "Contrats", render: (ctx) => ERP.crud(ctx.body, contractsCfg()) },
      { id: "conges", label: "Congés et absences", render: (ctx) => ERP.crud(ctx.body, leavesCfg()) },
      { id: "paie", label: "Paie", title: "Gestion des salaires", render: (ctx) => ERP.crud(ctx.body, payrollCfg()) },
      { id: "formations", label: "Formations", title: "Suivi des formations", render: (ctx) => ERP.crud(ctx.body, {
        title: "Formations", itemLabel: "formation", table: "trainings", module: "rh", searchCols: ["title", "provider"], defaultSort: { key: "start_date", asc: false },
        filters: [{ key: "status", label: "Statut", options: "trainingStatus" }, { key: "category", label: "Catégorie", options: "trainingCategory" }],
        columns: [{ key: "title", label: "Formation", type: "main", sub: (r) => r.provider }, { key: "category", label: "Catégorie", type: "enum", enum: "trainingCategory" },
          { key: "start_date", label: "Début", type: "date" }, { key: "hours", label: "Durée (h)", type: "num", digits: 1 }, { key: "cost", label: "Coût", type: "money" }, { key: "status", label: "Statut", type: "status" }],
        fields: [{ key: "title", label: "Intitulé", required: true, full: true }, { key: "provider", label: "Organisme" },
          { key: "category", label: "Catégorie", type: "select", options: "trainingCategory" },
          { key: "start_date", label: "Début", type: "date", required: true }, { key: "end_date", label: "Fin", type: "date" },
          { key: "hours", label: "Durée (heures)", type: "number", min: 0.5, default: 7, required: true }, { key: "cost", label: "Coût (MAD)", type: "number", min: 0, default: 0 },
          { key: "status", label: "Statut", type: "select", options: "trainingStatus", default: "planifiee", required: true }],
        create: true, edit: true, remove: true, detail: trainingsDetail,
      }) },
    ],
  });
})();

// ===== Administration : utilisateurs, rôles et permissions, historique =====
(function () {
  const F = ERP.fmt;
  const MODULES = [
    ["finance", "Finance"], ["rh", "RH"], ["achats", "Achats"], ["stocks", "Stocks"], ["production", "Production"],
    ["ventes", "Ventes"], ["maintenance", "Maintenance"], ["qualite", "Qualité"], ["admin", "Admin"],
  ];

  // ---------------------------------------------------------------
  // Utilisateurs
  // ---------------------------------------------------------------
  const usersPage = (ctx) => {
    const roleOptions = Object.entries(ERP.roles).map(([value, label]) => ({ value, label }));
    ERP.crud(ctx.body, {
      title: "Utilisateurs", itemLabel: "utilisateur", table: "profiles", searchCols: ["username", "full_name", "email"], defaultSort: { key: "username", asc: true },
      filters: [{ key: "role", label: "Rôle", options: roleOptions }, { key: "active", label: "Statut", options: [{ value: "true", label: "Actifs" }, { value: "false", label: "Désactivés" }] }],
      columns: [
        { key: "username", label: "Utilisateur", type: "main", sub: (r) => r.full_name },
        { key: "email", label: "E-mail" },
        { key: "role", label: "Rôle", render: (r) => `<span class="badge info plain">${ERP.esc(ERP.roles[r.role] || r.role)}</span>` },
        { key: "active", label: "Actif", type: "bool" },
        { key: "created_at", label: "Créé le", type: "date" },
      ],
      fields: [
        { key: "full_name", label: "Nom complet", required: true },
        { key: "phone", label: "Téléphone", type: "tel" },
        { key: "role", label: "Rôle", type: "select", options: roleOptions, required: true },
        { key: "active", label: "Compte actif", type: "checkbox", help: "Un compte désactivé ne peut plus se connecter" },
      ],
      create: false, edit: true, remove: false,
      transform: (v, row) => {
        if (row.id === ERP.me.id && (v.role !== "admin" || !v.active)) throw new Error("Vous ne pouvez pas retirer vos propres droits d'administrateur.");
        return v;
      },
      toolbar: [{ label: "Nouvel utilisateur", icon: "plus", kind: "primary", needsWrite: false, run: (c) => ERP.form.open({
        title: "Nouvel utilisateur", submitLabel: "Créer le compte",
        intro: "Le compte est créé par la fonction serveur <code class=\"inline\">admin-users</code> (clé service_role côté serveur uniquement). L'utilisateur se connectera avec son nom d'utilisateur.",
        fields: [
          { key: "username", label: "Nom d'utilisateur", required: true, help: "Minuscules, ex. h.lahlou", validate: (v) => (v && !/^[a-z0-9._-]{3,}$/.test(v) ? "Minuscules, chiffres, . _ - (3 caractères min.)" : "") },
          { key: "full_name", label: "Nom complet", required: true },
          { key: "email", label: "E-mail", type: "email", required: true },
          { key: "role", label: "Rôle", type: "select", options: roleOptions, required: true },
          { key: "password", label: "Mot de passe provisoire", type: "password", required: true, full: true, validate: (v) => (v && v.length < 8 ? "8 caractères minimum" : "") },
        ],
        onSubmit: async (v) => {
          const { data, error } = await ERP.sb.functions.invoke("admin-users", { body: { action: "create", ...v } });
          if (error || data?.error) throw new Error(data?.error || "Fonction admin-users indisponible : déployez-la (voir README).");
          ERP.toast(`Compte ${v.username} créé`); c.reload();
        },
      }) }],
    });
  };

  // ---------------------------------------------------------------
  // Matrice des permissions
  // ---------------------------------------------------------------
  async function permissionsPage(ctx) {
    const rows = await ERP.db.all("role_permissions", { order: "role", asc: true });
    const roles = Object.keys(ERP.roles);
    const get = (role, mod) => rows.find((r) => r.role === role && r.module === mod) || {};
    ctx.body.innerHTML = `<div class="callout" style="margin-bottom:14px">Les droits sont appliqués <strong>dans la base de données</strong> (politiques RLS et fonctions métier), pas seulement dans l'interface. L'administrateur a toujours un accès complet. Les changements s'appliquent à la prochaine connexion de l'utilisateur.</div>
      <div class="card"><div class="table-wrap"><table class="data matrix"><thead><tr><th>Rôle</th>${MODULES.map(([, l]) => `<th>${l}<div class="cell-sub">lire · écrire</div></th>`).join("")}</tr></thead><tbody>
      ${roles.map((role) => `<tr><td><div class="cell-main">${ERP.esc(ERP.roles[role])}</div><div class="cell-sub">${role}</div></td>
        ${MODULES.map(([m]) => { const p = get(role, m); const dis = role === "admin" ? "disabled" : "";
          return `<td><input type="checkbox" data-role="${role}" data-mod="${m}" data-kind="can_read" ${p.can_read ? "checked" : ""} ${dis} aria-label="${role} lit ${m}">
            <input type="checkbox" data-role="${role}" data-mod="${m}" data-kind="can_write" ${p.can_write ? "checked" : ""} ${dis} aria-label="${role} écrit ${m}"></td>`; }).join("")}</tr>`).join("")}
      </tbody></table></div></div>`;
    ERP.$$("input[type=checkbox]", ctx.body).forEach((cb) => cb.addEventListener("change", async () => {
      const { role, mod, kind } = cb.dataset;
      const patch = { [kind]: cb.checked };
      // Écrire implique lire ; ne plus lire retire l'écriture
      if (kind === "can_write" && cb.checked) patch.can_read = true;
      if (kind === "can_read" && !cb.checked) patch.can_write = false;
      try {
        const { error } = await ERP.sb.from("role_permissions").update(patch).eq("role", role).eq("module", mod);
        if (error) throw error;
        Object.entries(patch).forEach(([k, v]) => { const el = ctx.body.querySelector(`[data-role="${role}"][data-mod="${mod}"][data-kind="${k}"]`); if (el) el.checked = v; });
        ERP.toast(`${ERP.roles[role]} — ${mod} mis à jour`);
      } catch (e) { cb.checked = !cb.checked; ERP.handleError(e); }
    }));
  }

  // ---------------------------------------------------------------
  // Historique des opérations
  // ---------------------------------------------------------------
  const TABLE_LABELS = {
    sales_orders: "Commandes clients", sales_order_items: "Lignes de commande", purchase_orders: "Commandes fournisseurs", purchase_order_items: "Lignes d'achat",
    purchase_requests: "Demandes d'achat", production_orders: "Ordres de fabrication", production_operations: "Opérations", products: "Articles",
    customers: "Clients", suppliers: "Fournisseurs", invoices: "Factures", payments: "Paiements", quality_inspections: "Contrôles qualité",
    non_conformities: "Non-conformités", corrective_actions: "CAPA", maintenance_orders: "Ordres de travail", machines: "Machines",
    employees: "Employés", leave_requests: "Absences", payrolls: "Paie", profiles: "Utilisateurs", employment_contracts: "Contrats",
  };
  const ACTION = { INSERT: ["Création", "success"], UPDATE: ["Modification", "info"], DELETE: ["Suppression", "danger"] };

  function diffHtml(r) {
    const o = r.old_data || {}, n = r.new_data || {};
    const keys = Array.from(new Set([...Object.keys(o), ...Object.keys(n)])).filter((k) => !["updated_at", "created_at"].includes(k));
    const changed = r.action === "UPDATE" ? keys.filter((k) => JSON.stringify(o[k]) !== JSON.stringify(n[k])) : keys;
    return `<div class="diff">${changed.map((k) => `<div><span class="k">${ERP.esc(k)} :</span> ${r.action !== "INSERT" ? `<span class="old">${ERP.esc(JSON.stringify(o[k]))}</span> ` : ""}${r.action !== "DELETE" ? `<span class="new">${ERP.esc(JSON.stringify(n[k]))}</span>` : ""}</div>`).join("") || '<span class="muted">Aucun champ modifié</span>'}</div>`;
  }

  const auditPage = (ctx) => ERP.crud(ctx.body, {
    title: "Historique des opérations", table: "audit_logs", defaultSort: { key: "created_at", asc: false }, pageSize: 30, searchCols: ["user_label", "record_id"],
    filters: [{ key: "table_name", label: "Table", options: Object.entries(TABLE_LABELS).map(([value, label]) => ({ value, label })) },
      { key: "action", label: "Action", options: Object.entries(ACTION).map(([value, [label]]) => ({ value, label })) }],
    columns: [
      { key: "created_at", label: "Date", type: "datetime" },
      { key: "user_label", label: "Utilisateur", render: (r) => ERP.esc(r.user_label || "Système") },
      { key: "action", label: "Action", render: (r) => `<span class="badge ${ACTION[r.action][1]}">${ACTION[r.action][0]}</span>` },
      { key: "table_name", label: "Donnée", render: (r) => ERP.esc(TABLE_LABELS[r.table_name] || r.table_name) },
      { key: "record", label: "Enregistrement", render: (r) => { const d = r.new_data || r.old_data || {}; return ERP.esc(d.number || d.reference || d.code || d.username || d.name || "#" + r.record_id); } },
    ],
    detail: (r) => ERP.drawer({ title: `${ACTION[r.action][0]} — ${TABLE_LABELS[r.table_name] || r.table_name}`, subtitle: `${F.datetime(r.created_at)} · ${ERP.esc(r.user_label || "Système")}`,
      tabs: [{ label: "Changements", render: (el) => { el.innerHTML = `<div class="card card-body">${diffHtml(r)}</div>`; } }] }),
  });

  ERP.registerModule({
    id: "admin", label: "Administration", icon: "admin", perm: "admin", section: "admin",
    pages: [
      { id: "utilisateurs", label: "Utilisateurs", title: "Utilisateurs et comptes", render: usersPage },
      { id: "permissions", label: "Rôles et permissions", render: permissionsPage },
      { id: "historique", label: "Historique", title: "Historique des opérations", subtitle: "Journal inaltérable de toutes les créations, modifications et suppressions", render: auditPage },
    ],
  });
})();

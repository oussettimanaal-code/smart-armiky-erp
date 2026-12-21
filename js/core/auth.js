// ===== Session, profil et permissions =====
// L'interface masque ce que l'utilisateur ne peut pas faire, mais la vraie
// protection est dans la base (RLS + fonctions SECURITY DEFINER).
(function () {
  ERP.me = null;
  ERP.perms = {};

  ERP.auth = {
    async init() {
      const { data } = await ERP.sb.auth.getSession();
      if (!data.session) { location.replace("index.html"); return null; }

      const uid = data.session.user.id;
      const [{ data: profile, error }, { data: roles }] = await Promise.all([
        ERP.sb.from("profiles").select("id, username, full_name, email, role, active").eq("id", uid).single(),
        ERP.sb.from("roles").select("code, label"),
      ]);
      if (error || !profile) {
        throw new Error("Profil introuvable. Demandez à l'administrateur de créer votre profil (table profiles).");
      }
      if (!profile.active) {
        await ERP.sb.auth.signOut();
        location.replace("index.html?inactive=1");
        return null;
      }
      ERP.me = profile;
      ERP.roles = Object.fromEntries((roles || []).map((r) => [r.code, r.label]));
      ERP.me.roleLabel = ERP.roles[profile.role] || profile.role;
      // role_permissions est lisible en entier : on garde la ligne du rôle courant
      const mine = await ERP.sb.from("role_permissions").select("module, can_read, can_write").eq("role", profile.role);
      ERP.perms = Object.fromEntries((mine.data || []).map((p) => [p.module, p]));

      // Déconnexion dans un autre onglet → retour à la connexion
      ERP.sb.auth.onAuthStateChange((evt) => { if (evt === "SIGNED_OUT") location.replace("index.html"); });
      return profile;
    },

    async logout() {
      await ERP.sb.auth.signOut();
      location.replace("index.html");
    },
  };

  // ERP.can('stocks')          → droit de lecture
  // ERP.can('stocks', 'write') → droit d'écriture
  ERP.can = function (module, mode = "read") {
    if (!ERP.me) return false;
    if (ERP.me.role === "admin") return true;
    if (!module) return true;
    const p = ERP.perms[module];
    return !!(p && (mode === "write" ? p.can_write : p.can_read));
  };
  ERP.canAny = (modules, mode) => modules.some((m) => ERP.can(m, mode));
})();

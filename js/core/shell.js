// ===== Coque de l'application : barre latérale, recherche, notifications, profil =====
(function () {
  const SECTIONS = [
    { id: "pilotage", label: "Pilotage" },
    { id: "operations", label: "Opérations" },
    { id: "support", label: "Fonctions support" },
    { id: "admin", label: "Administration" },
  ];

  const initials = (s) => (s || "?").split(/[\s.]+/).filter(Boolean).slice(0, 2).map((x) => x[0].toUpperCase()).join("");

  ERP.shell = {
    build() {
      const app = document.getElementById("app");
      const collapsed = localStorage.getItem("erp_sidebar") === "collapsed";
      app.classList.toggle("collapsed", collapsed);

      // ---- Barre latérale ----
      const nav = document.getElementById("nav");
      nav.innerHTML = SECTIONS.map((sec) => {
        const mods = ERP.visibleModules().filter((m) => m.section === sec.id);
        if (!mods.length) return "";
        return `<div class="nav-section">${sec.label}</div>` + mods.map((m) => m.pages.length > 1 ? `
          <div class="nav-group" data-mod="${m.id}">
            <a class="nav-item" href="#/${m.id}" title="${ERP.esc(m.label)}">${ERP.icon(m.icon, 19)}<span>${ERP.esc(m.label)}</span><svg class="chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18l6-6-6-6"/></svg></a>
            <div class="nav-sub">${m.pages.filter((p) => !p.hidden && (!p.perm || ERP.can(p.perm))).map((p) => `<a href="#/${m.id}/${p.id}" data-page="${p.id}">${ERP.esc(p.label)}</a>`).join("")}</div>
          </div>` : `
          <div class="nav-group" data-mod="${m.id}">
            <a class="nav-item" href="#/${m.id}" title="${ERP.esc(m.label)}">${ERP.icon(m.icon, 19)}<span>${ERP.esc(m.label)}</span></a>
          </div>`).join("");
      }).join("");

      nav.addEventListener("click", (e) => {
        const item = e.target.closest(".nav-item");
        if (item && item.parentElement.querySelector(".nav-sub") && !app.classList.contains("collapsed")) {
          const g = item.parentElement;
          if (g.classList.contains("open") && location.hash.startsWith("#/" + g.dataset.mod)) {
            e.preventDefault(); g.classList.remove("open");
          }
        }
        if (e.target.closest("a") && window.innerWidth <= 900) app.classList.remove("mobile-open");
      });

      document.getElementById("collapse").onclick = () => {
        app.classList.toggle("collapsed");
        localStorage.setItem("erp_sidebar", app.classList.contains("collapsed") ? "collapsed" : "open");
      };
      document.getElementById("menu-btn").onclick = () => app.classList.toggle("mobile-open");
      document.querySelector(".scrim").onclick = () => app.classList.remove("mobile-open");

      // ---- Profil ----
      const me = ERP.me;
      const name = me.full_name || me.username;
      document.getElementById("user-zone").innerHTML = `
        <button class="user-btn" id="user-btn" aria-haspopup="true">
          <span class="avatar">${ERP.esc(initials(name))}</span>
          <span class="user-meta"><strong>${ERP.esc(name)}</strong><span>${ERP.esc(me.roleLabel)}</span></span>
        </button>`;
      document.getElementById("user-btn").onclick = (e) => {
        e.stopPropagation();
        const zone = document.getElementById("user-zone");
        if (zone.querySelector("[data-dropdown]")) { zone.querySelector("[data-dropdown]").remove(); return; }
        ERP.$$("[data-dropdown]").forEach((d) => d.remove());
        const dd = document.createElement("div");
        dd.className = "dropdown"; dd.style.width = "260px"; dd.setAttribute("data-dropdown", "");
        dd.innerHTML = `<div class="dropdown-head"><div><strong>${ERP.esc(name)}</strong><div class="small muted">${ERP.esc(me.email)} · ${ERP.esc(me.roleLabel)}</div></div></div>
          <div class="menu-list">
            <button data-a="pwd">${ERP.icon("lock", 16)} Changer mon mot de passe</button>
            <button data-a="logout">${ERP.icon("logout", 16)} Se déconnecter</button>
          </div>`;
        dd.querySelector('[data-a="logout"]').onclick = () => ERP.auth.logout();
        dd.querySelector('[data-a="pwd"]').onclick = () => { dd.remove(); ERP.shell.changePassword(); };
        zone.appendChild(dd);
      };

      this.initSearch();
      this.initNotifications();
    },

    setActive(modId, pageId) {
      ERP.$$("#nav .nav-group").forEach((g) => {
        const on = g.dataset.mod === modId;
        g.classList.toggle("open", on);
        g.querySelector(".nav-item").classList.toggle("active", on);
        ERP.$$(".nav-sub a", g).forEach((a) => a.classList.toggle("active", on && a.dataset.page === pageId));
      });
    },

    changePassword() {
      ERP.form.open({
        title: "Changer mon mot de passe", size: "sm", submitLabel: "Mettre à jour",
        fields: [
          { key: "p1", label: "Nouveau mot de passe", type: "password", required: true, full: true,
            validate: (v) => (v && v.length < 8 ? "8 caractères minimum" : "") },
          { key: "p2", label: "Confirmation", type: "password", required: true, full: true,
            validate: (v, all) => (v !== all.p1 ? "Les deux mots de passe sont différents" : "") },
        ],
        onSubmit: async (v) => {
          const { error } = await ERP.sb.auth.updateUser({ password: v.p1 });
          if (error) throw error;
          ERP.toast("Mot de passe mis à jour");
        },
      });
    },

    // ---- Recherche globale ----
    initSearch() {
      const input = document.getElementById("global-search");
      const out = document.getElementById("search-results");
      const SOURCES = [
        { label: "Articles", table: "products", cols: ["reference", "designation"], select: "id,reference,designation", t: (r) => r.reference, s: (r) => r.designation, href: (r) => `#/stocks/articles?open=${r.id}` },
        { label: "Clients et prospects", table: "customers", cols: ["name", "code"], select: "id,code,name,status", t: (r) => r.name, s: (r) => r.code, href: (r) => `#/ventes/clients?open=${r.id}`, perm: "ventes" },
        { label: "Fournisseurs", table: "suppliers", cols: ["name", "code"], select: "id,code,name", t: (r) => r.name, s: (r) => r.code, href: (r) => `#/achats/fournisseurs?open=${r.id}` },
        { label: "Commandes clients", table: "sales_orders", cols: ["number"], select: "id,number,status", t: (r) => r.number, s: (r) => ERP.STATUS[r.status]?.label, href: (r) => `#/ventes/${r.status === "devis" ? "devis" : "commandes"}?open=${r.id}`, perm: "ventes" },
        { label: "Commandes fournisseurs", table: "purchase_orders", cols: ["number"], select: "id,number,status", t: (r) => r.number, s: (r) => ERP.STATUS[r.status]?.label, href: (r) => `#/achats/commandes?open=${r.id}`, perm: "achats" },
        { label: "Ordres de fabrication", table: "production_orders", cols: ["number"], select: "id,number,status", t: (r) => r.number, s: (r) => ERP.STATUS[r.status]?.label, href: (r) => `#/production/ordres?open=${r.id}`, perm: "production" },
        { label: "Factures", table: "invoices", cols: ["number", "supplier_ref"], select: "id,number,type,status", t: (r) => r.number, s: (r) => (r.type === "client" ? "Client" : "Fournisseur") + " · " + (ERP.STATUS[r.status]?.label || ""), href: (r) => `#/finance/${r.type === "client" ? "clients" : "fournisseurs"}?open=${r.id}`, perm: "finance" },
        { label: "Machines", table: "machines", cols: ["code", "name"], select: "id,code,name", t: (r) => r.code, s: (r) => r.name, href: (r) => `#/maintenance/machines?open=${r.id}` },
        { label: "Non-conformités", table: "non_conformities", cols: ["number", "title"], select: "id,number,title", t: (r) => r.number, s: (r) => r.title, href: (r) => `#/qualite/nc?open=${r.id}`, perm: "qualite" },
        { label: "Employés", table: "employees", cols: ["last_name", "first_name", "matricule"], select: "id,matricule,first_name,last_name", t: (r) => `${r.first_name} ${r.last_name}`, s: (r) => r.matricule, href: (r) => `#/rh/employes?open=${r.id}`, perm: "rh" },
      ];
      let timer, seq = 0, focusIdx = -1;
      const close = () => { out.hidden = true; focusIdx = -1; };
      input.addEventListener("input", () => {
        clearTimeout(timer);
        const q = input.value.trim();
        if (q.length < 2) return close();
        timer = setTimeout(async () => {
          const my = ++seq;
          out.hidden = false; out.innerHTML = ERP.loadingHtml("Recherche…");
          const res = await Promise.all(SOURCES.filter((s) => !s.perm || ERP.can(s.perm)).map((s) =>
            ERP.db.list(s.table, { select: s.select, search: q, searchCols: s.cols, from: 0, to: 4 })
              .then((r) => ({ s, rows: r.rows })).catch(() => ({ s, rows: [] }))));
          if (my !== seq) return;
          const groups = res.filter((g) => g.rows.length);
          out.innerHTML = groups.length ? groups.map((g) => `<div class="search-group">${g.s.label}</div>` +
            g.rows.map((r) => `<a class="search-item" href="${g.s.href(r)}"><span class="cell-main">${ERP.esc(g.s.t(r))}</span><span class="muted small">${ERP.esc(g.s.s(r) || "")}</span></a>`).join("")).join("")
            : `<div class="empty" style="padding:20px">Aucun résultat pour « ${ERP.esc(q)} »</div>`;
        }, 250);
      });
      input.addEventListener("keydown", (e) => {
        const items = ERP.$$(".search-item", out);
        if (e.key === "Escape") { close(); input.blur(); }
        if (!items.length) return;
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          focusIdx = (focusIdx + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
          items.forEach((it, i) => it.classList.toggle("focused", i === focusIdx));
        }
        if (e.key === "Enter" && items[Math.max(focusIdx, 0)]) { location.hash = items[Math.max(focusIdx, 0)].getAttribute("href"); close(); input.value = ""; }
      });
      out.addEventListener("click", (e) => { if (e.target.closest("a")) { close(); input.value = ""; } });
      document.addEventListener("click", (e) => { if (!e.target.closest(".global-search")) close(); });
      document.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); input.focus(); } });
    },

    // ---- Notifications ----
    async initNotifications() {
      const btn = document.getElementById("notif-btn");
      const zone = btn.parentElement;
      const COLORS = { info: "var(--info)", success: "var(--success)", warning: "#E39A12", error: "var(--danger)" };
      let items = [];

      const refresh = async () => {
        try {
          items = await ERP.db.all("notifications", { select: "*", order: "created_at", asc: false, from: 0, to: 29 });
          const unread = items.filter((n) => !n.is_read).length;
          btn.innerHTML = ERP.icon("bell", 19) + (unread ? `<span class="badge-count">${unread > 99 ? "99+" : unread}</span>` : "");
          btn.setAttribute("aria-label", `Notifications (${unread} non lues)`);
          const dd = zone.querySelector("[data-dropdown]");
          if (dd) draw(dd);
        } catch (e) { console.error(e); }
      };

      const draw = (dd) => {
        dd.querySelector(".dropdown-body").innerHTML = items.length ? items.map((n) => `
          <div class="notif-item ${n.is_read ? "" : "unread"}" data-id="${n.id}" data-link="${ERP.esc(n.link || "")}">
            <span class="notif-dot" style="background:${COLORS[n.level] || COLORS.info}"></span>
            <div><div class="notif-title">${ERP.esc(n.title)}</div><div class="notif-msg">${ERP.esc(n.message || "")}</div>
            <div class="notif-time">${ERP.fmt.ago(n.created_at)}</div></div>
          </div>`).join("") : ERP.emptyHtml("Aucune notification", "bell");
        ERP.$$(".notif-item", dd).forEach((el) => el.onclick = async () => {
          await ERP.sb.from("notifications").update({ is_read: true }).eq("id", el.dataset.id);
          dd.remove();
          if (el.dataset.link) location.hash = el.dataset.link;
          refresh();
        });
      };

      btn.onclick = (e) => {
        e.stopPropagation();
        const open = zone.querySelector("[data-dropdown]");
        ERP.$$("[data-dropdown]").forEach((d) => d.remove());
        if (open) return;
        const dd = document.createElement("div");
        dd.className = "dropdown"; dd.setAttribute("data-dropdown", "");
        dd.innerHTML = `<div class="dropdown-head"><strong>Notifications</strong><button class="btn btn-sm btn-ghost" data-all>Tout marquer comme lu</button></div><div class="dropdown-body"></div>`;
        dd.querySelector("[data-all]").onclick = async (ev) => {
          ev.stopPropagation();
          await ERP.sb.from("notifications").update({ is_read: true }).eq("user_id", ERP.me.id).eq("is_read", false);
          refresh();
        };
        zone.appendChild(dd);
        draw(dd);
      };

      await refresh();
      // Temps réel (si Realtime est activé sur la table) + filet de sécurité toutes les 60 s
      try {
        ERP.sb.channel("notif-" + ERP.me.id)
          .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${ERP.me.id}` },
            (payload) => { refresh(); const n = payload.new; ERP.toast(n.message || "", n.level === "error" ? "error" : n.level === "warning" ? "warning" : "success", n.title); })
          .subscribe();
      } catch (e) { console.warn("Realtime indisponible", e); }
      setInterval(refresh, 60000);
      ERP.on("data-changed", () => setTimeout(refresh, 600));
    },
  };
})();

// ===== Modules et navigation (routeur par ancre #/module/page) =====
(function () {
  ERP.modules = [];

  // ERP.registerModule({ id, label, icon, perm, section, pages: [{ id, label, title, subtitle, render(ctx) }] })
  ERP.registerModule = function (mod) {
    ERP.modules.push(mod);
  };

  ERP.parseHash = function () {
    const h = location.hash.replace(/^#\/?/, "");
    const [path, query = ""] = h.split("?");
    const [mod, page] = path.split("/");
    return { mod: mod || "dashboard", page, params: Object.fromEntries(new URLSearchParams(query)) };
  };

  ERP.go = function (hash) { location.hash = hash; };

  ERP.visibleModules = () => ERP.modules.filter((m) => !m.perm || ERP.can(m.perm));

  async function render() {
    const { mod, page, params } = ERP.parseHash();
    const content = document.getElementById("content");
    const m = ERP.modules.find((x) => x.id === mod) || ERP.modules[0];
    const p = (page && m.pages.find((x) => x.id === page)) || m.pages[0];

    ERP.shell && ERP.shell.setActive(m.id, p.id);
    document.title = `${p.title || p.label} — ${APP_CONFIG.APP_NAME}`;
    window.scrollTo(0, 0);

    if ((m.perm && !ERP.can(m.perm)) || (p.perm && !ERP.can(p.perm))) {
      content.innerHTML = `<div class="card card-body" style="max-width:560px;margin:40px auto;text-align:center">
        ${ERP.icon("lock", 36)}<h2 style="margin:10px 0 6px">Accès restreint</h2>
        <p class="muted">Votre rôle (${ERP.esc(ERP.me.roleLabel)}) n'a pas accès au module « ${ERP.esc(m.label)} ».
        Contactez l'administrateur si vous en avez besoin.</p>
        <a class="btn" href="#/dashboard">Retour au tableau de bord</a></div>`;
      return;
    }

    content.innerHTML = `
      <div class="page-head">
        <div>
          <div class="breadcrumb"><a href="#/dashboard">Accueil</a>${m.id !== "dashboard" ? ` / <a href="#/${m.id}">${ERP.esc(m.label)}</a>` : ""}</div>
          <h1>${ERP.esc(p.title || p.label)}</h1>
          ${p.subtitle ? `<div class="page-sub">${ERP.esc(p.subtitle)}</div>` : ""}
        </div>
        <div class="page-actions"></div>
      </div>
      <div class="page-body"></div>`;
    const ctx = {
      head: content.querySelector(".page-actions"),
      body: content.querySelector(".page-body"),
      params, module: m, page: p,
      // Ajoute un bouton dans l'en-tête de page
      action(label, icon, fn, kind = "") {
        const b = document.createElement("button");
        b.className = "btn " + (kind ? "btn-" + kind : "");
        b.innerHTML = ERP.icon(icon, 16) + `<span>${ERP.esc(label)}</span>`;
        b.onclick = async () => { b.disabled = true; try { await fn(); } catch (e) { ERP.handleError(e); } finally { b.disabled = false; } };
        ctx.head.appendChild(b);
        return b;
      },
    };
    ERP.currentPage = ctx;
    try {
      await p.render(ctx);
    } catch (e) {
      ctx.body.innerHTML = `<div class="callout danger">${ERP.esc(ERP.errorMessage(e))}</div>`;
      console.error(e);
    }
  }

  ERP.router = {
    start() {
      window.addEventListener("hashchange", render);
      render();
    },
    refresh: render,
  };
})();

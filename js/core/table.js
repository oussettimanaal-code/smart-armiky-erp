// ===== Tableau de données =====
// Colonnes : { key, label, type, render(row), align, sortable, enum, digits, sub(row) }
// type : text | money | num | qty | pct | date | datetime | status | enum | bool | html
(function () {
  const get = (obj, path) => path.split(".").reduce((o, k) => (o == null ? o : o[k]), obj);
  ERP.get = get;

  ERP.cell = function (col, row) {
    if (col.render) return col.render(row);
    const v = get(row, col.key);
    switch (col.type) {
      case "money": return ERP.fmt.money(v, col.digits ?? 2);
      case "num": return ERP.fmt.num(v, col.digits ?? 0);
      case "qty": return ERP.fmt.qty(v);
      case "pct": return ERP.fmt.pct(v, col.digits ?? 1);
      case "date": return ERP.fmt.date(v);
      case "datetime": return ERP.fmt.datetime(v);
      case "status": return ERP.badge(v);
      case "enum": return ERP.esc(ERP.enumLabel(col.enum, v));
      case "bool": return v ? ERP.icon("check", 16) : '<span class="muted">—</span>';
      case "main": return `<div class="cell-main">${ERP.esc(v ?? "—")}</div>${col.sub ? `<div class="cell-sub">${ERP.esc(col.sub(row) ?? "")}</div>` : ""}`;
      default: return v === null || v === undefined || v === "" ? '<span class="muted">—</span>' : ERP.esc(v);
    }
  };

  const isNum = (c) => ["money", "num", "qty", "pct"].includes(c.type) || c.align === "right";

  // Rendu : renvoie un élément <div class="table-wrap">
  ERP.renderTable = function ({ columns, rows, actions, onRowClick, sort, onSort, footer, empty = "Aucun élément", compact }) {
    const wrap = document.createElement("div");
    wrap.className = "table-wrap";
    if (!rows.length) { wrap.innerHTML = ERP.emptyHtml(empty); return wrap; }

    const hasActions = typeof actions === "function";
    wrap.innerHTML = `
      <table class="data ${compact ? "compact" : ""}">
        <thead><tr>
          ${columns.map((c) => {
            const sortable = onSort && c.sortable !== false && !c.render && !c.key.includes(".");
            const sorted = sort && sort.key === c.key;
            return `<th class="${isNum(c) ? "num" : ""} ${sortable ? "sortable" : ""} ${sorted ? "sorted" : ""}" data-key="${c.key}" ${c.width ? `style="width:${c.width}"` : ""}
              ${sorted ? `aria-sort="${sort.asc ? "ascending" : "descending"}"` : ""}>${ERP.esc(c.label)}${sortable ? `<span class="sort">${sorted ? (sort.asc ? "▲" : "▼") : "↕"}</span>` : ""}</th>`;
          }).join("")}
          ${hasActions ? '<th><span class="sr-only">Actions</span></th>' : ""}
        </tr></thead>
        <tbody>
          ${rows.map((r, i) => `<tr data-i="${i}" class="${onRowClick ? "clickable" : ""}">
            ${columns.map((c) => `<td class="${isNum(c) ? "num" : ""}">${ERP.cell(c, r)}</td>`).join("")}
            ${hasActions ? `<td class="actions"></td>` : ""}
          </tr>`).join("")}
        </tbody>
        ${footer ? `<tfoot><tr>${columns.map((c) => `<td class="${isNum(c) ? "num" : ""}">${footer[c.key] ?? ""}</td>`).join("")}${hasActions ? "<td></td>" : ""}</tr></tfoot>` : ""}
      </table>`;

    if (onSort) {
      ERP.$$("th.sortable", wrap).forEach((th) => th.addEventListener("click", () => {
        const key = th.dataset.key;
        onSort({ key, asc: sort && sort.key === key ? !sort.asc : true });
      }));
    }

    ERP.$$("tbody tr", wrap).forEach((tr) => {
      const row = rows[Number(tr.dataset.i)];
      if (onRowClick) tr.addEventListener("click", (e) => { if (!e.target.closest("button, a, input")) onRowClick(row); });
      if (!hasActions) return;
      const list = (actions(row) || []).filter(Boolean);
      const td = tr.querySelector("td.actions");
      if (!list.length) return;
      // Action principale visible + menu « … » pour les autres
      const primary = list.find((a) => a.primary);
      if (primary) {
        const b = document.createElement("button");
        b.className = "btn btn-sm " + (primary.kind ? "btn-" + primary.kind : "");
        b.innerHTML = (primary.icon ? ERP.icon(primary.icon, 14) : "") + ERP.esc(primary.label);
        b.onclick = (e) => { e.stopPropagation(); primary.run(row); };
        td.appendChild(b);
      }
      const others = list.filter((a) => a !== primary);
      if (!others.length) return;
      const box = document.createElement("div");
      box.className = "row-menu";
      box.innerHTML = `<button class="btn btn-ghost btn-icon" aria-label="Plus d'actions" aria-haspopup="true">${ERP.icon("more", 16)}</button>`;
      box.firstChild.onclick = (e) => {
        e.stopPropagation();
        const open = box.querySelector("[data-dropdown]");
        ERP.$$("[data-dropdown]").forEach((d) => d.remove());
        if (open) return;
        const menu = document.createElement("div");
        menu.className = "row-menu-list"; menu.setAttribute("data-dropdown", ""); menu.setAttribute("role", "menu");
        others.forEach((a) => {
          if (a.separator) { menu.appendChild(document.createElement("hr")); }
          const it = document.createElement("button");
          it.setAttribute("role", "menuitem");
          if (a.danger) it.className = "danger";
          it.innerHTML = (a.icon ? ERP.icon(a.icon, 15) : "") + ERP.esc(a.label);
          it.onclick = (ev) => { ev.stopPropagation(); menu.remove(); a.run(row); };
          menu.appendChild(it);
        });
        box.appendChild(menu);
        // Ouvre vers le haut si on est en bas de l'écran
        const r = menu.getBoundingClientRect();
        if (r.bottom > window.innerHeight - 10) { menu.style.top = "auto"; menu.style.bottom = "34px"; }
      };
      td.appendChild(box);
    });
    return wrap;
  };
})();

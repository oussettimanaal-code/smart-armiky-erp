// ===== Formulaires : génération, validation, fenêtre de saisie =====
// Définition d'un champ :
//   { key, label, type, required, min, max, step, options, lookup, placeholder,
//     help, full, default, readonly, hideOnEdit, hideOnCreate, validate, onChange, showIf }
// type : text | number | date | datetime | email | tel | textarea | select | fk |
//        checkbox | password | section | hidden
(function () {
  const esc = (v) => ERP.esc(v);

  async function resolveOptions(f, values) {
    if (f.type === "select") {
      const o = typeof f.options === "string" ? ERP.ENUMS[f.options] : (typeof f.options === "function" ? f.options(values) : f.options);
      return o || [];
    }
    if (f.type === "fk") {
      const lk = typeof f.lookup === "string" ? ERP.LOOKUPS[f.lookup] : f.lookup;
      return ERP.db.options(lk.table, {
        select: lk.select, label: lk.label, order: lk.order,
        filters: typeof lk.filters === "function" ? lk.filters(values) : lk.filters || [],
      });
    }
    return [];
  }

  function inputHtml(f, v, opts, mode) {
    const id = "f_" + f.key;
    const ro = typeof f.readonly === "function" ? f.readonly(mode) : f.readonly;
    const common = `id="${id}" name="${f.key}" ${f.required ? "required" : ""} ${ro ? "disabled" : ""} ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ""}`;
    switch (f.type) {
      case "textarea":
        return `<textarea ${common} rows="${f.rows || 3}">${esc(v ?? "")}</textarea>`;
      case "select":
      case "fk":
        return `<select ${common}>
          <option value="">${f.required ? "— Choisir —" : "—"}</option>
          ${opts.map((o) => `<option value="${esc(o.value)}" ${String(o.value) === String(v ?? "") ? "selected" : ""}>${esc(o.label)}</option>`).join("")}
        </select>`;
      case "checkbox":
        return `<input type="checkbox" ${common} ${v ? "checked" : ""}>`;
      case "number":
        return `<input type="number" ${common} value="${v ?? ""}" step="${f.step ?? "any"}" ${f.min !== undefined ? `min="${f.min}"` : ""} ${f.max !== undefined ? `max="${f.max}"` : ""} inputmode="decimal">`;
      case "datetime":
        return `<input type="datetime-local" ${common} value="${v ? String(v).slice(0, 16) : ""}">`;
      default:
        return `<input type="${f.type || "text"}" ${common} value="${esc(v ?? "")}" autocomplete="off">`;
    }
  }

  ERP.form = {
    // Construit un formulaire. Renvoie { el, read, set, get }
    async build(fields, values = {}, { mode = "create" } = {}) {
      const el = document.createElement("form");
      el.className = "form";
      el.noValidate = true;
      const visible = fields.filter((f) => !(mode === "edit" && f.hideOnEdit) && !(mode === "create" && f.hideOnCreate));
      const state = { ...values };
      visible.forEach((f) => {
        if (state[f.key] === undefined && f.default !== undefined) {
          state[f.key] = typeof f.default === "function" ? f.default() : f.default;
        }
      });
      const optsList = await Promise.all(visible.map((f) => resolveOptions(f, state)));

      el.innerHTML = `<div class="form-alert" hidden></div>` + visible.map((f, i) => {
        if (f.type === "section") return `<div class="section-title">${esc(f.label)}</div>`;
        if (f.type === "hidden") return `<input type="hidden" name="${f.key}" value="${esc(state[f.key] ?? "")}">`;
        const cls = ["field", f.full || f.type === "textarea" ? "full" : "", f.type === "checkbox" ? "check" : ""].join(" ");
        const label = `<label for="f_${f.key}">${esc(f.label)}${f.required ? '<span class="req">*</span>' : ""}</label>`;
        const input = inputHtml(f, state[f.key], optsList[i], mode);
        return `<div class="${cls}" data-field="${f.key}">
          ${f.type === "checkbox" ? input + label : label + input}
          ${f.help ? `<div class="help">${esc(f.help)}</div>` : ""}
          <div class="error" hidden></div></div>`;
      }).join("");

      const api = {
        el,
        get(key) { return api.readRaw()[key]; },
        set(key, val) {
          const input = el.querySelector(`[name="${key}"]`);
          if (!input) return;
          if (input.type === "checkbox") input.checked = !!val; else input.value = val ?? "";
        },
        // Valeurs brutes converties (sans validation)
        readRaw() {
          const out = {};
          visible.forEach((f) => {
            if (f.type === "section") return;
            const input = el.querySelector(`[name="${f.key}"]`);
            if (!input) return;
            let v;
            if (f.type === "checkbox") v = input.checked;
            else if (f.type === "number") v = input.value === "" ? null : Number(input.value);
            else if (f.type === "fk") v = input.value === "" ? null : (isNaN(input.value) || /[a-f-]{8,}/i.test(input.value) ? input.value : Number(input.value));
            else if (f.type === "datetime") v = input.value ? new Date(input.value).toISOString() : null;
            else v = input.value.trim() === "" ? null : input.value.trim();
            out[f.key] = v;
          });
          return out;
        },
        // Valide puis renvoie les valeurs, ou null si erreur
        read() {
          const vals = api.readRaw();
          let ok = true;
          visible.forEach((f) => {
            if (f.type === "section" || f.type === "hidden") return;
            const box = el.querySelector(`[data-field="${f.key}"]`);
            if (!box || box.style.display === "none") return;
            const v = vals[f.key];
            let err = "";
            if (f.required && (v === null || v === undefined || v === "") && f.type !== "checkbox") err = "Champ obligatoire";
            else if (f.type === "number" && v !== null) {
              if (Number.isNaN(v)) err = "Nombre invalide";
              else if (f.min !== undefined && v < f.min) err = `Minimum : ${f.min}`;
              else if (f.max !== undefined && v > f.max) err = `Maximum : ${f.max}`;
            } else if (f.type === "email" && v && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) err = "Adresse e-mail invalide";
            if (!err && f.validate) err = f.validate(v, vals) || "";
            const e = box.querySelector(".error");
            box.classList.toggle("invalid", !!err);
            e.hidden = !err; e.textContent = err;
            if (err) ok = false;
          });
          if (!ok) { const first = el.querySelector(".invalid input, .invalid select, .invalid textarea"); first && first.focus(); }
          return ok ? vals : null;
        },
        showError(msg) {
          const a = el.querySelector(".form-alert");
          a.hidden = !msg; a.textContent = msg || "";
        },
      };

      // Champs conditionnels et réactions aux changements
      const applyShowIf = () => {
        const vals = api.readRaw();
        visible.forEach((f) => {
          if (!f.showIf) return;
          const box = el.querySelector(`[data-field="${f.key}"]`);
          if (box) box.style.display = f.showIf(vals) ? "" : "none";
        });
      };
      el.addEventListener("change", (e) => {
        const f = visible.find((x) => x.key === e.target.name);
        if (f && f.onChange) f.onChange(api.get(f.key), api);
        applyShowIf();
      });
      applyShowIf();
      return api;
    },

    // Ouvre une fenêtre de saisie ; onSubmit(values) doit renvoyer une promesse
    async open({ title, fields, values = {}, mode = "create", size = "", submitLabel, intro, onSubmit }) {
      const form = await ERP.form.build(fields, values, { mode });
      const wrap = document.createElement("div");
      if (intro) { const p = document.createElement("div"); p.className = "callout"; p.style.marginBottom = "14px"; p.innerHTML = intro; wrap.appendChild(p); }
      wrap.appendChild(form.el);
      let modal;
      const submit = async () => {
        form.showError("");
        const vals = form.read();
        if (!vals) return;
        try {
          await onSubmit(vals, form);
          modal.close();
        } catch (e) {
          form.showError(ERP.errorMessage(e));
          console.error(e);
        }
      };
      form.el.addEventListener("submit", (e) => { e.preventDefault(); submit(); });
      modal = ERP.modal({
        title, size, body: wrap,
        actions: [{ label: "Annuler" }, { label: submitLabel || (mode === "edit" ? "Enregistrer" : "Créer"), kind: "primary", onClick: submit }],
      });
      return { modal, form };
    },
  };
})();

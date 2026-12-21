// ===== Graphiques SVG (sans bibliothèque externe) =====
// ERP.chart.bar(el,  { labels, series:[{name, values}], format, height })
// ERP.chart.line(el, { labels, series:[{name, values}], format, height })
// ERP.chart.hbar(el, { labels, values, format, max })
// Règles : 3 séries maximum (palette validée daltonisme), un seul axe,
// traits fins, info-bulle au survol, légende dès 2 séries, vue tableau.
(function () {
  const COLORS = ["var(--series-1)", "var(--series-2)", "var(--series-3)"];
  const NS = "http://www.w3.org/2000/svg";

  // Maximum de l'axe = 4 graduations « rondes » (1, 2, 2,5 ou 5 × 10^n)
  function niceMax(v) {
    if (!v || v <= 0) return 4;
    const raw = v / 4;
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const n = raw / p;
    const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
    return step * 4;
  }

  function frame(el, { labels, series, format, height = 240, table = true }) {
    el.classList.add("chart");
    el.innerHTML = "";
    if (series.length > 1) {
      const lg = document.createElement("div");
      lg.className = "legend";
      lg.innerHTML = series.map((s, i) => `<span><i style="background:${COLORS[i]}"></i>${ERP.esc(s.name)}</span>`).join("");
      el.appendChild(lg);
    }
    const box = document.createElement("div");
    box.style.position = "relative";
    el.appendChild(box);
    const tip = document.createElement("div");
    tip.className = "chart-tip"; tip.hidden = true;
    box.appendChild(tip);

    // Vue tableau (accessibilité)
    if (table) {
      const t = document.createElement("details");
      t.className = "chart-table-toggle";
      t.innerHTML = `<summary class="muted">Voir les données</summary>
        <table class="data compact"><thead><tr><th></th>${series.map((s) => `<th class="num">${ERP.esc(s.name)}</th>`).join("")}</tr></thead>
        <tbody>${labels.map((l, i) => `<tr><td>${ERP.esc(l)}</td>${series.map((s) => `<td class="num">${format(s.values[i])}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
      el.appendChild(t);
    }
    return { box, tip, W: 640, H: height };
  }

  function svgEl(tag, attrs) {
    const e = document.createElementNS(NS, tag);
    Object.entries(attrs).forEach(([k, v]) => e.setAttribute(k, v));
    return e;
  }

  function showTip(tip, box, x, y, title, rows, format) {
    tip.hidden = false;
    tip.innerHTML = `<div class="t">${ERP.esc(title)}</div>` + rows.map((r) =>
      `<div class="r"><span><span class="sw" style="background:${r.color}"></span> ${ERP.esc(r.name)}</span><span class="v">${format(r.value)}</span></div>`).join("");
    const bw = box.clientWidth;
    tip.style.left = Math.max(70, Math.min(bw - 70, x)) + "px";
    tip.style.top = y + "px";
  }

  function axes(svg, { W, H, pad, max, format, labels, step }) {
    const g = svgEl("g", { class: "axis" });
    for (let i = 0; i <= 4; i++) {
      const v = (max / 4) * i;
      const y = pad.t + (H - pad.t - pad.b) * (1 - i / 4);
      g.appendChild(svgEl("line", { x1: pad.l, x2: W - pad.r, y1: y, y2: y, class: i === 0 ? "baseline" : "grid-line" }));
      const t = svgEl("text", { x: pad.l - 8, y: y + 4, "text-anchor": "end" });
      t.textContent = format(v, true);
      g.appendChild(t);
    }
    const every = Math.ceil(labels.length / 12);
    labels.forEach((l, i) => {
      if (i % every) return;
      const t = svgEl("text", { x: pad.l + step * i + step / 2, y: H - pad.b + 16, "text-anchor": "middle" });
      t.textContent = l;
      g.appendChild(t);
    });
    svg.appendChild(g);
  }

  const defaultFormat = (v) => ERP.fmt.num(v, 0);

  ERP.chart = {
    bar(el, { labels, series, format = defaultFormat, axisFormat, height }) {
      series = series.slice(0, 3);
      const f = frame(el, { labels, series, format, height });
      const { W, H } = f;
      const pad = { t: 10, r: 8, b: 26, l: 56 };
      const all = series.flatMap((s) => s.values.map(Number).filter((v) => !isNaN(v)));
      const max = niceMax(Math.max(0, ...all));
      const step = (W - pad.l - pad.r) / Math.max(labels.length, 1);
      const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": series.map((s) => s.name).join(", ") });
      axes(svg, { W, H, pad, max, format: axisFormat || ((v) => ERP.fmt.compact(v)), labels, step });

      const plotH = H - pad.t - pad.b;
      const groupW = Math.min(step * 0.72, 22 * series.length + 2 * (series.length - 1));
      const barW = (groupW - 2 * (series.length - 1)) / series.length;
      labels.forEach((l, i) => {
        series.forEach((s, j) => {
          const v = Math.max(0, Number(s.values[i]) || 0);
          const h = (v / max) * plotH;
          const x = pad.l + step * i + (step - groupW) / 2 + j * (barW + 2);
          const y = pad.t + plotH - h;
          if (h <= 0) return;
          // Barre : coins supérieurs arrondis (4 px), ancrée sur la ligne de base
          const r = Math.min(4, barW / 2, h);
          const d = `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + barW - r} Q${x + barW},${y} ${x + barW},${y + r} V${y + h} Z`;
          svg.appendChild(svgEl("path", { d, fill: COLORS[j] }));
        });
        // Zone de survol (toute la colonne)
        const hit = svgEl("rect", { x: pad.l + step * i, y: pad.t, width: step, height: plotH, class: "hit" });
        hit.addEventListener("mousemove", (e) => {
          const px = (pad.l + step * i + step / 2) / W * f.box.clientWidth;
          showTip(f.tip, f.box, px, e.clientY - f.box.getBoundingClientRect().top, l,
            series.map((s, j) => ({ name: s.name, value: s.values[i], color: COLORS[j] })), format);
        });
        hit.addEventListener("mouseleave", () => { f.tip.hidden = true; });
        svg.appendChild(hit);
      });
      f.box.appendChild(svg);
    },

    line(el, { labels, series, format = defaultFormat, axisFormat, height, min0 = true }) {
      series = series.slice(0, 3);
      const f = frame(el, { labels, series, format, height });
      const { W, H } = f;
      const pad = { t: 10, r: 12, b: 26, l: 56 };
      const all = series.flatMap((s) => s.values.map(Number).filter((v) => !isNaN(v)));
      const max = niceMax(Math.max(0, ...all));
      const step = (W - pad.l - pad.r) / Math.max(labels.length, 1);
      const plotH = H - pad.t - pad.b;
      const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": series.map((s) => s.name).join(", ") });
      axes(svg, { W, H, pad, max, format: axisFormat || ((v) => ERP.fmt.compact(v)), labels, step });
      const X = (i) => pad.l + step * i + step / 2;
      const Y = (v) => pad.t + plotH - (Math.max(0, Number(v) || 0) / max) * plotH;

      series.forEach((s, j) => {
        let d = "", pen = false;
        s.values.forEach((v, i) => {
          if (v === null || v === undefined || isNaN(v)) { pen = false; return; }
          d += (pen ? "L" : "M") + X(i) + "," + Y(v) + " ";
          pen = true;
        });
        svg.appendChild(svgEl("path", { d, fill: "none", stroke: COLORS[j], "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
        // Point final + étiquette directe
        const last = s.values.map(Number).reduce((a, v, i) => (!isNaN(v) && v !== null ? i : a), -1);
        if (last >= 0) {
          svg.appendChild(svgEl("circle", { cx: X(last), cy: Y(s.values[last]), r: 4, fill: COLORS[j], stroke: "#fff", "stroke-width": 2 }));
        }
      });

      const cross = svgEl("line", { x1: 0, x2: 0, y1: pad.t, y2: pad.t + plotH, stroke: "var(--gray-400)", "stroke-dasharray": "3 3", visibility: "hidden" });
      svg.appendChild(cross);
      const dots = series.map((s, j) => { const c = svgEl("circle", { r: 4.5, fill: COLORS[j], stroke: "#fff", "stroke-width": 2, visibility: "hidden" }); svg.appendChild(c); return c; });
      labels.forEach((l, i) => {
        const hit = svgEl("rect", { x: pad.l + step * i, y: pad.t, width: step, height: plotH, class: "hit" });
        hit.addEventListener("mousemove", (e) => {
          cross.setAttribute("x1", X(i)); cross.setAttribute("x2", X(i)); cross.setAttribute("visibility", "visible");
          series.forEach((s, j) => {
            const v = s.values[i];
            if (v === null || v === undefined || isNaN(v)) { dots[j].setAttribute("visibility", "hidden"); return; }
            dots[j].setAttribute("cx", X(i)); dots[j].setAttribute("cy", Y(v)); dots[j].setAttribute("visibility", "visible");
          });
          showTip(f.tip, f.box, X(i) / W * f.box.clientWidth, e.clientY - f.box.getBoundingClientRect().top, l,
            series.map((s, j) => ({ name: s.name, value: s.values[i], color: COLORS[j] })), format);
        });
        hit.addEventListener("mouseleave", () => { f.tip.hidden = true; cross.setAttribute("visibility", "hidden"); dots.forEach((d) => d.setAttribute("visibility", "hidden")); });
        svg.appendChild(hit);
      });
      f.box.appendChild(svg);
    },

    // Barres horizontales (classements, performance fournisseurs)
    hbar(el, { labels, values, format = defaultFormat, max, name = "Valeur" }) {
      el.classList.add("chart");
      if (!labels.length) { el.innerHTML = ERP.emptyHtml("Pas encore de données"); return; }
      const m = max || niceMax(Math.max(0, ...values.map(Number)));
      el.innerHTML = `<div class="stack" style="gap:9px">${labels.map((l, i) => {
        const pct = Math.max(0, Math.min(100, (Number(values[i]) || 0) / m * 100));
        return `<div title="${ERP.esc(l)} : ${format(values[i])}">
          <div class="row" style="justify-content:space-between;flex-wrap:nowrap;font-size:12.5px;margin-bottom:3px">
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${ERP.esc(l)}</span>
            <strong class="num">${format(values[i])}</strong></div>
          <div class="progress" style="height:8px"><div style="width:${pct}%;background:var(--series-1)"></div></div></div>`;
      }).join("")}</div>`;
    },
  };
})();

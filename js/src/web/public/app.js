// Panelning brauzer qismi: mavzu, menyu, formalar, sinov chati va grafiklar
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const csrf = () => $('input[name="_csrf"]')?.value || "";
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// ---------- mavzu ----------
$("[data-theme-toggle]")?.addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem("theme", next);
  } catch {}
  renderCharts(); // grafik ranglari mavzuga qarab o'zgaradi
});

// ---------- yon menyu (mobil) ----------
$("[data-sidebar-open]")?.addEventListener("click", () => $("#sidebar").classList.add("open"));
$("[data-sidebar-close]")?.addEventListener("click", () => $("#sidebar").classList.remove("open"));

// ---------- umumiy ----------
$$("[data-dismiss]").forEach((b) => b.addEventListener("click", () => b.closest(".alert").remove()));
$$("form[data-confirm]").forEach((f) =>
  f.addEventListener("submit", (e) => {
    if (!confirm(f.dataset.confirm)) e.preventDefault();
  }),
);
$$("form[data-autosubmit] select").forEach((s) => s.addEventListener("change", () => s.form.submit()));
$$(".bar-fill[data-w]").forEach((el) => requestAnimationFrame(() => (el.style.width = `${el.dataset.w}%`)));
$$("[data-copy]").forEach((el) =>
  el.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(el.textContent.trim());
      const old = el.textContent;
      el.textContent = "Nusxalandi ✓";
      setTimeout(() => (el.textContent = old), 1200);
    } catch {}
  }),
);
// Tugmalar ikki marta bosilmasligi uchun
$$("form").forEach((f) =>
  f.addEventListener("submit", (e) => {
    if (e.defaultPrevented) return;
    setTimeout(() => $$("button[type=submit], button:not([type])", f).forEach((b) => (b.disabled = true)), 0);
  }),
);

// ---------- ulanishlar: usulga qarab maydonlarni ko'rsatish ----------
const backendSelect = $("[data-backend-select]");
if (backendSelect) {
  const apply = () => {
    $$("[data-show-if]").forEach((el) => (el.hidden = el.dataset.showIf !== backendSelect.value));
  };
  backendSelect.addEventListener("change", apply);
  apply();
}

// ---------- yangi post formasi ----------
const postForm = $("[data-post-form]");
if (postForm) {
  const ta = $("textarea[data-counter]", postForm);
  const out = $("[data-counter-out]", postForm);
  const limit = Number(ta.dataset.counter);
  const count = () => {
    out.textContent = `${ta.value.length} / ${limit} (Instagram caption chegarasi)`;
    out.classList.toggle("status-text", ta.value.length > limit);
    out.classList.toggle("bad", ta.value.length > limit);
  };
  ta.addEventListener("input", count);
  count();

  const whenInput = $("[data-when-input]", postForm);
  const whenHint = $("[data-when-hint]", postForm);
  $$("[data-when]", postForm).forEach((r) =>
    r.addEventListener("change", () => {
      const later = $("[data-when]:checked", postForm).value === "later";
      whenInput.hidden = !later;
      whenHint.hidden = !later;
      whenInput.required = later;
      if (later && !whenInput.value) {
        const d = new Date(Date.now() + 3600_000);
        d.setMinutes(0, 0, 0);
        const pad = (n) => String(n).padStart(2, "0");
        whenInput.value = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:00`;
      }
    }),
  );

  const media = $("[data-media-input]", postForm);
  const preview = $("[data-media-preview]", postForm);
  const ig = $('input[name="targets"][value="instagram"]', postForm);
  media.addEventListener("change", () => {
    const file = media.files[0];
    preview.innerHTML = "";
    preview.hidden = !file;
    if (!file) return;
    const url = URL.createObjectURL(file);
    const el = document.createElement(file.type.startsWith("video/") ? "video" : "img");
    el.src = url;
    if (el.tagName === "VIDEO") el.controls = true;
    preview.append(el);
    if (ig && !ig.checked) ig.checked = true;
  });
}

// ---------- sekretar sinov chati ----------
const chatForm = $("[data-chat-form]");
if (chatForm) {
  const log = $("[data-chat-log]");
  const add = (cls, text) => {
    $(".chat-hint", log)?.remove();
    const b = document.createElement("div");
    b.className = `bubble ${cls}`;
    b.textContent = text;
    log.append(b);
    log.scrollTop = log.scrollHeight;
    return b;
  };
  chatForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = chatForm.elements.text;
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    add("in", text);
    const typing = add("out typing", "Yozmoqda…");
    const btn = $("button", chatForm);
    btn.disabled = true;
    try {
      const resp = await fetch("/api/secretary/test", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf() },
        body: JSON.stringify({ text }),
      });
      const data = await resp.json().catch(() => ({}));
      typing.remove();
      if (resp.ok) add("out", data.answer);
      else add("err", data.error || `Xato (${resp.status})`);
    } catch {
      typing.remove();
      add("err", "Tarmoq xatosi");
    } finally {
      btn.disabled = false;
      input.focus();
    }
  });
}

// ---------- grafiklar ----------
const SVG = "http://www.w3.org/2000/svg";
const dataEl = $("#chart-data");
const chartData = dataEl ? JSON.parse(dataEl.textContent) : null;

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
function svgEl(tag, attrs = {}, parent) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  parent?.append(el);
  return el;
}
const dayLabel = (d) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
function niceMax(v) {
  if (v <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * pow >= v) return m * pow;
  return 10 * pow;
}
/** Faqat yuqori burchaklari yumaloq to'rtburchak (ustun asosga yopishgan). */
function topRounded(x, y, w, h, r) {
  r = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/**
 * Ustunli (stacked) grafik.
 * series: [{key, name, color}], rows: [{label, values: {key: n}}]
 */
function barChart(card, { series, rows, total }) {
  const plot = $("[data-plot]", card);
  const legend = $("[data-legend]", card);
  const table = $("[data-table]", card);
  plot.innerHTML = "";
  const width = plot.clientWidth || 600;
  const height = plot.clientHeight || 240;
  const m = { top: 8, right: 4, bottom: 24, left: 32 };
  const iw = width - m.left - m.right;
  const ih = height - m.top - m.bottom;
  const max = niceMax(Math.max(1, ...rows.map((r) => series.reduce((a, s) => a + (r.values[s.key] || 0), 0))));
  const y = (v) => m.top + ih - (v / max) * ih;
  const step = iw / rows.length;
  const bw = Math.min(28, step * 0.62);
  const gap = 2; // segmentlar orasida fon rangidagi bo'shliq

  const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, "aria-hidden": "true" }, plot);
  const axis = svgEl("g", { class: "axis" }, svg);
  for (let i = 0; i <= 4; i++) {
    const v = (max / 4) * i;
    const yy = y(v);
    if (i > 0) svgEl("line", { class: "gridline", x1: m.left, x2: width - m.right, y1: yy, y2: yy }, axis);
    const t = svgEl("text", { x: m.left - 8, y: yy + 4, "text-anchor": "end" }, axis);
    t.textContent = Number.isInteger(v) ? v : v.toFixed(1);
  }
  svgEl("line", { class: "baseline", x1: m.left, x2: width - m.right, y1: y(0), y2: y(0) }, axis);
  const labelEvery = step < 34 ? 2 : 1;
  rows.forEach((r, i) => {
    if (i % labelEvery !== (rows.length - 1) % labelEvery) return;
    const t = svgEl("text", { x: m.left + step * i + step / 2, y: height - 6, "text-anchor": "middle" }, axis);
    t.textContent = r.label;
  });

  const bars = svgEl("g", {}, svg);
  rows.forEach((r, i) => {
    const x = m.left + step * i + (step - bw) / 2;
    let acc = 0;
    const visible = series.filter((s) => (r.values[s.key] || 0) > 0);
    visible.forEach((s, j) => {
      const v = r.values[s.key];
      const y0 = y(acc);
      const y1 = y(acc + v);
      acc += v;
      const isTop = j === visible.length - 1;
      const h = Math.max(1, y0 - y1 - (j > 0 ? gap : 0));
      const top = y0 - (j > 0 ? gap : 0) - h;
      if (isTop) svgEl("path", { d: topRounded(x, top, bw, h, 4), fill: s.color }, bars);
      else svgEl("rect", { x, y: top, width: bw, height: h, fill: s.color }, bars);
    });
  });

  // Hover qatlami: har kun uchun butun balandlikdagi nishon
  const tip = document.createElement("div");
  tip.className = "tooltip";
  tip.hidden = true;
  plot.append(tip);
  const hits = svgEl("g", {}, svg);
  rows.forEach((r, i) => {
    const hit = svgEl("rect", { class: "hit", x: m.left + step * i, y: m.top, width: step, height: ih, tabindex: 0, rx: 4 }, hits);
    const show = () => {
      $$(".hit.active", svg).forEach((h) => h.classList.remove("active"));
      hit.classList.add("active");
      const sum = series.reduce((a, s) => a + (r.values[s.key] || 0), 0);
      const lines = series.length > 1
        ? series.map((s) => `<div class="tooltip-row"><span class="swatch ${s.cls}"></span>${esc(s.name)}<span class="v">${r.values[s.key] || 0}</span></div>`).join("") +
          `<div class="tooltip-row tooltip-total">Jami<span class="v">${sum}</span></div>`
        : `<div class="tooltip-row">${esc(series[0].name)}<span class="v">${sum}</span></div>`;
      tip.innerHTML = `<div class="tooltip-title">${esc(r.full)}</div>${lines}`;
      tip.hidden = false;
      const cx = m.left + step * i + step / 2;
      const left = Math.min(Math.max(0, cx - tip.offsetWidth / 2), width - tip.offsetWidth);
      tip.style.left = `${left}px`;
      tip.style.top = `${Math.max(0, y(sum) - tip.offsetHeight - 10)}px`;
    };
    const hide = () => {
      hit.classList.remove("active");
      tip.hidden = true;
    };
    hit.addEventListener("mouseenter", show);
    hit.addEventListener("focus", show);
    hit.addEventListener("mouseleave", hide);
    hit.addEventListener("blur", hide);
  });
  // Nishonlar ustunlar ortida turishi uchun: ustunlarni oxiriga ko'chiramiz, hover baribir ishlaydi
  svg.insertBefore(hits, bars);
  bars.style.pointerEvents = "none";

  // Legenda (2+ seriya uchun)
  if (legend) {
    legend.innerHTML = series.length > 1
      ? series.map((s) => `<span class="legend-item"><span class="swatch ${s.cls}"></span>${esc(s.name)}</span>`).join("")
      : "";
  }
  // Jadval ko'rinishi
  const head = `<tr><th>Sana</th>${series.length > 1 ? series.map((s) => `<th>${esc(s.name)}</th>`).join("") : ""}<th>${esc(total)}</th></tr>`;
  const body = rows
    .map((r) => {
      const sum = series.reduce((a, s) => a + (r.values[s.key] || 0), 0);
      const cells = series.length > 1 ? series.map((s) => `<td>${r.values[s.key] || 0}</td>`).join("") : "";
      return `<tr><td>${esc(r.full)}</td>${cells}<td>${sum}</td></tr>`;
    })
    .join("");
  table.innerHTML = `<table><thead>${head}</thead><tbody>${body}</tbody></table>`;
}

function renderCharts() {
  if (!chartData) return;
  const colors = [1, 2, 3, 4].map((i) => cssVar(`--series-${i}`));
  const secCard = $('[data-chart="secretary"]');
  if (secCard) {
    const series = chartData.secretary.platforms.map((p, i) => ({ key: p.key, name: p.name, color: colors[i], cls: `c${i + 1}` }));
    const rows = chartData.days.map((d) => ({ label: dayLabel(d), full: `${dayLabel(d)}.${d.slice(0, 4)}`, values: chartData.secretary.byDay[d] }));
    barChart(secCard, { series, rows, total: "Jami" });
  }
  const agCard = $('[data-chart="agents"]');
  if (agCard) {
    const rows = chartData.days.map((d) => ({ label: dayLabel(d), full: `${dayLabel(d)}.${d.slice(0, 4)}`, values: { n: chartData.agents[d] } }));
    barChart(agCard, { series: [{ key: "n", name: "Javoblar", color: colors[0], cls: "c1" }], rows, total: "Javoblar" });
  }
}

$$("[data-table-toggle]").forEach((btn) =>
  btn.addEventListener("click", () => {
    const card = btn.closest(".chart-card");
    const showTable = btn.getAttribute("aria-pressed") !== "true";
    btn.setAttribute("aria-pressed", String(showTable));
    $("[data-table]", card).hidden = !showTable;
    $("[data-plot]", card).hidden = showTable;
    const legend = $("[data-legend]", card);
    if (legend) legend.hidden = showTable;
    btn.lastChild.textContent = showTable ? "Grafik" : "Jadval";
  }),
);

let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(renderCharts, 150);
});
renderCharts();

// ---------- Brend: jonli ko'rinish, palitralar, namuna video ----------
const phone = $("[data-phone]");
if (phone) {
  const setVar = (k, v) => {
    const map = { brand_primary: "--pv-primary", brand_secondary: "--pv-secondary", brand_accent: "--pv-accent", brand_text_color: "--pv-text" };
    if (map[k]) phone.style.setProperty(map[k], v);
    const hex = $(`[data-hex-for="${k}"]`);
    if (hex) hex.textContent = v;
  };
  $$("[data-pv-color]").forEach((inp) => {
    setVar(inp.name, inp.value);
    inp.addEventListener("input", () => setVar(inp.name, inp.value));
  });
  $$("[data-pv]").forEach((inp) => {
    const out = $(`[data-pv-out="${inp.dataset.pv}"]`);
    const fallback = out?.textContent || "";
    inp.addEventListener("input", () => out && (out.textContent = inp.value.trim() || fallback));
  });
  $$("[data-bg]").forEach((el) => (el.style.background = el.dataset.bg));
  $$("[data-preset]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const [p, s, a] = btn.dataset.preset.split(",");
      for (const [k, v] of [["brand_primary", p], ["brand_secondary", s], ["brand_accent", a]]) {
        const inp = $(`[data-pv-color][name="${k}"]`);
        inp.value = v;
        setVar(k, v);
      }
    }),
  );
  const corner = $("[data-pv-corner]");
  const logo = $("[data-pv-logo]");
  corner?.addEventListener("change", () => {
    if (!logo) return;
    logo.className = "pv-logo " + ({ "top-left": "tl", "bottom-left": "bl", "bottom-right": "br" }[corner.value] || "");
  });
  $$("[data-file-label]").forEach((inp) =>
    inp.addEventListener("change", () => {
      const name = inp.files?.[0]?.name || "";
      const out = $("[data-file-name]", inp.closest(".upload-tile"));
      if (out) out.textContent = name ? `Tanlandi: ${name}` : "";
      if (inp.name === "logo" && inp.files?.[0] && logo) logo.src = URL.createObjectURL(inp.files[0]);
    }),
  );
  const range = $("[data-range]");
  range?.addEventListener("input", () => ($("[data-range-out]").textContent = `${range.value}%`));

  const status = $("[data-preview-status]");
  const startBtn = $("[data-preview-start]");
  const poll = async () => {
    const r = await fetch("/api/brand/preview").then((x) => x.json()).catch(() => null);
    if (!r) return;
    if (r.status === "running") {
      status.innerHTML = '<span class="spinner"></span>Tayyorlanmoqda... (30-90 soniya)';
      startBtn.disabled = true;
      setTimeout(poll, 3000);
    } else if (r.status === "done") {
      location.reload();
    } else if (r.status === "error") {
      status.textContent = r.error;
      status.className = "preview-status status-text bad";
      startBtn.disabled = false;
    }
  };
  if (status?.dataset.state === "running") poll();
  startBtn?.addEventListener("click", async () => {
    startBtn.disabled = true;
    status.innerHTML = '<span class="spinner"></span>Boshlanmoqda...';
    const r = await fetch("/brand/preview", { method: "POST", headers: { "X-CSRF-Token": csrf() } });
    if (!r.ok) {
      status.textContent = (await r.json().catch(() => ({}))).error || "Xato";
      startBtn.disabled = false;
      return;
    }
    setTimeout(poll, 2500);
  });
}

// ---------- Avto-xabar: suhbat tanlash ----------
const pickerBtn = $("[data-dialogs-load]");
if (pickerBtn) {
  const box = $("[data-dialogs]");
  const search = $("[data-dialog-search]");
  let list = [];
  const draw = () => {
    const q = (search.value || "").toLowerCase();
    box.replaceChildren(
      ...list
        .filter((d) => !q || d.title.toLowerCase().includes(q) || d.username.toLowerCase().includes(q))
        .slice(0, 80)
        .map((d) => {
          const b = document.createElement("button");
          b.type = "button";
          const t = document.createElement("span");
          t.textContent = d.title + (d.username ? ` (@${d.username})` : "");
          const s = document.createElement("small");
          s.textContent = d.type;
          b.append(t, s);
          b.addEventListener("click", () => {
            $('[name="chat"]').value = d.username ? `@${d.username}` : d.id;
            $('[name="chat_title"]').value = d.title;
            box.hidden = true;
            search.hidden = true;
          });
          return b;
        }),
    );
  };
  pickerBtn.addEventListener("click", async () => {
    pickerBtn.disabled = true;
    const r = await fetch("/api/telegram/dialogs").then((x) => x.json()).catch(() => ({ error: "Tarmoq xatosi" }));
    pickerBtn.disabled = false;
    if (r.error || !r.dialogs?.length) {
      box.hidden = false;
      box.textContent = r.error || "Suhbatlar topilmadi — akkaunt ulanganini tekshiring.";
      return;
    }
    list = r.dialogs;
    box.hidden = false;
    search.hidden = false;
    draw();
    search.focus();
  });
  search.addEventListener("input", draw);
}
const kindBox = $("[data-kind]");
if (kindBox) {
  const sync = () => {
    const kind = $("input:checked", kindBox)?.value || "daily";
    $$("[data-kind-show]").forEach((el) => (el.hidden = !el.dataset.kindShow.split(",").includes(kind)));
  };
  $$("input", kindBox).forEach((r) => r.addEventListener("change", sync));
  sync();
}
/* pokettonode UI: no framework, no build step. All figures come from the API. */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const state = {
  route: "overview",
  overview: null,
  filter: "catalog",
  query: "",
  busy: new Set(),
  job: null,
  timers: [],
  selectedJob: null,
  installed: null,
  logFile: "server",
  filePath: "",
};

/* --------------------------------------------------------------- settings */

// Preferences live in this browser only; they never change device data.
const APP_VERSION = "1.4.0";
const SETTINGS_KEY = "pokettonode.settings";
const WIDGET_ORDER = ["clock", "perf", "storage", "net"];
const WIDGET_LABEL = { clock: "Clock and date", perf: "Performance", storage: "Storage", net: "Network" };
const PANEL_ALPHA = { opaque: "100%", soft: "92%", glass: "84%" };
const BG_POS = { center: "center", top: "top", bottom: "bottom", left: "left", right: "right" };
const BG_MAX = 12 * 1024 * 1024;
const BG_KIND = {
  "image/jpeg": "image", "image/png": "image", "image/webp": "image", "image/gif": "gif",
  "video/mp4": "video", "video/webm": "video",
};

const SETTINGS_DEFAULTS = {
  mode: "dark",
  accent: "mono",
  tone: "baseline",
  panel: "opaque",
  type: "default",
  density: "comfortable",
  corners: "rounded",
  motion: "full",
  refresh: 2000,
  clock: "24",
  charts: "show",
  alerts: "off",
  promos: "show",
  appLimit: 12,
  appCols: "auto",
  tileSize: "regular",
  confirmService: "on",
  confirmRemove: "on",
  toast: 4000,
  widgets: { clock: true, perf: true, storage: true, net: true },
  order: [...WIDGET_ORDER],
  bgSource: "default",
  bgPosition: "center",
  bgFit: "cover",
  bgOverlay: 45,
  bgBlur: 0,
  bgBrightness: 100,
  bgAnimate: "on",
  bgLoop: "on",
  bgMime: "",
  bgName: "",
  customApps: [],
};

const CUSTOM_ICONS = [
  "fa-solid fa-link", "fa-solid fa-globe", "fa-solid fa-terminal",
  "fa-solid fa-folder-open", "fa-solid fa-server", "fa-solid fa-chart-line",
];

function cleanCustomApps(input) {
  if (!Array.isArray(input)) return [];
  const out = [];
  for (const item of input) {
    if (!item || typeof item !== "object") continue;
    const label = String(item.label || "").trim().slice(0, 40);
    let url;
    try { url = new URL(String(item.url || "")); } catch { continue; }
    if (!label || !["http:", "https:"].includes(url.protocol)) continue;
    out.push({ label, url: url.href, icon: CUSTOM_ICONS.includes(item.icon) ? item.icon : CUSTOM_ICONS[0] });
    if (out.length >= 12) break;
  }
  return out;
}

function clamp(value, min, max) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : min;
}

const LEGACY_SETTINGS_KEY = "pocketnode.settings";

const settings = (() => {
  let stored = {};
  let legacy = false;
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) stored = JSON.parse(raw) || {};
    else {
      const old = localStorage.getItem(LEGACY_SETTINGS_KEY);
      if (old) { stored = JSON.parse(old) || {}; legacy = true; }
    }
  } catch { stored = {}; legacy = false; }
  const merged = { ...SETTINGS_DEFAULTS, ...stored };
  merged.widgets = { ...SETTINGS_DEFAULTS.widgets, ...(stored.widgets || {}) };
  const order = Array.isArray(stored.order) ? [...new Set(stored.order.filter((key) => WIDGET_ORDER.includes(key)))] : [];
  merged.order = [...order, ...WIDGET_ORDER.filter((key) => !order.includes(key))];
  // earlier builds kept the clock card as its own switch
  if (stored.clockCard === "hide") merged.widgets.clock = false;
  merged.bgOverlay = clamp(merged.bgOverlay, 0, 80);
  merged.bgBlur = clamp(merged.bgBlur, 0, 24);
  merged.bgBrightness = clamp(merged.bgBrightness, 50, 130);
  merged.customApps = cleanCustomApps(stored.customApps);
  if (legacy) { // one-time move from the old app name; then drop the old key
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(merged));
      localStorage.removeItem(LEGACY_SETTINGS_KEY);
    } catch { /* keep the legacy copy if storage is unavailable */ }
  }
  return merged;
})();

const lightQuery = window.matchMedia("(prefers-color-scheme: light)");

function resolvedMode() {
  if (settings.mode === "system") return lightQuery.matches ? "light" : "dark";
  return settings.mode;
}

function applySettings() {
  const root = document.documentElement;
  root.dataset.mode = resolvedMode();
  root.dataset.accent = settings.accent;
  root.dataset.tone = root.dataset.mode === "light" ? "baseline" : settings.tone;
  root.dataset.panel = settings.panel;
  root.dataset.type = settings.type;
  root.dataset.density = settings.density;
  root.dataset.corners = settings.corners;
  root.dataset.motion = settings.motion;
  root.dataset.promos = settings.promos;
  root.dataset.charts = settings.charts;
  root.style.setProperty("--panel-alpha", PANEL_ALPHA[settings.panel] || PANEL_ALPHA.opaque);

  if (settings.appCols === "4" || settings.appCols === "6") root.setAttribute("data-appcols", settings.appCols);
  else root.removeAttribute("data-appcols");
  root.setAttribute("data-tile", settings.tileSize === "compact" ? "compact" : "regular");

  settings.order.forEach((key, index) => {
    const widget = $(`.home__side > .w-${key}`);
    if (widget) widget.style.order = String(index);
  });
  WIDGET_ORDER.forEach((key) => {
    const widget = $(`.home__side > .w-${key}`);
    if (widget) widget.hidden = !settings.widgets[key];
  });
}

function saveSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* storage full or private */ }
}

function rangeLabel(key, value) {
  return key === "bgBlur" ? `${value}px` : `${value}%`;
}

function paintSettings() {
  $$(".setting[data-setting]").forEach((group) => {
    const value = String(settings[group.dataset.setting]);
    $$("button[data-value]", group).forEach((button) => {
      button.setAttribute("aria-selected", String(button.dataset.value === value));
    });
  });
  $$("[data-range]").forEach((group) => {
    const input = $("input[type=range]", group);
    const output = $("output", group);
    if (!input) return;
    input.value = String(settings[group.dataset.range]);
    if (output) output.textContent = rangeLabel(group.dataset.range, settings[group.dataset.range]);
  });
  renderWidgets();
  renderCustomApps();
  paintBackgroundMeta();
}

const NUMERIC_SETTINGS = new Set(["refresh", "appLimit", "toast"]);

function setSetting(key, raw) {
  settings[key] = NUMERIC_SETTINGS.has(key) ? Number(raw) : raw;
  applySettings();
  saveSettings();
  paintSettings();
  if (key === "appLimit") renderHomeApps();
  if (key === "clock") tickClock();
  if (key === "refresh" && state.route !== "config") route();
  if (key.startsWith("bg")) applyBackground();
  if (key === "mode" || key === "accent") refreshConsoleTheme();
  if (key === "alerts" && raw === "on") requestAlertPermission();
}

/* ------------------------------------------------------------- background */

const MEDIA_DB = "pokettonode.media";
const MEDIA_STORE = "files";

function mediaDb() {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) { reject(new Error("IndexedDB unavailable")); return; }
    const request = indexedDB.open(MEDIA_DB, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(MEDIA_STORE)) request.result.createObjectStore(MEDIA_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function mediaGet(key) {
  const db = await mediaDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(MEDIA_STORE, "readonly").objectStore(MEDIA_STORE).get(key);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error);
  });
}

async function mediaPut(key, blob) {
  const db = await mediaDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(MEDIA_STORE, "readwrite").objectStore(MEDIA_STORE).put(blob, key);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function mediaDelete(key) {
  const db = await mediaDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(MEDIA_STORE, "readwrite").objectStore(MEDIA_STORE).delete(key);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

const LEGACY_MEDIA_DB = "pocketnode.media";
let mediaMigration = null;

// One-time move of the wallpaper blob from the old app name's database.
function mediaMigrate() {
  if (mediaMigration) return mediaMigration;
  mediaMigration = (async () => {
    if (!("indexedDB" in window)) return;
    const oldDb = await new Promise((resolve, reject) => {
      const request = indexedDB.open(LEGACY_MEDIA_DB, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(MEDIA_STORE)) request.result.createObjectStore(MEDIA_STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const blob = await new Promise((resolve, reject) => {
        const request = oldDb.transaction(MEDIA_STORE, "readonly").objectStore(MEDIA_STORE).get("bg");
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error);
      });
      if (!blob) return;
      if (!(await mediaGet("bg").catch(() => null))) await mediaPut("bg", blob);
      await new Promise((resolve) => {
        const request = oldDb.transaction(MEDIA_STORE, "readwrite").objectStore(MEDIA_STORE).delete("bg");
        request.onsuccess = () => resolve();
        request.onerror = () => resolve();
      });
    } finally {
      oldDb.close();
    }
  })().catch(() => {});
  return mediaMigration;
}

let bgUrl = null;
let bgVideo = null;

function applyBgLook() {
  const layer = $("#bg");
  const holder = $("#bg-media");
  if (!layer || !holder) return;
  layer.style.setProperty("--bg-overlay", String(settings.bgOverlay / 100));
  layer.style.setProperty("--bg-blur", `${settings.bgBlur}px`);
  layer.style.setProperty("--bg-brightness", String(settings.bgBrightness / 100));
  holder.style.setProperty("--bg-fit", settings.bgFit === "contain" ? "contain" : "cover");
  holder.style.setProperty("--bg-pos", BG_POS[settings.bgPosition] || "center");
}

function paintBackgroundMeta() {
  const name = $("#bg-name");
  const remove = $("#bg-remove");
  const meta = $("#bg-meta");
  if (!name) return;
  const kind = BG_KIND[settings.bgMime];
  name.textContent = settings.bgMime ? (settings.bgName || "stored media") : "No file selected";
  if (remove) remove.hidden = !settings.bgMime;
  if (meta) {
    meta.textContent = settings.bgSource === "custom" && kind
      ? (kind === "video" ? "video" : kind === "gif" ? "animated gif" : "image")
      : "default";
  }
}

async function applyBackground() {
  const layer = $("#bg");
  const holder = $("#bg-media");
  if (!layer || !holder) return;
  applyBgLook();
  if (bgUrl) { URL.revokeObjectURL(bgUrl); bgUrl = null; }
  bgVideo = null;

  if (settings.bgSource !== "custom") {
    layer.hidden = true;
    holder.replaceChildren();
    return;
  }

  await mediaMigrate();
  let blob = null;
  try { blob = await mediaGet("bg"); } catch { blob = null; }
  if (!blob) {
    layer.hidden = true;
    holder.replaceChildren();
    if (settings.bgSource !== "default") {
      settings.bgSource = "default";
      settings.bgMime = "";
      settings.bgName = "";
      saveSettings();
      paintSettings();
    }
    return;
  }

  bgUrl = URL.createObjectURL(blob);
  const kind = BG_KIND[blob.type] || BG_KIND[settings.bgMime] || "image";
  const animate = settings.bgAnimate === "on" && settings.motion !== "reduced";

  if (kind === "video") {
    const video = document.createElement("video");
    video.src = bgUrl;
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.loop = settings.bgLoop === "on";
    video.autoplay = animate;
    if (animate) video.play().catch(() => {});
    holder.replaceChildren(video);
    bgVideo = video;
  } else if (kind === "gif" && !animate) {
    // hold the first frame, so a still dashboard costs nothing
    const still = new Image();
    still.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = still.naturalWidth;
      canvas.height = still.naturalHeight;
      canvas.getContext("2d").drawImage(still, 0, 0);
      holder.replaceChildren(canvas);
    };
    still.src = bgUrl;
  } else {
    const image = new Image();
    image.src = bgUrl;
    image.alt = "";
    holder.replaceChildren(image);
  }
  layer.hidden = false;
}

document.addEventListener("visibilitychange", () => {
  if (!bgVideo) return;
  if (document.hidden) bgVideo.pause();
  else if (settings.bgAnimate === "on" && settings.motion !== "reduced") bgVideo.play().catch(() => {});
});

lightQuery.addEventListener("change", () => {
  if (settings.mode !== "system") return;
  applySettings();
  applyBgLook();
  applyBackground();
});

/* ------------------------------------------------------------ widget order */

function renderWidgets() {
  const list = $("#cfg-widgets");
  if (!list) return;
  list.innerHTML = settings.order.map((key, index) => `
    <li>
      <span class="widgets__name">${WIDGET_LABEL[key] || key}</span>
      <div class="widgets__order">
        <button class="icon-btn" type="button" data-move="${key}" data-dir="-1" aria-label="Move ${WIDGET_LABEL[key] || key} up"${index === 0 ? " disabled" : ""}><i class="fa-solid fa-chevron-up" aria-hidden="true"></i></button>
        <button class="icon-btn" type="button" data-move="${key}" data-dir="1" aria-label="Move ${WIDGET_LABEL[key] || key} down"${index === settings.order.length - 1 ? " disabled" : ""}><i class="fa-solid fa-chevron-down" aria-hidden="true"></i></button>
      </div>
      <div class="segmented" role="group" aria-label="${WIDGET_LABEL[key] || key}">
        <button type="button" data-widget="${key}" data-value="show" aria-selected="${settings.widgets[key]}">Show</button>
        <button type="button" data-widget="${key}" data-value="hide" aria-selected="${!settings.widgets[key]}">Hide</button>
      </div>
    </li>`).join("");
}

function renderCustomApps() {
  const list = $("#cfg-custom");
  if (!list) return;
  const apps = settings.customApps || [];
  list.innerHTML = apps.length ? apps.map((a, index) => `
    <li>
      <span class="widgets__name">${esc(a.label)}</span>
      <button class="icon-btn" type="button" data-del="${index}" aria-label="Remove ${esc(a.label)}"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
    </li>`).join("") : `<li><span class="widgets__name">No shortcuts yet.</span></li>`;
}

let customIcon = CUSTOM_ICONS[0];

$$("[data-custom-icon]").forEach((button) => {
  button.addEventListener("click", () => {
    customIcon = button.dataset.customIcon;
    $$("[data-custom-icon]").forEach((b) => b.setAttribute("aria-selected", String(b === button)));
  });
});

$("#cfg-custom-form")?.addEventListener("submit", (event) => {
  event.preventDefault();
  if ((settings.customApps || []).length >= 12) {
    toast("Shortcut limit is 12.");
    return;
  }
  const urlInput = $("#cfg-custom-url");
  const labelInput = $("#cfg-custom-label");
  const [app] = cleanCustomApps([{ label: labelInput.value, url: urlInput.value, icon: customIcon }]);
  if (!app) {
    toast("Enter a label and an http(s) URL.");
    return;
  }
  settings.customApps = [...(settings.customApps || []), app];
  saveSettings();
  renderCustomApps();
  renderHomeApps();
  urlInput.value = "";
  labelInput.value = "";
  urlInput.focus();
  toast("Shortcut added.");
});

$("#cfg-custom")?.addEventListener("click", (event) => {
  const del = event.target.closest("[data-del]");
  if (!del) return;
  settings.customApps.splice(Number(del.dataset.del), 1);
  saveSettings();
  renderCustomApps();
  renderHomeApps();
});

$("#cfg-widgets")?.addEventListener("click", (event) => {
  const move = event.target.closest("[data-move]");
  if (move) {
    const from = settings.order.indexOf(move.dataset.move);
    const to = from + Number(move.dataset.dir);
    if (from < 0 || to < 0 || to >= settings.order.length) return;
    settings.order.splice(from, 1);
    settings.order.splice(to, 0, move.dataset.move);
  } else {
    const toggle = event.target.closest("[data-widget]");
    if (!toggle) return;
    settings.widgets[toggle.dataset.widget] = toggle.dataset.value === "show";
  }
  applySettings();
  saveSettings();
  paintSettings();
});

/* ------------------------------------------------------- media + settings IO */

$("#bg-file")?.addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;
  if (!BG_KIND[file.type]) { toast("Use JPG, PNG, WebP, GIF, MP4 or WebM."); return; }
  if (file.size > BG_MAX) { toast(`That file is ${bytes(file.size)}; the limit is 12 MB.`); return; }
  try {
    await mediaPut("bg", file);
  } catch {
    toast("This browser refused to store the file.");
    return;
  }
  settings.bgMime = file.type;
  settings.bgName = file.name;
  settings.bgSource = "custom";
  applySettings();
  saveSettings();
  paintSettings();
  await applyBackground();
  toast("Background saved in this browser.");
});

$("#bg-remove")?.addEventListener("click", async () => {
  try { await mediaDelete("bg"); } catch { /* nothing stored */ }
  settings.bgSource = "default";
  settings.bgMime = "";
  settings.bgName = "";
  applySettings();
  saveSettings();
  paintSettings();
  await applyBackground();
  toast("Background removed.");
});

$("#bg-reset")?.addEventListener("click", () => {
  $("#bg-remove")?.click();
});

const IMPORT_KEYS = {
  mode: ["dark", "light", "system"],
  accent: ["mono", "blue", "green", "amber", "rose"],
  tone: ["baseline", "dim"],
  panel: ["opaque", "soft", "glass"],
  type: ["default", "large"],
  density: ["comfortable", "compact"],
  corners: ["rounded", "square"],
  motion: ["full", "reduced"],
  refresh: [2000, 5000, 10000],
  clock: ["12", "24"],
  charts: ["show", "hide"],
  alerts: ["on", "off"],
  promos: ["show", "hide"],
  appLimit: [6, 12, 16],
  appCols: ["auto", "4", "6"],
  tileSize: ["regular", "compact"],
  confirmService: ["on", "off"],
  confirmRemove: ["on", "off"],
  toast: [2000, 4000, 8000],
  bgSource: ["default", "custom"],
  bgPosition: ["center", "top", "bottom", "left", "right"],
  bgFit: ["cover", "contain"],
  bgAnimate: ["on", "off"],
  bgLoop: ["on", "off"],
};

function sanitiseSettings(input) {
  const clean = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return clean;
  Object.entries(IMPORT_KEYS).forEach(([key, allowed]) => {
    if (!(key in input)) return;
    const match = allowed.find((option) => String(option) === String(input[key]));
    if (match !== undefined) clean[key] = match;
  });
  const RANGES = { bgOverlay: [0, 80], bgBlur: [0, 24], bgBrightness: [50, 130] };
  Object.entries(RANGES).forEach(([key, [min, max]]) => {
    if (!(key in input)) return;
    const number = Number(input[key]);
    if (Number.isFinite(number)) clean[key] = clamp(Math.round(number), min, max);
  });
  if (input.widgets && typeof input.widgets === "object" && !Array.isArray(input.widgets)) {
    const widgets = {};
    WIDGET_ORDER.forEach((key) => {
      if (typeof input.widgets[key] === "boolean") widgets[key] = input.widgets[key];
    });
    if (Object.keys(widgets).length) clean.widgets = widgets;
  }
  if ("customApps" in input) clean.customApps = cleanCustomApps(input.customApps);
  if (Array.isArray(input.order)) {
    const order = [...new Set(input.order.filter((key) => WIDGET_ORDER.includes(key)))];
    if (order.length) clean.order = [...order, ...WIDGET_ORDER.filter((key) => !order.includes(key))];
  }
  return clean;
}

function previewValue(value) {
  const text = typeof value === "object" ? JSON.stringify(value) : String(value);
  return text.length > 34 ? `${text.slice(0, 33)}…` : text;
}

let pendingImport = null;

$("#cfg-export")?.addEventListener("click", () => {
  const payload = {
    app: "pokettonode",
    version: 1,
    exported: new Date().toISOString(),
    note: "Preferences only. Background media and device data stay on the device.",
    settings: { ...settings, bgSource: "default", bgMime: "", bgName: "" },
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `pokettonode-settings-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  toast("Settings exported.");
});

$("#cfg-import")?.addEventListener("click", () => $("#cfg-import-file")?.click());

$("#cfg-import-file")?.addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;
  let payload;
  try {
    payload = JSON.parse(await file.text());
  } catch {
    toast("That file is not valid JSON.");
    return;
  }
  const source = payload?.settings && typeof payload.settings === "object" ? payload.settings : payload;
  const clean = sanitiseSettings(source);
  const changed = Object.keys(clean).filter((key) => JSON.stringify(clean[key]) !== JSON.stringify(settings[key]));
  if (!Object.keys(clean).length) { toast("Nothing in that file matches a PokettoNode setting."); return; }
  if (!changed.length) { toast("Those settings already match this browser."); return; }

  pendingImport = clean;
  $("#import-summary").textContent = `${changed.length} ${changed.length === 1 ? "setting" : "settings"} will change. Everything else keeps its current value.`;
  $("#import-keys").innerHTML = changed
    .map((key) => `<li><b>${esc(key)}</b><span>${esc(previewValue(settings[key]))} → ${esc(previewValue(clean[key]))}</span></li>`)
    .join("");
  $("#import-dialog").showModal();
});

$("#import-cancel")?.addEventListener("click", () => {
  pendingImport = null;
  $("#import-dialog").close();
});

$("#import-apply")?.addEventListener("click", async () => {
  if (!pendingImport) return;
  Object.assign(settings, pendingImport);
  pendingImport = null;
  $("#import-dialog").close();
  applySettings();
  saveSettings();
  paintSettings();
  await applyBackground();
  renderHomeApps();
  tickClock();
  toast("Settings imported.");
});

$$("[data-range]").forEach((group) => {
  const key = group.dataset.range;
  const input = $("input[type=range]", group);
  const output = $("output", group);
  if (!input) return;
  input.addEventListener("input", () => {
    settings[key] = Number(input.value);
    if (output) output.textContent = rangeLabel(key, settings[key]);
    applyBgLook();
  });
  input.addEventListener("change", saveSettings);
});

/* ------------------------------------------------------------- formatting */

function bytes(value) {
  if (!value && value !== 0) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = value;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
}

function pct(value) {
  if (value === null || value === undefined) return "—";
  return `${value.toFixed(value < 10 ? 1 : 0)}%`;
}

function duration(seconds) {
  if (seconds === null || seconds === undefined) return "—";
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

function clock(ts) {
  return new Date(ts * 1000).toLocaleTimeString("en-GB", { hour12: false, hour: "2-digit", minute: "2-digit" });
}

function clockSeconds(ts) {
  return new Date(ts * 1000).toLocaleTimeString("en-GB", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function esc(text) {
  return String(text ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

let toastTimer = null;
function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, settings.toast);
}

function notify(title, body) {
  if ("Notification" in window && Notification.permission === "granted") {
    try {
      new Notification(title, { body });
      return;
    } catch { /* fall through to the in-page toast */ }
  }
  toast(`${title}: ${body}`);
}

function requestAlertPermission() {
  if (!("Notification" in window)) {
    toast("This browser does not support notifications.");
    return;
  }
  if (Notification.permission === "granted") {
    toast("Alerts on");
    return;
  }
  Notification.requestPermission().then((permission) => {
    if (permission === "granted") toast("Alerts on");
    else {
      settings.alerts = "off";
      saveSettings();
      paintSettings();
      toast("Notifications were not granted.");
    }
  }).catch(() => {});
}

// While alerts are on, compare services/disk against the last poll and speak
// up once when something crosses a threshold. Runs on every page.
const alertState = { running: null, diskLow: false };

async function watchAlerts() {
  if (settings.alerts !== "on") {
    alertState.running = null;
    return;
  }
  let snap;
  try {
    snap = (await api("/api/overview")).snapshot;
  } catch { return; }
  if (!snap?.services) return;

  const runningNow = new Set(snap.services.filter((s) => s.state === "running").map((s) => s.name));
  if (alertState.running) {
    for (const name of alertState.running) {
      if (!runningNow.has(name)) notify("Service stopped", `${name} is no longer running`);
    }
  }
  alertState.running = runningNow;
  $("#nav-services").hidden = snap.services.length - runningNow.size === 0;

  if (snap.disk?.total) {
    const freePct = (snap.disk.free / snap.disk.total) * 100;
    if (freePct < 10 && !alertState.diskLow) {
      alertState.diskLow = true;
      notify("Disk almost full", `${bytes(snap.disk.free)} free (${pct(freePct)}).`);
    } else if (freePct >= 15) {
      alertState.diskLow = false;
    }
  }
}

setInterval(watchAlerts, 10000);

/* ---------------------------------------------------------------- routing */

function every(fn, ms) {
  fn();
  const id = setInterval(fn, ms);
  state.timers.push(id);
}

function clearTimers() {
  state.timers.forEach(clearInterval);
  state.timers.forEach(clearTimeout);
  state.timers = [];
}

function tickClock() {
  const now = new Date();
  const twelveHour = settings.clock === "12";
  $("#home-clock").textContent = now.toLocaleTimeString("en-GB", {
    hour12: twelveHour,
    hour: twelveHour ? "numeric" : "2-digit",
    minute: "2-digit",
  });
  $("#home-date").textContent = now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
}

function selectFilter(value) {
  state.filter = value;
  $$("[data-filter]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.filter === value)));
}

function route() {
  const raw = location.hash.replace(/^#\/?/, "");
  const [name, search] = raw.split("?");
  const routeName = name || "overview";
  state.route = ["overview", "system", "services", "store", "activity", "console", "chat", "files", "config"].includes(routeName) ? routeName : "overview";

  if (state.route === "store") {
    const q = new URLSearchParams(search || "").get("q");
    if (q !== null) {
      state.query = q;
      selectFilter("catalog");
      const input = $("#store-q");
      if (input) input.value = q;
    }
  }

  $$(".view").forEach((view) => { view.hidden = view.dataset.view !== state.route; });
  $$("[data-route]").forEach((a) => {
    if (a.dataset.route === state.route) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  clearTimers();
  if (state.route === "overview") {
    every(loadOverview, settings.refresh);
    state.timers.push(setInterval(tickClock, 1000));
    tickClock();
    loadHomeApps();
  }
  if (state.route === "system") {
    every(loadOverview, settings.refresh);
    every(loadPower, 5000);
  }
  if (state.route === "services") every(() => { loadServices(); loadCron(); }, 3000);
  if (state.route === "store") loadStore();
  if (state.route === "activity") every(() => { loadJobs(); loadLogs(); }, 3000);
  if (state.route === "console") consoleOpen();
  if (state.route === "chat") chatOpen();
  if (state.route === "files") loadFiles(state.filePath || "");
  if (state.route === "config") {
    paintSettings();
    loadConfig();
  }
  window.scrollTo({ top: 0 });
}

window.addEventListener("hashchange", route);
document.addEventListener("click", (event) => {
  const go = event.target.closest("[data-go]");
  if (go) location.hash = `#/${go.dataset.go}`;
});

/* ------------------------------------------------------------------- api */

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    ...options,
  });
  if (response.status === 401 && location.pathname !== "/login.html") location.assign("/login.html");
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || `request failed (${response.status})`);
  }
  return response.json();
}

/* -------------------------------------------------------------- overview */

async function loadOverview() {
  let data;
  try {
    data = await api("/api/overview");
  } catch (error) {
    $("#ov-finding").textContent = "Cannot reach the pokettonode service on this device.";
    $("#ov-stamp").textContent = "offline";
    console.error(error);
    return;
  }
  const { snapshot: snap, series } = data;
  if (!snap || !snap.identity) return;
  state.overview = data;

  const id = snap.identity;
  const running = snap.services.filter((s) => s.state === "running");
  const sshd = snap.services.find((s) => s.name === "sshd");
  const diskUsed = snap.disk.total ? (snap.disk.used / snap.disk.total) * 100 : 0;
  const memUsed = snap.mem.total ? (snap.mem.used / snap.mem.total) * 100 : 0;
  const stopped = snap.services.length - running.length;
  const wifi = snap.net.find((n) => n.iface === "wlan0");
  const stamp = `Updated ${clock(snap.sampled_at)}`;
  const cpuPeak = series.length ? Math.max(...series.map((p) => p.cpu)) : 0;

  $("#nav-services").hidden = stopped === 0;
  $("#ov-stamp").textContent = stamp;
  $("#sys-stamp").textContent = stamp;

  /* home */
  const cell = snap.net.find((n) => n.iface !== "wlan0");
  $("#home-device-meta").textContent = `${snap.net.length} ${snap.net.length === 1 ? "interface" : "interfaces"}`;
  $("#home-net").innerHTML = [
    ["wlan0", wifi ? wifi.ip : "no address"],
    ["Cellular", cell ? cell.ip : "not present"],
    ["Link", wifi ? "up" : "down"],
    ["Hostname", id.hostname],
    ["Uptime", duration(snap.uptime)],
  ].map(([k, v]) => `<li><span class="k">${k}</span><span class="v">${esc(v)}</span></li>`).join("");

  $("#home-svc-note").textContent = sshd && sshd.state === "running"
    ? `sshd up ${duration(sshd.up_seconds)} · ${snap.ssh_sessions} SSH ${snap.ssh_sessions === 1 ? "session" : "sessions"} · ${running.length} of ${snap.services.length} services up.`
    : "sshd is not supervised on this device.";

  $("#home-disk-meta").textContent = `${pct(diskUsed)} used`;
  $("#home-disk-bar").style.width = `${Math.min(diskUsed, 100).toFixed(1)}%`;
  $("#home-disk-note").textContent = `${bytes(snap.disk.used)} of ${bytes(snap.disk.total)} · ${bytes(snap.disk.free)} free`;

  $("#perf-note").textContent = `${snap.cpu.processes} processes · ${pct(cpuPeak)} peak`;

  if (window.Charts) {
    Charts.ring($("#ring-cpu"), { value: Math.min(snap.cpu.usage, 100) / 100, label: pct(snap.cpu.usage), sub: "CPU", size: 108, stroke: 8 });
    Charts.ring($("#ring-ram"), { value: Math.min(memUsed, 100) / 100, label: pct(memUsed), sub: "RAM", size: 108, stroke: 8 });
  }

  /* system */
  $("#ov-finding").textContent = [
    sshd && sshd.state === "running" ? `sshd up ${duration(sshd.up_seconds)}` : "sshd is not supervised here",
    `${snap.ssh_sessions} SSH ${snap.ssh_sessions === 1 ? "session" : "sessions"}`,
    `${pct(memUsed)} memory in use`,
  ].join(" · ");

  $("#k-uptime").textContent = duration(snap.uptime);
  $("#k-uptime-meta").textContent = `since ${clock(snap.boot_at)} · Android ${id.android}`;

  $("#k-mem").textContent = pct(memUsed);
  $("#k-mem-meta").textContent = `${bytes(snap.mem.used)} of ${bytes(snap.mem.total)}`;

  $("#k-disk").textContent = pct(diskUsed);
  $("#k-disk-meta").textContent = `${bytes(snap.disk.free)} free of ${bytes(snap.disk.total)}`;

  $("#k-ssh").textContent = String(snap.ssh_sessions);
  $("#k-ssh-meta").textContent = `${running.length} of ${snap.services.length} services up`;

  renderChart(series);
  renderServices(snap.services);
  renderNet(snap);
  renderCores(snap.cpu);
  renderStorage(snap);
  renderProcesses(snap.top);

  const cpu = series.map((p) => p.cpu);
  $("#cpu-now").textContent = pct(snap.cpu.usage);
  $("#cpu-peak").textContent = pct(cpu.length ? Math.max(...cpu) : 0);
  $("#cpu-procs").textContent = String(snap.cpu.processes);
}

// Fresh chart host per poll: charts.js observers die with the old node.
function chartHost(el) {
  const box = document.createElement("div");
  box.className = "chart__box";
  el.replaceChildren(box);
  return box;
}

function renderChart(series) {
  const el = $("#cpu-chart");
  if (!el || !window.Charts || !series.length) return;

  const values = series.map((p) => p.cpu);
  const peak = Math.max(...values);
  // Fit the axis to the window instead of a flat 0-100% plot.
  const ceiling = [1, 2, 5, 10, 20, 25, 50, 100].find((step) => step >= peak * 1.2) || 100;
  const ticks = [0, 1, 2, 3, 4].map((n) => (ceiling / 4) * n);

  Charts.line(chartHost(el), {
    labels: series.map((p) => clockSeconds(p.t)),
    series: [{ name: "One core", values }],
    height: Math.max(180, Math.min(208, Math.round((el.clientWidth || 600) * 0.3))),
    fill: true,
    max: ceiling,
    yTicks: ticks,
    tickFormat: (v) => `${v.toFixed(Number.isInteger(v) ? 0 : 1)}%`,
    format: (v) => `${v.toFixed(1)}%`,
  });
}

/* -------------------------------------------------------------- services */

async function loadPower() {
  let data;
  try { data = await api("/api/power"); } catch { return; }
  const battery = data.battery || {};
  const fmt = (value, unit = "") => (value === null || value === undefined || value === "" ? "—" : `${value}${unit}`);
  if (battery.available) {
    $("#power-meta").textContent = battery.source === "termux-api" ? "Termux:API" : "sysfs";
    fillKV("#power-kv", [
      ["Level", `${battery.percentage}%`],
      ["Status", battery.status || "—"],
      ["Plugged", battery.plugged === true || battery.plugged === "true" ? "yes" : battery.plugged ? String(battery.plugged) : "no"],
      ["Temperature", fmt(battery.temperature, " °C")],
      ["Health", battery.health || "—"],
      ["Voltage", fmt(battery.voltage, " mV")],
    ]);
  } else {
    $("#power-meta").textContent = "unavailable";
    fillKV("#power-kv", [
      ["Battery", "unavailable on this device"],
      ["Hint", battery.hint || "Install Termux:API for battery readings."],
    ]);
  }
  const wake = data.wakelock || {};
  const btn = $("#wakelock-btn");
  btn.disabled = !wake.supported;
  $("#wakelock-label").textContent = wake.active ? "Wake lock: on" : "Wake lock: off";
  $("#wakelock-note").textContent = wake.supported
    ? (wake.active ? "CPU stays awake while plugged in." : "Off: the CPU may sleep to save battery.")
    : "termux-wake-lock not found (install termux-api)";
}

$("#wakelock-btn")?.addEventListener("click", async () => {
  const btn = $("#wakelock-btn");
  const turningOn = !btn.disabled && $("#wakelock-label").textContent !== "Wake lock: on";
  btn.disabled = true;
  try {
    await api("/api/power/wakelock", { method: "POST", body: JSON.stringify({ enabled: turningOn }) });
    toast(turningOn ? "Wake lock on" : "Wake lock off");
  } catch (error) {
    toast(`Wake lock: ${error.message}`);
  }
  await loadPower();
});

async function loadServices() {
  let data;
  let overview;
  try {
    [data, overview] = await Promise.all([api("/api/services"), api("/api/overview")]);
  } catch (error) {
    $("#svc-finding").textContent = "Cannot reach the pokettonode service on this device.";
    console.error(error);
    return;
  }

  const services = data.services;
  const snap = overview.snapshot;
  const running = services.filter((svc) => svc.state === "running").length;
  $("#svc-finding").textContent =
    `${running} of ${services.length} supervised ${services.length === 1 ? "service" : "services"} running · runit restarts on exit`;

  $("#svc-table tbody").innerHTML = services.map((svc) => {
    const up = svc.state === "running";
    const action = up ? "restart" : "start";
    const busy = state.busy.has(svc.name);
    return `<tr>
      <td class="name">${esc(svc.name)}<span class="table__sub">${esc(svc.raw)}</span></td>
      <td><span class="state ${up ? "" : "state--stopped"}"><span class="state__dot"></span>${up ? "running" : "stopped"}</span></td>
      <td class="num">${svc.pid ?? "—"}</td>
      <td class="num">${up ? duration(svc.up_seconds) : "—"}</td>
      <td class="num"><button class="btn btn--text" type="button" data-svc="${esc(svc.name)}" data-action="${action}"${busy ? " disabled" : ""}>${busy ? `${action}…` : action}</button></td>
    </tr>`;
  }).join("");

  $("#net-kv").innerHTML = snap.net
    .map((n) => `<li><span class="k">${esc(n.iface)}</span><span class="v">${esc(n.ip)}</span></li>`)
    .join("");

  $("#sess-kv").innerHTML = [
    ["Open sessions", `${snap.ssh_sessions} SSH`],
    ["Hostname", snap.identity.hostname],
    ["Uptime", duration(snap.uptime)],
    ["Booted", clock(snap.boot_at)],
  ].map(([k, v]) => `<li><span class="k">${esc(k)}</span><span class="v">${esc(v)}</span></li>`).join("");
}

$("#svc-table").addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-svc]");
  if (!button || button.disabled) return;
  const name = button.dataset.svc;
  const action = button.dataset.action;
  if (action === "restart" && settings.confirmService === "on" && !confirm(`Restart ${name}? Open sessions on it will drop.`)) return;
  state.busy.add(name);
  button.disabled = true;
  button.textContent = `${action}…`;
  try {
    const result = await api("/api/services", {
      method: "POST",
      body: JSON.stringify({ name, action }),
    });
    toast(result.ok
      ? `${name} ${action === "restart" ? "restarted" : "started"}`
      : `${name}: ${result.output || "the action failed"}`);
  } catch (error) {
    toast(`${name}: ${error.message}`);
  } finally {
    state.busy.delete(name);
    loadServices();
  }
});

function renderServices(services) {
  const list = $("#ov-services");
  if (!services.length) {
    list.innerHTML = `<li class="row"><span class="row__meta">No supervised service in $PREFIX/var/service</span></li>`;
    return;
  }
  list.innerHTML = services.map((svc) => `
    <li class="row">
      <div class="row__main">
        <div class="row__name">${esc(svc.name)}</div>
        <div class="row__meta">${svc.pid ? `pid ${svc.pid}` : "no process"}</div>
      </div>
      <span class="state ${svc.state === "running" ? "" : "state--stopped"}">
        <span class="state__dot"></span>${svc.state === "running" ? duration(svc.up_seconds) : "stopped"}
      </span>
    </li>`).join("");
}

function renderNet(snap) {
  const rows = [
    ...snap.net.map((n) => [n.iface, n.ip]),
    ["Hostname", snap.identity.hostname],
    ["Machine", snap.identity.machine],
    ["Booted", clock(snap.boot_at)],
  ];
  $("#ov-net").innerHTML = rows
    .map(([k, v]) => `<li><span class="k">${esc(k)}</span><span class="v">${esc(v)}</span></li>`)
    .join("");
}

function renderCores(cpu) {
  const el = $("#cores");
  const max = cpu.max || Math.max(...cpu.freqs, 1);
  const peak = Math.max(...cpu.freqs, 0);
  const peakAt = cpu.freqs.indexOf(peak);
  const ghz = cpu.freqs.map((f) => (f ? f / 1e9 : 0));

  $("#cores-meta").textContent = `${cpu.count} cores · ceiling ${(max / 1e9).toFixed(2)} GHz`;
  $("#cores-note").textContent = peak
    ? `cpufreq read · core ${peakAt} at the ceiling`
    : "cpufreq read, no core at the ceiling";

  if (!window.Charts) return;
  Charts.bars(chartHost(el), {
    labels: ghz.map((_, i) => String(i)),
    values: ghz,
    height: 148,
    highlight: peakAt,
    format: (v) => `${v.toFixed(2)} GHz`,
    tickFormat: (v) => v.toFixed(1),
  });
}

function renderStorage(snap) {
  const used = snap.disk.total ? (snap.disk.used / snap.disk.total) * 100 : 0;
  $("#storage-bar").style.width = `${Math.min(used, 100).toFixed(1)}%`;
  $("#storage-meta").textContent = `${pct(used)} used`;
  $("#storage-kv").innerHTML = [
    ["Capacity", bytes(snap.disk.total)],
    ["Used", bytes(snap.disk.used)],
    ["Free", bytes(snap.disk.free)],
    ["Swap", `${bytes(snap.mem.swap_used)} of ${bytes(snap.mem.swap_total)}`],
    ["Available memory", bytes(snap.mem.available)],
  ].map(([k, v]) => `<li><span class="k">${k}</span><span class="v">${v}</span></li>`).join("");
}

function renderProcesses(rows) {
  const body = $("#ov-procs tbody");
  if (!rows.length) {
    body.innerHTML = `<tr><td colspan="3" class="row__meta">No process memory readable</td></tr>`;
    return;
  }
  body.innerHTML = rows.map((p) => `
    <tr>
      <td class="name">${esc(p.name)}</td>
      <td class="num">${p.pid}</td>
      <td class="num">${bytes(p.rss)}</td>
    </tr>`).join("");
}

/* ------------------------------------------------------------------ home */

// Home shows launchable tools only; the store lists everything.
const HOME_APPS = [
  ["python", "fa-brands fa-python"], ["nodejs", "fa-brands fa-node-js"],
  ["git", "fa-brands fa-git-alt"], ["openssh", "fa-solid fa-key"],
  ["fastfetch", "fa-solid fa-microchip"], ["nano", "fa-solid fa-file-lines"],
  ["curl", "fa-solid fa-arrow-right-arrow-left"], ["make", "fa-solid fa-hammer"],
  ["clang", "fa-solid fa-c"], ["starship", "fa-solid fa-rocket"],
  ["proot-distro", "fa-solid fa-cube"], ["nginx", "fa-solid fa-globe"],
  ["tmux", "fa-solid fa-table-columns"], ["sqlite", "fa-solid fa-database"],
  ["jq", "fa-solid fa-code"], ["rsync", "fa-solid fa-arrows-rotate"],
];

async function loadHomeApps() {
  if (state.installed) { renderHomeApps(); return; }
  let installed, catalog;
  try {
    [installed, catalog] = await Promise.all([
      api("/api/store?filter=installed"),
      api("/api/store"),
    ]);
  } catch { return; }

  const byName = new Map(installed.packages.map((pkg) => [pkg.name, pkg]));
  const names = new Set(byName.keys());
  state.installed = HOME_APPS
    .filter(([name]) => byName.has(name))
    .map(([name, icon]) => ({ ...byName.get(name), icon }));

  // a package whose base is already installed (nodejs-lts beside nodejs) is not offered again
  const icon = (name) => (HOME_APPS.find(([n]) => n === name) || [, "fa-solid fa-cube"])[1];
  state.available = catalog.packages
    .filter((pkg) => !pkg.installed && ![...names].some((n) => pkg.name === n || pkg.name.startsWith(`${n}-`)))
    .slice(0, 6)
    .map((pkg) => ({ ...pkg, icon: icon(pkg.name) }));

  renderHomeApps();
}

function renderHomeApps() {
  const customAll = settings.customApps || [];
  if (!state.installed && !customAll.length) return;
  const query = $("#home-q")?.value.trim().toLowerCase() ?? "";
  const all = state.installed || [];
  const matches = query ? all.filter((pkg) => pkg.name.includes(query)) : all;
  const customMatches = query ? customAll.filter((a) => a.label.toLowerCase().includes(query)) : customAll;
  // the trailing "All packages" tile is part of the row count, so every row stays full
  const shown = query ? matches : matches.slice(0, Math.max(1, settings.appLimit - 1));

  $("#home-count").textContent = (query
    ? `${matches.length} of ${all.length}`
    : `${all.length} installed`) + (customAll.length ? ` · ${customAll.length} shortcuts` : "");
  $("#home-empty").hidden = matches.length > 0 || customMatches.length > 0 || !query;

  $("#home-apps").innerHTML = shown.map((pkg) => `
    <li class="app">
      <a class="app__tile" href="#/store?q=${encodeURIComponent(pkg.name)}">
        <span class="app__icon"><i class="${pkg.icon}" aria-hidden="true"></i></span>
        <span class="app__name">${esc(pkg.name)}</span>
        <span class="app__meta">${esc(pkg.version || "installed")}</span>
      </a>
    </li>`).join("") + customMatches.map((a) => `
    <li class="app">
      <a class="app__tile" href="${esc(a.url)}" target="_blank" rel="noopener">
        <span class="app__icon"><i class="${esc(a.icon)}" aria-hidden="true"></i></span>
        <span class="app__name">${esc(a.label)}</span>
        <span class="app__meta">${esc((() => { try { return new URL(a.url).hostname; } catch { return a.url; } })())}</span>
      </a>
    </li>`).join("") + (query ? "" : `
    <li class="app">
      <a class="app__tile app__tile--all" href="#/store">
        <span class="app__icon"><i class="fa-solid fa-boxes-stacked" aria-hidden="true"></i></span>
        <span class="app__name">All packages</span>
        <span class="app__meta">apt repository</span>
      </a>
    </li>`);

  const available = state.available || [];
  $("#home-avail-count").textContent = `${available.length} from the repository`;
  $("#home-avail").innerHTML = available.map((pkg) => `
    <li class="app">
      <a class="app__tile app__tile--get" href="#/store?q=${encodeURIComponent(pkg.name)}">
        <span class="app__icon"><i class="${pkg.icon}" aria-hidden="true"></i></span>
        <span class="app__name">${esc(pkg.name)}</span>
        <span class="app__meta">${esc(pkg.description || "in the store")}</span>
      </a>
    </li>`).join("");
}

$("#home-q")?.addEventListener("input", renderHomeApps);

$("#store-q")?.addEventListener("input", (event) => {
  state.query = event.target.value.trim();
  if (state.filter === "installed") selectFilter("catalog");
  clearTimeout(state.queryTimer);
  state.queryTimer = setTimeout(() => { if (state.route === "store") loadStore(); }, 220);
});

$$(".segmented button").forEach((button) => {
  button.addEventListener("click", () => {
    $$(".segmented button").forEach((b) => b.setAttribute("aria-selected", String(b === button)));
    state.filter = button.dataset.filter;
    if (state.route === "store") loadStore();
  });
});

/* ----------------------------------------------------------------- store */

async function loadStore() {
  const params = new URLSearchParams();
  if (state.filter === "installed") params.set("filter", "installed");
  else if (state.query) params.set("q", state.query);

  let data;
  try {
    data = await api(`/api/store?${params.toString()}`);
  } catch (error) {
    $("#store-count").textContent = "unavailable";
    console.error(error);
    return;
  }

  const packages = data.packages;
  const installedView = state.filter === "installed";

  $("#store-heading").textContent = installedView
    ? "Installed packages"
    : state.query
      ? `Matches for “${state.query}”`
      : "Suggested for a server";
  $("#store-count").textContent = `${packages.length} ${packages.length === 1 ? "package" : "packages"}`;

  if (!packages.length) {
    $("#store-list").innerHTML = `<li class="pkg"><div class="pkg__main"><div class="pkg__desc">${installedView ? "No package is installed." : "No package matches that search."}</div></div></li>`;
    return;
  }

  const methodLabel = { npm: "npm", pip: "pip", script: "install script" };
  $("#store-list").innerHTML = packages.map((pkg) => `
    <li class="pkg">
      <div class="pkg__main">
        <div class="pkg__name">${esc(pkg.label || pkg.name)}${pkg.version ? ` <span class="pkg__version">${esc(pkg.version)}</span>` : ""}${pkg.external ? ` <span class="tag">${esc(methodLabel[pkg.method] || pkg.method)}</span>` : ""}</div>
        <div class="pkg__desc">${esc(pkg.description || (pkg.installed ? "installed" : "in the Termux repository"))}</div>
      </div>
      <div class="pkg__side">
        ${pkg.installed
          ? `<span class="tag">installed</span><button class="btn btn--text" type="button" ${pkg.external ? `data-remove-ext="${esc(pkg.name)}"` : `data-remove="${esc(pkg.name)}"`}>Remove</button>`
          : `<button class="btn btn--tonal btn--sm" type="button" ${pkg.external ? `data-install-ext="${esc(pkg.name)}"` : `data-install="${esc(pkg.name)}"`}>Install</button>`}
      </div>
    </li>`).join("");
}

function renderJob(job) {
  $("#job-title").textContent = `${job.kind === "remove" ? "Remove" : "Install"} ${job.package}`;
  $("#job-state").textContent = job.status;
  $("#job-log").textContent = job.log.length ? job.log.join("\n") : "starting…";
}

async function followJob(id) {
  for (let i = 0; i < 200; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 900));
    let job;
    try { job = await api(`/api/jobs/${id}`); } catch { return; }
    if (state.job && state.job.id === id) { state.job = job; renderJob(job); }
    if (job.status !== "running") {
      toast(`${job.package}: ${job.status}`);
      state.installed = null;
      if (state.route === "store") loadStore();
      if (state.route === "overview") loadHomeApps();
      if (state.route === "activity") loadJobs();
      return;
    }
  }
}

$("#store-list").addEventListener("click", async (event) => {
  const extInstall = event.target.closest("button[data-install-ext]");
  const extRemove = event.target.closest("button[data-remove-ext]");
  const external = Boolean(extInstall || extRemove);
  const install = extInstall || event.target.closest("button[data-install]");
  const remove = extRemove || event.target.closest("button[data-remove]");
  const button = install || remove;
  if (!button || button.disabled) return;

  const name = external
    ? (extInstall ? extInstall.dataset.installExt : extRemove.dataset.removeExt)
    : (install ? install.dataset.install : remove.dataset.remove);
  const action = install ? "install" : "remove";
  if (remove && settings.confirmRemove === "on" && !confirm(`Remove ${name} from this device?`)) return;
  const label = install ? "Installing…" : "Removing…";
  const original = button.textContent;
  button.disabled = true;
  button.textContent = label;

  try {
    const { job } = await api("/api/store", {
      method: "POST",
      body: JSON.stringify({ package: name, action, ...(external ? { source: "external" } : {}) }),
    });
    state.job = job;
    renderJob(job);
    toast(`${install ? "Installing" : "Removing"} ${name}`);
    followJob(job.id);
  } catch (error) {
    toast(`${name}: ${error.message}`);
    button.disabled = false;
    button.textContent = original;
  }
});

/* ---------------------------------------------------------------- config */

$$(".setting[data-setting]").forEach((group) => {
  group.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-value]");
    if (!button || button.dataset.widget) return;
    setSetting(group.dataset.setting, button.dataset.value);
  });
});

$("#cfg-reset")?.addEventListener("click", async () => {
  Object.assign(settings, SETTINGS_DEFAULTS);
  settings.widgets = { ...SETTINGS_DEFAULTS.widgets };
  settings.order = [...WIDGET_ORDER];
  settings.customApps = [...SETTINGS_DEFAULTS.customApps];
  applySettings();
  saveSettings();
  paintSettings();
  renderHomeApps();
  await applyBackground();
  if (state.route === "config") loadConfig();
  toast("Preferences reset to defaults");
});

/* -------------------------------------------------------------- activity */

async function loadJobs() {
  let data;
  try { data = await api("/api/jobs"); } catch { return; }
  const jobs = data.jobs;
  const running = jobs.filter((j) => j.status === "running").length;
  $("#act-finding").textContent = jobs.length
    ? `${jobs.length} package ${jobs.length === 1 ? "job" : "jobs"} this session · ${running} running`
    : "No package job has run since this service started.";

  const body = $("#jobs tbody");
  if (!jobs.length) {
    body.innerHTML = `<tr><td colspan="5" class="row__meta">Installs started from the store appear here</td></tr>`;
    return;
  }
  body.innerHTML = jobs.map((job) => {
    const elapsed = (job.finished_at ?? Math.floor(Date.now() / 1000)) - job.started_at;
    const selected = state.selectedJob === job.id ? ' style="background:var(--hover)"' : "";
    return `<tr data-job="${esc(job.id)}"${selected}>
      <td class="num">${clock(job.started_at)}</td>
      <td class="name">${esc(job.package)}</td>
      <td>${esc(job.kind)}</td>
      <td>${esc(job.status)}</td>
      <td class="num">${duration(elapsed)}</td>
    </tr>`;
  }).join("");

  if (state.selectedJob) {
    const job = jobs.find((j) => j.id === state.selectedJob);
    if (job) $("#act-log").textContent = job.log.join("\n") || "no output";
  }
}

async function loadFiles(path) {
  state.filePath = path || "";
  let data;
  try {
    data = await api(`/api/files?path=${encodeURIComponent(state.filePath)}`);
  } catch {
    $("#files-list").innerHTML = `<p class="card__note">Cannot read this folder.</p>`;
    return;
  }
  const segments = data.path ? data.path.split("/") : [];
  $("#files-path").textContent = data.path ? `~/${data.path}` : "Home";
  $("#files-crumbs").innerHTML =
    `<button class="files__crumb" type="button" data-path="">Home</button>` +
    segments.map((seg, i) => {
      const p = segments.slice(0, i + 1).join("/");
      return `<span aria-hidden="true">/</span><button class="files__crumb" type="button" data-path="${esc(p)}">${esc(seg)}</button>`;
    }).join("");

  const join = (name) => (data.path ? `${data.path}/${name}` : name);
  const rows = [];
  if (data.path) {
    const parent = segments.slice(0, -1).join("/");
    rows.push(`<div class="files__row"><i class="fa-solid fa-arrow-turn-up" aria-hidden="true"></i><button class="files__name" type="button" data-path="${esc(parent)}">..</button><span class="files__meta"></span></div>`);
  }
  for (const e of data.entries) {
    const full = join(e.name);
    const date = new Date(e.modified * 1000).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
    const meta = e.type === "dir" ? date : `${bytes(e.size)} · ${date}`;
    const name = e.type === "dir"
      ? `<button class="files__name" type="button" data-path="${esc(full)}">${esc(e.name)}</button>`
      : `<span class="files__name">${esc(e.name)}</span>`;
    const action = e.type === "dir" ? "" : `<a class="btn btn--text btn--sm" href="/api/files/download?path=${encodeURIComponent(full)}" download aria-label="Download ${esc(e.name)}"><i class="fa-solid fa-download" aria-hidden="true"></i></a>`;
    rows.push(`<div class="files__row"><i class="fa-solid ${e.type === "dir" ? "fa-folder" : "fa-file"}" aria-hidden="true"></i>${name}<span class="files__meta">${meta}</span>${action}</div>`);
  }
  $("#files-list").innerHTML = rows.length ? rows.join("") : `<p class="card__note">Empty folder.</p>`;
}

$("#files-crumbs").addEventListener("click", (event) => {
  const crumb = event.target.closest("[data-path]");
  if (crumb) loadFiles(crumb.dataset.path);
});
$("#files-list").addEventListener("click", (event) => {
  const btn = event.target.closest("[data-path]");
  if (btn) loadFiles(btn.dataset.path);
});

async function loadCron() {
  const el = $("#cron-view");
  if (!el) return;
  let data;
  try { data = await api("/api/cron"); } catch { return; }
  if (!data.installed) {
    $("#cron-meta").textContent = "not installed";
    el.textContent = data.hint || "cronie is not installed.";
    return;
  }
  $("#cron-meta").textContent = data.running ? "crond running" : "crond not running";
  el.textContent = data.lines.length ? data.lines.join("\n") : "No crontab for this user yet. Create one in the Console with: crontab -e";
}

async function loadLogs() {
  const el = $("#log-view");
  if (!el) return;
  let data;
  try { data = await api(`/api/logs?file=${state.logFile}`); } catch { return; }
  el.textContent = data.available ? (data.lines.join("\n") || "Log is empty.") : "No log at that path on this device.";
  el.scrollTop = el.scrollHeight;
}

$$("[data-log]").forEach((button) => {
  button.addEventListener("click", () => {
    state.logFile = button.dataset.log;
    $$("[data-log]").forEach((b) => b.setAttribute("aria-selected", String(b === button)));
    loadLogs();
  });
});

$("#jobs").addEventListener("click", (event) => {
  const row = event.target.closest("[data-job]");
  if (!row) return;
  state.selectedJob = row.dataset.job;
  loadJobs();
});

/* ------------------------------------------------------------ device info */

function fillKV(target, rows) {
  const el = $(target);
  if (el) el.innerHTML = rows.map(([k, v]) => `<li><span class="k">${k}</span><span class="v">${esc(v)}</span></li>`).join("");
}

async function loadConfig() {
  let data;
  try { data = await api("/api/overview"); } catch {
    $("#cfg-meta").textContent = "device unreachable";
    return;
  }
  const snap = data.snapshot;
  if (!snap?.identity) return;

  const id = snap.identity;
  const wifi = snap.net.find((n) => n.iface === "wlan0");
  const cell = snap.net.find((n) => n.iface !== "wlan0");
  const address = wifi ? wifi.ip : (snap.net[0]?.ip ?? "—");
  const memUsed = snap.mem.total ? (snap.mem.used / snap.mem.total) * 100 : 0;

  $("#cfg-meta").textContent = `${id.model} · Android ${id.android}`;

  fillKV("#cfg-device", [
    ["Model", id.model],
    ["Architecture", id.machine],
    ["Android", id.android],
    ["Kernel", id.kernel.split("-").slice(0, 2).join("-")],
    ["Runtime", id.runtime],
    ["Uptime", duration(snap.uptime)],
  ]);

  fillKV("#cfg-app", [
    ["Address", address],
    ["Cellular", cell ? cell.ip : "—"],
    ["Memory", `${pct(memUsed)} of ${bytes(snap.mem.total)}`],
    ["Storage free", bytes(snap.disk.free)],
    ["Samples held", `${data.series.length} · ${settings.refresh / 1000} s poll`],
    ["SSH sessions", String(snap.ssh_sessions)],
    ["Version", `PokettoNode ${APP_VERSION}`],
    ["Theme", `${resolvedMode()} · ${settings.accent}`],
    ["Background", settings.bgSource === "custom" && settings.bgMime ? (settings.bgName || "custom media") : "default"],
  ]);

  try {
    const info = await api("/api/auth-info");
    const createBtn = $("#cfg-create-account");
    const signOutBtn = $("#cfg-signout");
    createBtn.hidden = info.mode === "password";
    signOutBtn.hidden = !(info.mode === "password" || info.tokenFallback);
    $("#cfg-account-note").hidden = createBtn.hidden;
    $("#cfg-account-row").hidden = createBtn.hidden && signOutBtn.hidden;
  } catch { /* account row stays hidden */ }
}

$("#cfg-create-account")?.addEventListener("click", () => { location.href = "/setup.html"; });

$("#cfg-signout")?.addEventListener("click", async () => {
  try { await fetch("/api/logout", { method: "POST" }); } catch { /* go to the gate either way */ }
  location.href = "/login.html";
});

/* ---------------------------------------------------------------- console */

// xterm loads lazily; each tab owns one websocket.
const CONSOLE_MAX = 6;

const ConsolePage = {
  tabs: [],
  active: null,
  seq: 0,
  loading: null,
  observer: null,
};

function consoleLoad() {
  if (ConsolePage.loading) return ConsolePage.loading;
  const add = (src) => new Promise((resolve, reject) => {
    const tag = document.createElement("script");
    tag.src = src;
    tag.onload = () => resolve();
    tag.onerror = () => reject(new Error(`${src} did not load`));
    document.head.append(tag);
  });
  ConsolePage.loading = add("/vendor/xterm/xterm.js")
    .then(() => add("/vendor/xterm/addon-fit.js"))
    .catch((error) => { ConsolePage.loading = null; throw error; });
  return ConsolePage.loading;
}

function consoleTheme() {
  const root = document.documentElement;
  const css = getComputedStyle(root);
  const token = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
  const background = token("--surface-container-lowest", "#0f0d13");
  const foreground = token("--on-surface", "#e6e0e9");
  const base = {
    background,
    foreground,
    cursor: token("--accent", foreground),
    cursorAccent: background,
    selectionBackground: token("--surface-container-highest", "#36343b"),
  };
  if (root.dataset.mode !== "light") return base;
  // Light well needs darker ANSI colors; xterm's defaults are tuned for dark.
  return {
    ...base,
    black: "#3b3844",
    red: "#a3262f",
    green: "#146c43",
    yellow: "#7a5a00",
    blue: "#0b57d0",
    magenta: "#8b3a8b",
    cyan: "#00677a",
    white: "#6b6673",
    brightBlack: "#79747e",
    brightRed: "#bf3226",
    brightGreen: "#146c43",
    brightYellow: "#8a5a00",
    brightBlue: "#0b57d0",
    brightMagenta: "#a050a0",
    brightCyan: "#0a7d92",
    brightWhite: "#1b1a1e",
  };
}

function consoleStatus(text, state = "idle") {
  const el = $("#console-status");
  if (!el) return;
  el.textContent = text;
  el.dataset.state = state;
}

function consoleTab(id) {
  return ConsolePage.tabs.find((tab) => tab.id === id) || null;
}

function consoleActive() {
  return consoleTab(ConsolePage.active);
}

function consoleSetStatus(tab, text, state) {
  tab.note = text;
  tab.state = state;
  if (tab.node) tab.node.dataset.state = state;
  if (tab.id === ConsolePage.active) consoleStatus(text, state);
}

function consoleRenderTabs() {
  const list = $("#console-tablist");
  if (!list) return;
  list.innerHTML = ConsolePage.tabs.map((tab) => `
    <div class="ctab" data-state="${tab.state}"${tab.id === ConsolePage.active ? ' data-active="true"' : ""}>
      <button class="ctab__pick" type="button" role="tab" data-tab="${tab.id}"
        aria-selected="${tab.id === ConsolePage.active}" title="${esc(tab.label)}">
        <span>${esc(tab.label)}</span>
      </button>
      <button class="ctab__close" type="button" data-close="${tab.id}" aria-label="Close ${esc(tab.label)}">
        <i class="fa-solid fa-xmark" aria-hidden="true"></i>
      </button>
    </div>`).join("");
  const nodes = [...list.querySelectorAll(".ctab")];
  ConsolePage.tabs.forEach((tab, index) => { tab.node = nodes[index] || null; });
  const add = $("#console-add");
  if (add) add.disabled = ConsolePage.tabs.length >= CONSOLE_MAX;
}

function consoleSize(tab, cols, rows) {
  const ws = tab?.ws;
  if (!ws || ws.readyState !== WebSocket.OPEN || !cols || !rows) return;
  ws.send(JSON.stringify({ t: "resize", cols, rows }));
}

function consoleFit(tab = consoleActive()) {
  if (!tab || tab.cell.hidden) return;
  const pane = tab.cell.firstElementChild;
  if (!pane || !pane.clientHeight || !pane.clientWidth) return;
  const size = window.innerWidth <= 760 ? 12 : 13;
  if (tab.term.options.fontSize !== size) tab.term.options.fontSize = size;
  try { tab.fit.fit(); } catch { /* the page is between layouts */ }
}

function consoleConnect(tab) {
  if (tab.ws && (tab.ws.readyState === WebSocket.OPEN || tab.ws.readyState === WebSocket.CONNECTING)) return;
  const scheme = location.protocol === "https:" ? "wss" : "ws";
  const socket = new WebSocket(`${scheme}://${location.host}/console/ws`);
  socket.binaryType = "arraybuffer";
  tab.ws = socket;
  consoleSetStatus(tab, "connecting", "wait");

  socket.addEventListener("open", () => {
    if (tab.ws !== socket) return;
    consoleSetStatus(tab, "connected", "live");
    consoleSize(tab, tab.term.cols, tab.term.rows);
  });
  socket.addEventListener("message", (event) => {
    if (typeof event.data === "string") {
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (message.t === "ready") consoleSetStatus(tab, `connected · ${message.shell}`, "live");
      else if (message.t === "exit") consoleSetStatus(tab, "session ended", "off");
      return;
    }
    tab.term.write(new Uint8Array(event.data));
  });
  socket.addEventListener("close", (event) => {
    if (tab.ws !== socket) return;
    tab.ws = null;
    consoleSetStatus(tab, event.code === 1006 ? "connection lost" : "session ended", "off");
  });
}

function consoleInit() {
  if (ConsolePage.observer) return;
  ConsolePage.observer = new ResizeObserver(() => consoleFit());
  ConsolePage.observer.observe($("#console-term"));
  if (document.fonts?.ready) document.fonts.ready.then(() => consoleFit()).catch(() => {});
}

async function consoleNew() {
  if (ConsolePage.tabs.length >= CONSOLE_MAX) {
    consoleStatus(`limit of ${CONSOLE_MAX} sessions`, "off");
    return;
  }
  if (typeof Terminal === "undefined") {
    try { await consoleLoad(); } catch { consoleStatus("terminal failed to load", "off"); return; }
  }
  const host = $("#console-term");
  const id = ++ConsolePage.seq;
  const cell = document.createElement("div");
  cell.className = "term__cell";
  cell.hidden = true;
  cell.setAttribute("role", "tabpanel");
  cell.setAttribute("aria-label", `Shell ${id}`);
  const pane = document.createElement("div");
  pane.className = "term__pane";
  cell.append(pane);
  host.append(cell);

  const term = new Terminal({
    fontFamily: '"Roboto Mono", ui-monospace, monospace',
    fontSize: window.innerWidth <= 760 ? 12 : 13,
    lineHeight: 1.35,
    cursorBlink: true,
    scrollback: 3000,
    theme: consoleTheme(),
    allowProposedApi: true,
  });
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  term.open(pane);

  const tab = { id, label: `Shell ${id}`, note: "connecting", state: "wait", term, fit, ws: null, cell, node: null };
  term.onData((data) => {
    const socket = tab.ws;
    if (socket && socket.readyState === WebSocket.OPEN) socket.send(new TextEncoder().encode(data));
  });
  term.onResize(({ cols, rows }) => consoleSize(tab, cols, rows));
  term.onTitleChange((title) => {
    const clean = String(title || "").trim().slice(0, 48);
    if (!clean || clean === tab.label) return;
    tab.label = clean;
    // Patch in place: rebuilding the rail would drop hover/focus.
    const pick = tab.node?.querySelector(".ctab__pick");
    const label = tab.node?.querySelector(".ctab__pick span");
    if (pick && label) {
      pick.title = clean;
      label.textContent = clean;
      const close = tab.node.querySelector(".ctab__close");
      if (close) close.setAttribute("aria-label", `Close ${clean}`);
    } else {
      consoleRenderTabs();
    }
  });

  ConsolePage.tabs.push(tab);
  consoleRenderTabs();
  consoleActivate(id);
  consoleConnect(tab);
  return tab;
}

function consoleActivate(id) {
  const tab = consoleTab(id);
  if (!tab) return;
  ConsolePage.active = id;
  ConsolePage.tabs.forEach((item) => {
    item.cell.hidden = item.id !== id;
    if (!item.node) return;
    if (item.id === id) item.node.dataset.active = "true";
    else item.node.removeAttribute("data-active");
    const pick = item.node.querySelector(".ctab__pick");
    if (pick) pick.setAttribute("aria-selected", String(item.id === id));
  });
  $("#console-empty").hidden = true;
  consoleStatus(tab.note, tab.state);
  // Newest tab sits at the rail's clipped end on phones; reveal it.
  tab.node?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "auto" });
  consoleFit(tab);
  consoleSize(tab, tab.term.cols, tab.term.rows);
  if (state.route === "console" && window.innerWidth > 760) tab.term.focus();
}

function consoleEmpty() {
  ConsolePage.active = null;
  $("#console-empty").hidden = false;
  consoleStatus("no session · use + to start one", "idle");
}

function consoleClose(id) {
  const index = ConsolePage.tabs.findIndex((tab) => tab.id === id);
  if (index < 0) return;
  const [tab] = ConsolePage.tabs.splice(index, 1);
  const socket = tab.ws;
  tab.ws = null;
  if (socket) {
    try { socket.close(); } catch { /* already closing */ }
  }
  try { tab.term.dispose(); } catch { /* already gone */ }
  tab.cell.remove();
  const wasActive = ConsolePage.active === id;
  if (wasActive) ConsolePage.active = null;
  consoleRenderTabs(); // fresh nodes first, so activate() patches live DOM
  if (wasActive) {
    const next = ConsolePage.tabs[index] || ConsolePage.tabs[index - 1];
    if (next) consoleActivate(next.id);
    else consoleEmpty();
  }
}

function consoleRestart() {
  const tab = consoleActive();
  if (!tab) {
    consoleNew();
    return;
  }
  const socket = tab.ws;
  tab.ws = null;
  if (socket) {
    try { socket.close(); } catch { /* already closing */ }
  }
  tab.term.reset();
  consoleConnect(tab);
  if (state.route === "console" && window.innerWidth > 760) tab.term.focus();
}

function refreshConsoleTheme() {
  ConsolePage.tabs.forEach((tab) => { tab.term.options.theme = consoleTheme(); });
}

async function consoleOpen() {
  try {
    await consoleLoad();
  } catch {
    consoleStatus("terminal failed to load", "off");
    return;
  }
  if (state.route !== "console") return;
  consoleInit();
  consoleRenderTabs();
  if (!ConsolePage.tabs.length) {
    consoleNew();
    return;
  }
  consoleActivate(ConsolePage.active ?? ConsolePage.tabs[0].id);
  requestAnimationFrame(() => consoleFit());
}

$("#console-tabs").addEventListener("click", (event) => {
  const close = event.target.closest("[data-close]");
  if (close) {
    consoleClose(Number(close.dataset.close));
    return;
  }
  const pick = event.target.closest("[data-tab]");
  if (pick) {
    consoleActivate(Number(pick.dataset.tab));
    return;
  }
  if (event.target.closest("#console-add")) consoleNew();
});

$("#console-clear").addEventListener("click", () => {
  const tab = consoleActive();
  if (!tab) return;
  tab.term.clear();
  tab.term.focus();
});
$("#console-new").addEventListener("click", consoleRestart);

/* ------------------------------------------------------------------ chat */

// Multi-session chat over the server-side provider proxy. Keys never reach
// the browser; sessions live in this browser's localStorage only.
const CHAT_KEY = "pokettonode.chat.v1";
const CHAT_MAX_SESSIONS = 8;

const ChatPage = {
  sessions: [],
  active: null,
  seq: 0,
  providers: [],
  abort: null,
  streaming: false,
  loaded: false,
};

function chatSave() {
  try {
    localStorage.setItem(CHAT_KEY, JSON.stringify({
      sessions: ChatPage.sessions.slice(-CHAT_MAX_SESSIONS).map((s) => ({
        ...s,
        messages: s.messages.slice(-100),
      })),
      active: ChatPage.active,
      seq: ChatPage.seq,
    }));
  } catch { /* storage unavailable */ }
}

function chatLoad() {
  let data = null;
  try { data = JSON.parse(localStorage.getItem(CHAT_KEY) || "null"); } catch { data = null; }
  if (data && Array.isArray(data.sessions) && data.sessions.length) {
    ChatPage.sessions = data.sessions;
    ChatPage.active = data.active;
    ChatPage.seq = Number(data.seq) || data.sessions.length;
  }
  if (!ChatPage.sessions.length) chatNewSession(false);
  if (!ChatPage.sessions.some((s) => s.id === ChatPage.active)) {
    ChatPage.active = ChatPage.sessions[0].id;
  }
}

function chatSession() {
  return ChatPage.sessions.find((s) => s.id === ChatPage.active) || null;
}

function chatStatus(text) {
  const el = $("#chat-status");
  if (el) el.textContent = text;
}

function chatModelOptions(provider) {
  return provider ? provider.models : [];
}

function chatFillPickers() {
  const session = chatSession();
  const providerSel = $("#chat-provider");
  const modelSel = $("#chat-model");
  providerSel.innerHTML = ChatPage.providers.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join("");
  const wantedProvider = session?.provider || ChatPage.providers[0]?.id || "";
  providerSel.value = ChatPage.providers.some((p) => p.id === wantedProvider) ? wantedProvider : (ChatPage.providers[0]?.id || "");
  const provider = ChatPage.providers.find((p) => p.id === providerSel.value);
  const models = chatModelOptions(provider);
  modelSel.innerHTML = models.map((m) => `<option value="${esc(m.id)}">${esc(m.label)}</option>`).join("");
  const wantedModel = session?.model || "";
  modelSel.value = models.some((m) => m.id === wantedModel) ? wantedModel : (models[0]?.id || "");
  if (session) {
    session.provider = providerSel.value;
    session.model = modelSel.value;
  }
  const configured = ChatPage.providers.length > 0;
  providerSel.disabled = !configured;
  modelSel.disabled = !configured;
  $("#chat-send").disabled = !configured;
  $("#chat-input").disabled = !configured;
  $("#chat-empty").hidden = configured;
  $("#chat-log").hidden = !configured;
}

function chatRenderTabs() {
  const list = $("#chat-tablist");
  if (!list) return;
  list.innerHTML = ChatPage.sessions.map((s) => `
    <div class="ctab"${s.id === ChatPage.active ? ' data-active="true"' : ""}>
      <button class="ctab__pick" type="button" role="tab" data-chat-tab="${s.id}"
        aria-selected="${s.id === ChatPage.active}" title="${esc(s.title)}"><span>${esc(s.title)}</span></button>
      <button class="ctab__close" type="button" data-chat-close="${s.id}" aria-label="Close ${esc(s.title)}">
        <i class="fa-solid fa-xmark" aria-hidden="true"></i>
      </button>
    </div>`).join("");
  $("#chat-add").disabled = ChatPage.sessions.length >= CHAT_MAX_SESSIONS;
}

function chatTextToHtml(text) {
  const parts = String(text).split("```");
  return parts.map((part, i) => {
    if (i % 2 === 1) return `<pre class="chat__code">${esc(part.replace(/^\n/, ""))}</pre>`;
    let html = esc(part)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    return html.replace(/\n/g, "<br>");
  }).join("");
}

function chatRender() {
  const session = chatSession();
  const log = $("#chat-log");
  if (!log || !session) return;
  log.innerHTML = session.messages.length ? session.messages.map((m) => `
    <div class="chat__msg chat__msg--${esc(m.role)}">
      <span class="chat__role">${esc(m.role === "user" ? "You" : (m.label || "Assistant"))}</span>
      <div class="chat__body">${chatTextToHtml(m.content)}</div>
    </div>`).join("") : `<p class="card__note chat__hint">New chat — pick a model above, then say hello.</p>`;
  log.scrollTop = log.scrollHeight;
}

function chatActivate(id) {
  ChatPage.active = id;
  chatRenderTabs();
  chatFillPickers();
  chatRender();
  chatSave();
}

function chatNewSession(activate = true) {
  const session = {
    id: ++ChatPage.seq,
    title: "New chat",
    provider: ChatPage.providers[0]?.id || "",
    model: ChatPage.providers[0]?.models?.[0]?.id || "",
    messages: [],
  };
  ChatPage.sessions.push(session);
  if (activate) chatActivate(session.id);
  else ChatPage.active = session.id;
  chatSave();
  return session;
}

function chatClose(id) {
  const index = ChatPage.sessions.findIndex((s) => s.id === id);
  if (index < 0) return;
  ChatPage.sessions.splice(index, 1);
  if (!ChatPage.sessions.length) chatNewSession(false);
  if (ChatPage.active === id) ChatPage.active = ChatPage.sessions[Math.min(index, ChatPage.sessions.length - 1)].id;
  chatRenderTabs();
  chatFillPickers();
  chatRender();
  chatSave();
}

async function chatLoadProviders() {
  try {
    const data = await api("/api/chat/providers");
    ChatPage.providers = data.providers || [];
  } catch {
    ChatPage.providers = [];
  }
  chatFillPickers();
  const provider = ChatPage.providers.find((p) => p.id === $("#chat-provider").value);
  chatStatus(provider ? `${provider.label} ready` : "No provider configured yet");
}

async function chatOpen() {
  if (!ChatPage.loaded) {
    chatLoad();
    ChatPage.loaded = true;
  }
  chatRenderTabs();
  chatFillPickers();
  chatRender();
  await chatLoadProviders();
  chatRender();
}

$("#chat-provider")?.addEventListener("change", () => {
  const session = chatSession();
  if (session) session.provider = $("#chat-provider").value;
  chatFillPickers();
  chatSave();
});
$("#chat-model")?.addEventListener("change", () => {
  const session = chatSession();
  if (session) session.model = $("#chat-model").value;
  chatSave();
});

$("#chat-tabs").addEventListener("click", (event) => {
  const close = event.target.closest("[data-chat-close]");
  if (close) {
    chatClose(Number(close.dataset.chatClose));
    return;
  }
  const pick = event.target.closest("[data-chat-tab]");
  if (pick) chatActivate(Number(pick.dataset.chatTab));
  else if (event.target.closest("#chat-add")) {
    if (ChatPage.sessions.length >= CHAT_MAX_SESSIONS) {
      toast(`Chat limit is ${CHAT_MAX_SESSIONS} sessions.`);
      return;
    }
    chatNewSession();
  }
});

async function chatSend(text) {
  const session = chatSession();
  if (!session || ChatPage.streaming) return;
  const provider = ChatPage.providers.find((p) => p.id === session.provider);
  if (!provider || !session.model) {
    toast("No chat provider configured.");
    return;
  }
  session.messages.push({ role: "user", content: text });
  if (session.title === "New chat") session.title = text.slice(0, 28) || "New chat";
  const modelLabel = provider.models.find((m) => m.id === session.model)?.label || session.model;
  const reply = { role: "assistant", content: "", label: modelLabel };
  session.messages.push(reply);
  chatRenderTabs();
  chatRender();
  chatSave();

  ChatPage.streaming = true;
  ChatPage.abort = new AbortController();
  $("#chat-send").hidden = true;
  $("#chat-stop").hidden = false;
  chatStatus(`Asking ${modelLabel}…`);

  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: session.provider,
        model: session.model,
        messages: session.messages.slice(0, -1).map((m) => ({ role: m.role, content: m.content })),
      }),
      signal: ChatPage.abort.signal,
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.error || `request failed (${response.status})`);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split("\n\n");
      buffer = events.pop() || "";
      for (const event of events) {
        for (const line of event.split("\n")) {
          if (!line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === "[DONE]") continue;
          try {
            const json = JSON.parse(payload);
            reply.content += json.choices?.[0]?.delta?.content || "";
          } catch { /* keep partial lines buffered */ }
        }
      }
      chatRender();
    }
    if (!reply.content) reply.content = "(empty reply)";
  } catch (error) {
    reply.content = error.name === "AbortError"
      ? (reply.content || "") + "\n(stopped)"
      : `Error: ${error.message}`;
  } finally {
    ChatPage.streaming = false;
    ChatPage.abort = null;
    $("#chat-send").hidden = false;
    $("#chat-stop").hidden = true;
    chatStatus(`${provider.label} ready`);
    chatRender();
    chatSave();
  }
}

$("#chat-stop")?.addEventListener("click", () => ChatPage.abort?.abort());

$("#chat-composer")?.addEventListener("submit", (event) => {
  event.preventDefault();
  const input = $("#chat-input");
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  chatSend(text);
});

$("#chat-input")?.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    $("#chat-composer").requestSubmit();
  }
});

/* ------------------------------------------------------------------ boot */

if (location.search) history.replaceState(null, "", location.pathname + location.hash);

applySettings();
paintSettings();
applyBgLook();
applyBackground();
route();

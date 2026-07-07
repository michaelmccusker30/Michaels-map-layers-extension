/* ============================================================
   Mark Layers — Tableau Viz Extension
   A layered freeform canvas: plot anchor points with regular
   x,y coordinates (no lat/long tricks) and attach content at
   each point — text, BANs, shapes, bars, sparklines, donuts.
   Data-driven layers repeat their content once per unique value
   of a Points-shelf field (small multiples).

   Sections:
     1. Constants & palettes
     2. Small helpers
     3. Settings (load / save / migrate / defaults)
     4. Data layer (shelves, read, find columns, classify)
     5. Format inference & metric formatting
     6. Aggregation (buckets, ratios, date bucketing)
     7. Canvas engine (coords, placement modes, instances)
     8. Content renderers (text, ban, shape, bar, spark, donut)
     9. Viz boot (init, events, render loop)
    10. Config dialog (?dialog=1)
   ============================================================ */
"use strict";

/* ─── 1. Constants & palettes ────────────────────────────── */

var VERSION      = "1.7.1";
var SETTINGS_KEY = "markLayersConfig";
var EXT_NAME     = "Michael's Map Layers";

var PALETTES = {
  slate: {
    label: "Slate", accent: "#3b82f6", good: "#10b981", bad: "#ef4444",
    series: ["#0f766e", "#3b82f6", "#8b5cf6", "#ef4444", "#f59e0b", "#14b8a6", "#64748b", "#ec4899"],
  },
  ember: {
    label: "Ember", accent: "#f97316", good: "#22c55e", bad: "#dc2626",
    series: ["#f97316", "#facc15", "#ef4444", "#a16207", "#fb923c", "#78350f", "#94a3b8", "#e11d48"],
  },
  steel: {
    label: "Steel", accent: "#2563eb", good: "#059669", bad: "#dc2626",
    series: ["#1e3a8a", "#2563eb", "#60a5fa", "#0ea5e9", "#64748b", "#94a3b8", "#334155", "#38bdf8"],
  },
  indigo: {
    label: "Indigo", accent: "#6366f1", good: "#10b981", bad: "#f43f5e",
    series: ["#6366f1", "#a855f7", "#ec4899", "#14b8a6", "#f59e0b", "#818cf8", "#64748b", "#22d3ee"],
  },
};

var LAYER_TYPES = [
  { id: "text",  label: "Text",       badge: "TXT", hint: "Label or template with {Field} tokens" },
  { id: "ban",   label: "BAN / KPI",  badge: "BAN", hint: "Big number with optional delta + sparkline" },
  { id: "shape", label: "Shape / Line", badge: "SHP", hint: "Circle, rectangle, line, arrow" },
  { id: "bar",   label: "Bar",        badge: "BAR", hint: "Single, progress, or bullet bar" },
  { id: "spark", label: "Line / Area Chart", badge: "SPK", hint: "Line or area chart over a date field, with optional axes" },
  { id: "column", label: "Column chart", badge: "COL", hint: "Column chart per point (dates or a dimension), with optional axes" },
  { id: "donut", label: "Donut",      badge: "DON", hint: "Ring chart split by a dimension" },
];

var PLACEMENT_MODES = [
  { id: "manual",   label: "Manual",      hint: "One anchor you place yourself" },
  { id: "auto",     label: "Auto layout", hint: "One point per value, arranged in a grid / row / column" },
  { id: "perValue", label: "Per value",   hint: "Every value gets its own point — drag each one exactly where you want it" },
  { id: "fields",   label: "From fields", hint: "Your data places the points: one metric becomes x, another becomes y" },
];

var BUCKETS = [
  { id: "auto",    label: "Auto" },
  { id: "day",     label: "Day" },
  { id: "week",    label: "Week" },
  { id: "month",   label: "Month" },
  { id: "quarter", label: "Quarter" },
  { id: "year",    label: "Year" },
  { id: "weekday", label: "Day of week" },
];

var FONT_FAMILIES = [
  { id: "system",  label: "System",  stack: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" },
  { id: "inter",   label: "Inter",   stack: "'Inter', -apple-system, sans-serif" },
  { id: "georgia", label: "Georgia", stack: "Georgia, 'Times New Roman', serif" },
  { id: "mono",    label: "Mono",    stack: "ui-monospace, 'SF Mono', Menlo, Consolas, monospace" },
  { id: "dmsans",  label: "DM Sans", stack: "'DM Sans', -apple-system, sans-serif" },
];

var MONTHS_SHORT   = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
var WEEKDAYS_SHORT = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];

var root = document.getElementById("root");

/* ─── 2. Small helpers ───────────────────────────────────── */

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function uid(prefix) {
  return prefix + "_" + Math.random().toString(36).slice(2, 9);
}

/** Strips aggregation/date-part wrappers: SUM(Sales) → Sales, MONTH(Order Date) → Order Date. */
function cleanFieldName(name) {
  var m = /^[A-Za-z][A-Za-z0-9_]*\((.*)\)$/.exec(String(name || ""));
  return m ? m[1] : String(name || "");
}

function palette(cfg) {
  return PALETTES[cfg && cfg.global && cfg.global.palette] || PALETTES.slate;
}

function fontStack(cfg) {
  var id = cfg && cfg.global && cfg.global.fontFamily;
  for (var i = 0; i < FONT_FAMILIES.length; i++) {
    if (FONT_FAMILIES[i].id === id) return FONT_FAMILIES[i].stack;
  }
  return FONT_FAMILIES[0].stack;
}

function clampNum(v, min, max) {
  v = Number(v);
  if (isNaN(v)) return min;
  return Math.min(max, Math.max(min, v));
}

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function debounce(fn, ms) {
  var t = null;
  return function () {
    clearTimeout(t);
    t = setTimeout(fn, ms);
  };
}

/* ─── 3. Settings ────────────────────────────────────────── */

function defaultConfig() {
  return {
    version: 1,
    canvas: {
      xMin: 0, xMax: 100, yMin: 0, yMax: 100,
      aspect: "stretch",                      // "stretch" | "lock"
      grid: { show: true, step: 5, snap: true }, // config-preview only
      zoom: { enabled: false, pad: 8 },       // zoom viz to the layers' bounding box
      designW: 960, designH: 600,             // zone size the preview emulates (true-to-scale)
      background: "#ffffff",
    },
    global: { palette: "slate", fontFamily: "system", fontSize: 13 },
    metrics: [],
    layers: [],
  };
}

function defaultFormat() {
  return { mode: "auto", inferred: null, custom: null };
}

function defaultCustomPattern() {
  return { kind: "number", prefix: "", suffix: "", decimals: 0, thousands: true, negativeStyle: "minus", multiplier: 1, abbreviate: false };
}

function defaultPlacement() {
  return {
    mode: "manual",
    x: 50, y: 50,
    pointsField: null,
    arrangement: "row",       // "grid" | "row" | "column"
    originX: 10, originY: 85,
    spacingX: 22, spacingY: 22,
    columns: 3,
    sort: "data",             // "data" | "alpha" | "valueAsc" | "valueDesc"
    positions: {},            // perValue: { "<value>": {x,y} }
    xMetricId: null, yMetricId: null,
    fitToCanvas: true,        // fields mode: normalize data ranges onto the canvas
  };
}

function defaultLayerOptions(type) {
  switch (type) {
    case "text":
      return {
        template: "{Point}", size: 14, weight: "600", color: "", align: "center",
        uppercase: false, letterSpacing: 0,
        italic: false, underline: false, lineHeight: 1.3, vAlign: "middle",
        bgEnabled: false, bgColor: "#f1f5f9", padding: 6, radius: 6,
      };
    case "ban":
      return {
        metricId: null, label: "", align: "center", valueColor: "",
        valueMode: "total",   // "total" | "latest" (last date bucket)
        dateField: null, bucket: "month", showAsOf: true,
        delta: { enabled: false, dateField: null, bucket: "month", comparison: "pop" },
        spark: { enabled: false, dateField: null, bucket: "month", showArea: true, periods: 0 },
      };
    case "shape":
      return { shape: "circle", fill: "#3b82f6", fillOpacity: 0.15, stroke: "#3b82f6", strokeWidth: 1.5, rounded: 8, x2: 70, y2: 50 };
    case "bar":
      return {
        style: "progress", metricId: null,
        goalType: "constant", goalConst: 100, goalMetricId: null,
        showValue: true, showLabel: true, showPct: false, rounded: true,
        barColor: "", trackColor: "#f1f5f9",
      };
    case "spark":
      return {
        metricId: null, dateField: null, bucket: "auto", lineStyle: "both", showArea: true, showPoints: false, color: "", showLastValue: false, periods: 0,
        showXAxis: false, showYAxis: false, yZeroStart: false, showGridlines: true, axisColor: "#94a3b8", axisFontSize: 10,
      };
    case "column":
      return {
        metricId: null, axis: "date", dateField: null, bucket: "month", periods: 12, dimField: null, sort: "none", showValues: false, color: "",
        showXAxis: true, showYAxis: false, showGridlines: true, axisColor: "#94a3b8", axisFontSize: 10,
      };
    case "donut":
      return { metricId: null, sliceField: null, maxSlices: 6, groupOthers: true, showCenterTotal: true, legend: "none" };
    default:
      return {};
  }
}

function defaultCond() {
  return {
    enabled: false,
    metricId: null,            // null = the layer's own metric
    goalType: "constant",      // "constant" | "metric"
    goalConst: 0, goalMetricId: null,
    direction: "higher",       // "higher" | "lower" (better)
    goodColor: "#10b981", badColor: "#ef4444",  // "" = None (keep default)
    indicator: "text",         // BAN: "text" | "dot" | "barLeft" | "barTop" | "cell"
  };
}

function defaultLayer(type, n) {
  var t = null;
  for (var i = 0; i < LAYER_TYPES.length; i++) if (LAYER_TYPES[i].id === type) t = LAYER_TYPES[i];
  var sizes = {
    text:  { w: 30, h: 8 },
    ban:   { w: 26, h: 18 },
    shape: { w: 14, h: 14 },
    bar:   { w: 30, h: 9 },
    spark: { w: 30, h: 12 },
    column: { w: 30, h: 16 },
    donut: { w: 22, h: 22 },
  };
  return {
    id: uid("ly"),
    name: (t ? t.label : type) + (n > 1 ? " " + n : ""),
    type: type,
    visible: true,
    placement: defaultPlacement(),
    size: sizes[type] || { w: 20, h: 12 },
    options: defaultLayerOptions(type),
    cond: defaultCond(),
    tooltip: { enabled: false, template: "" },
    action: { enabled: false, parameter: "", source: "point", custom: "" },
    format: { mode: "registry", custom: null },
    inZoom: true,
  };
}

function migrateConfig(cfg) {
  if (!cfg || typeof cfg !== "object") return defaultConfig();
  var d = defaultConfig();
  cfg.version = cfg.version || 1;
  cfg.canvas  = Object.assign(d.canvas, cfg.canvas || {});
  cfg.canvas.grid = Object.assign({ show: true, step: 5, snap: true }, cfg.canvas.grid || {});
  cfg.canvas.zoom = Object.assign({ enabled: false, pad: 8 }, cfg.canvas.zoom || {});
  cfg.global  = Object.assign(d.global, cfg.global || {});
  cfg.metrics = Array.isArray(cfg.metrics) ? cfg.metrics : [];
  cfg.layers  = Array.isArray(cfg.layers) ? cfg.layers : [];
  cfg.metrics.forEach(function (m) {
    m.format = Object.assign(defaultFormat(), m.format || {});
  });
  cfg.layers.forEach(function (ly) {
    // Layers saved before fitToCanvas existed keep raw coordinates so nothing moves
    var hadFit = ly.placement && ly.placement.fitToCanvas !== undefined;
    // Sparks saved before lineStyle existed derive it from their showArea flag
    var hadLineStyle = ly.options && ly.options.lineStyle !== undefined;
    ly.placement = Object.assign(defaultPlacement(), ly.placement || {});
    if (!hadFit) ly.placement.fitToCanvas = false;
    ly.placement.positions = ly.placement.positions || {};
    ly.size = Object.assign({ w: 20, h: 12 }, ly.size || {});
    ly.options = Object.assign(defaultLayerOptions(ly.type), ly.options || {});
    if (ly.type === "spark" && !hadLineStyle) {
      ly.options.lineStyle = ly.options.showArea === false ? "line" : "both";
    }
    if (ly.type === "ban") {
      ly.options.delta = Object.assign({ enabled: false, dateField: null, bucket: "month", comparison: "pop" }, ly.options.delta || {});
      ly.options.spark = Object.assign({ enabled: false, dateField: null, bucket: "month", showArea: true, periods: 0 }, ly.options.spark || {});
    }
    ly.cond = Object.assign(defaultCond(), ly.cond || {});
    ly.tooltip = Object.assign({ enabled: false, template: "" }, ly.tooltip || {});
    ly.action = Object.assign({ enabled: false, parameter: "", source: "point", custom: "" }, ly.action || {});
    ly.format = Object.assign({ mode: "registry", custom: null }, ly.format || {});
    if (ly.visible === undefined) ly.visible = true;
    if (ly.inZoom === undefined) ly.inZoom = true;
  });
  return cfg;
}

function loadConfig() {
  var raw = tableau.extensions.settings.get(SETTINGS_KEY);
  if (raw) {
    try { return migrateConfig(JSON.parse(raw)); } catch (e) {}
  }
  return null;
}

function saveConfig(cfg) {
  tableau.extensions.settings.set(SETTINGS_KEY, JSON.stringify(cfg));
  return tableau.extensions.settings.saveAsync();
}

/* ─── 4. Data layer ──────────────────────────────────────── */

/** Read which fields are on each encoding shelf (multi-field version). */
async function getEncodingFields(worksheet) {
  var spec = await worksheet.getVisualSpecificationAsync();
  var result = { points: [], measures: [], context: [] };
  if (spec.activeMarksSpecificationIndex < 0) return result;
  var marks = spec.marksSpecifications[spec.activeMarksSpecificationIndex];
  if (!marks) return result;
  for (var i = 0; i < marks.encodings.length; i++) {
    var enc = marks.encodings[i];
    if (enc.field && result[enc.id]) {
      result[enc.id].push(enc.field);
    }
  }
  return result;
}

/** Read all summary-data rows via the paged reader (no row cap). */
async function readDataTable(worksheet) {
  var reader = await worksheet.getSummaryDataReaderAsync(undefined, { ignoreSelection: true });
  var columns = null, rows = [];
  try {
    for (var p = 0; p < reader.pageCount; p++) {
      var page = await reader.getPageAsync(p);
      if (!columns) columns = page.columns;
      rows = rows.concat(page.data);
    }
  } finally {
    await reader.releaseAsync();
  }
  return { columns: columns || [], data: rows };
}

/** Find a column by name — exact first, then with aggregation wrapper stripped. */
function findColumnByName(columns, name) {
  if (!name) return null;
  for (var c = 0; c < columns.length; c++) {
    if (columns[c].fieldName === name) return columns[c];
  }
  var cleaned = cleanFieldName(name);
  for (var c2 = 0; c2 < columns.length; c2++) {
    if (cleanFieldName(columns[c2].fieldName) === cleaned) return columns[c2];
  }
  return null;
}

/** Fields available to pickers, classified from shelves + column dataTypes. */
function classifyFields(encodings, cache) {
  var out = { dims: [], dates: [], measures: [], pointFields: [], ctxFields: [] };
  function push(field, shelf) {
    var col = findColumnByName(cache.columns, field.name);
    var dt = col ? col.dataType : "string";
    var entry = { name: field.name, clean: cleanFieldName(field.name), shelf: shelf, dataType: dt };
    if (dt === "date" || dt === "datetime") out.dates.push(entry);
    else if (dt === "float" || dt === "int") out.measures.push(entry);
    else out.dims.push(entry);
    if (shelf === "points") out.pointFields.push(entry);
    if (shelf === "context") out.ctxFields.push(entry);
  }
  (encodings.points || []).forEach(function (f) { push(f, "points"); });
  (encodings.measures || []).forEach(function (f) { push(f, "measures"); });
  (encodings.context || []).forEach(function (f) { push(f, "context"); });
  return out;
}

function collectSamples(cache, fieldName, n, mnFilter) {
  var col = findColumnByName(cache.columns, fieldName);
  if (!col) return [];
  var mnCol = mnFilter ? findMeasureNamesColumn(cache.columns) : null;
  if (mnFilter && !mnCol) return [];
  var out = [];
  for (var r = 0; r < cache.data.length && out.length < (n || 20); r++) {
    if (mnCol) {
      var mnCell = cache.data[r][mnCol.index];
      if (!mnCell || mnCell.formattedValue !== mnFilter) continue;
    }
    var cell = cache.data[r][col.index];
    if (cell && cell.nativeValue !== null && cell.nativeValue !== undefined) {
      out.push({ nativeValue: cell.nativeValue, formattedValue: cell.formattedValue });
    }
  }
  return out;
}

/**
 * Keep the metrics registry in sync with the Measures shelf:
 * every measure field gets a "field" metric (stable id from the cleaned name);
 * user-added ratio metrics are preserved. Formats are inferred from
 * formattedValue samples the first time a metric is seen.
 * Returns true when the config changed (caller decides whether to save).
 */
function ensureMetrics(cfg, encodings, cache) {
  var changed = false;
  var measureFields = (encodings.measures || []).map(function (f) { return f.name; });

  function slugId(prefix, name) {
    var id = prefix + name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    var base = id, k = 2;
    while (cfg.metrics.some(function (m) { return m.id === id; })) { id = base + "_" + k; k++; }
    return id;
  }
  function addFieldMetric(label, fname, mnFilter) {
    var exists = cfg.metrics.some(function (m) {
      return m.type === "field" && m.field === fname && (m.mnFilter || null) === (mnFilter || null);
    });
    if (exists) return;
    var metric = { id: slugId(mnFilter ? "mv_" : "m_", label), label: label, type: "field", field: fname, format: defaultFormat() };
    if (mnFilter) metric.mnFilter = mnFilter;
    cfg.metrics.push(metric);
    changed = true;
  }

  measureFields.forEach(function (fname) {
    if (isMeasureValuesField(fname)) {
      // Tableau's combined [Measure Values]: one metric per Measure Name, so
      // each keeps its own aggregation identity and native number format
      var mnCol = findMeasureNamesColumn(cache.columns);
      if (mnCol) {
        var seenMn = {};
        for (var r = 0; r < cache.data.length; r++) {
          var cell = cache.data[r][mnCol.index];
          var name = cell ? cell.formattedValue : "";
          if (name && !seenMn[name]) {
            seenMn[name] = true;
            addFieldMetric(name, fname, name);
          }
        }
        return;
      }
      // No Measure Names column in the data → fall through to a single metric
    }
    addFieldMetric(cleanFieldName(fname), fname, null);
  });

  cfg.metrics.forEach(function (m) {
    m.format = Object.assign(defaultFormat(), m.format || {});
    if (m.format.mode === "auto" && !m.format.inferred) {
      if (m.type === "field") {
        var samples = collectSamples(cache, m.field, 20, m.mnFilter || null);
        if (samples.length) { m.format.inferred = inferFormat(samples); changed = true; }
      }
      // ratio metrics fall back to percent (metricPattern handles it)
    }
  });
  return changed;
}

/* ─── 5. Format inference & metric formatting ────────────── */

/**
 * Infer a format pattern from Tableau's formattedValue samples so the
 * extension can re-aggregate values and still display them the way the
 * field is formatted in Tableau.
 * Returns { kind, prefix, suffix, decimals, thousands, negativeStyle, multiplier }.
 */
function inferFormat(samples) {
  var pattern = { kind: "number", prefix: "", suffix: "", decimals: 0, thousands: true, negativeStyle: "minus", multiplier: 1 };
  if (!samples || !samples.length) return pattern;

  var pctVotes = 0, parenVotes = 0, thousandsSeen = false, thousandsPossible = false;
  var prefixVotes = {}, suffixVotes = {}, decimalsVotes = {};
  var multiplierVotes = { 1: 0, 100: 0 };

  samples.forEach(function (smp) {
    var s = String(smp.formattedValue == null ? "" : smp.formattedValue).trim();
    if (!s) return;

    var neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; parenVotes++; s = s.slice(1, -1).trim(); }
    if (s.charAt(0) === "-" || s.charAt(0) === "−") { neg = true; s = s.slice(1).trim(); }

    var isPct = /%\s*$/.test(s);
    if (isPct) { pctVotes++; s = s.replace(/%\s*$/, "").trim(); }

    var pm = /^([^\d]*)([\d.,  ]*\d)([^\d]*)$/.exec(s);
    if (!pm) return;
    var prefix = pm[1].trim(), core = pm[2], suffix = pm[3].trim();
    if (prefix) prefixVotes[prefix] = (prefixVotes[prefix] || 0) + 1;
    if (suffix) suffixVotes[suffix] = (suffixVotes[suffix] || 0) + 1;

    // Decimal separator = last . or , followed by 1-4 digits at the end
    var decimals = 0, decSep = null;
    var dm = /[.,](\d{1,4})$/.exec(core);
    if (dm) {
      decSep = core.charAt(core.length - dm[1].length - 1);
      // A single separator with exactly 3 digits after it is ambiguous ("1,234").
      // Treat it as a group separator unless the native value says otherwise.
      var sepCount = core.split(decSep).length - 1;
      if (dm[1].length === 3 && sepCount === 1) {
        var asGrouped = parseFloat(core.split(decSep).join(""));
        var asDecimal = parseFloat(core.replace(decSep, "."));
        var nv = typeof smp.nativeValue === "number" ? Math.abs(smp.nativeValue) : null;
        if (nv !== null && Math.abs(nv - asDecimal) < Math.abs(nv - asGrouped)) decimals = 3;
        else if (nv !== null && Math.abs(nv - asDecimal) >= Math.abs(nv - asGrouped)) { decimals = 0; decSep = null; }
        else decimals = 0;
        if (decimals === 0) decSep = null;
      } else {
        decimals = dm[1].length;
      }
    }
    decimalsVotes[decimals] = (decimalsVotes[decimals] || 0) + 1;

    // Thousands grouping: any separator that is not the decimal separator
    var groupPart = decSep ? core.slice(0, core.length - decimals - 1) : core;
    if (/[.,  ]/.test(groupPart)) thousandsSeen = true;
    var intDigits = groupPart.replace(/[^\d]/g, "").length;
    if (intDigits >= 4) thousandsPossible = true;

    // Displayed numeric value (normalized) → percent multiplier check
    var normalized = groupPart.replace(/[^\d]/g, "") + (decimals ? "." + core.slice(core.length - decimals) : "");
    var displayed = parseFloat(normalized);
    if (neg) displayed = -displayed;
    if (isPct && typeof smp.nativeValue === "number" && !isNaN(displayed) && displayed !== 0) {
      var errAs100 = Math.abs(smp.nativeValue * 100 - displayed) / Math.abs(displayed);
      var errAs1   = Math.abs(smp.nativeValue - displayed) / Math.abs(displayed);
      if (errAs100 <= errAs1) multiplierVotes[100]++;
      else multiplierVotes[1]++;
    }
  });

  function topVote(votes, fallback) {
    var best = fallback, bestN = 0;
    Object.keys(votes).forEach(function (k) {
      if (votes[k] > bestN) { bestN = votes[k]; best = k; }
    });
    return best;
  }

  var half = samples.length / 2;
  pattern.prefix   = topVote(prefixVotes, "");
  pattern.suffix   = topVote(suffixVotes, "");
  pattern.decimals = parseInt(topVote(decimalsVotes, "0"), 10) || 0;
  pattern.negativeStyle = parenVotes > 0 ? "paren" : "minus";
  pattern.thousands = thousandsPossible ? thousandsSeen : true;

  if (pctVotes >= half && pctVotes > 0) {
    pattern.kind = "percent";
    pattern.suffix = "%";
    pattern.multiplier = multiplierVotes[100] >= multiplierVotes[1] ? 100 : 1;
  } else if (/[$€£¥]/.test(pattern.prefix)) {
    pattern.kind = "currency";
  }
  return pattern;
}

/** Resolve the active format pattern for a metric. */
function metricPattern(metric) {
  var fmt = metric.format || defaultFormat();
  if (fmt.mode === "custom" && fmt.custom) return fmt.custom;
  if (fmt.inferred) return fmt.inferred;
  if (metric.type === "ratio") {
    return { kind: "percent", prefix: "", suffix: "%", decimals: 1, thousands: true, negativeStyle: "minus", multiplier: 100 };
  }
  return defaultCustomPattern();
}

function applyPattern(value, pattern, opts) {
  if (value === null || value === undefined || isNaN(value)) return "—";
  var v = value * (pattern.multiplier || 1);
  if (pattern.kind === "percent" && !pattern.multiplier) v = value * 100;

  var neg = v < 0;
  var abs = Math.abs(v);
  var body = null;

  var abbrev = (opts && opts.abbrev) || pattern.abbreviate;
  if (abbrev && pattern.kind !== "percent" && abs >= 1000) {
    var tiers = [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]];
    for (var i = 0; i < tiers.length; i++) {
      if (abs >= tiers[i][0]) {
        // The configured decimal places hold on abbreviated values too.
        // Runtime abbreviations (opts.abbrev, e.g. tight donut centers) keep
        // the compact 1-decimal style with .0 trimmed.
        if (pattern.abbreviate) {
          body = (abs / tiers[i][0]).toFixed(pattern.decimals) + tiers[i][1];
        } else {
          body = (abs / tiers[i][0]).toFixed(1).replace(/\.0$/, "") + tiers[i][1];
        }
        break;
      }
    }
  }
  if (body === null) {
    body = pattern.thousands
      ? abs.toLocaleString("en-US", { minimumFractionDigits: pattern.decimals, maximumFractionDigits: pattern.decimals })
      : abs.toFixed(pattern.decimals);
  }
  var out = (pattern.prefix || "") + body + (pattern.suffix || "");
  if (neg) {
    out = pattern.negativeStyle === "paren" ? "(" + out + ")" : "-" + out;
  }
  return out;
}

function formatMetricValue(value, metric, opts) {
  return applyPattern(value, metricPattern(metric), opts);
}

/**
 * Layer-aware formatting: layers default to the metric registry's format but
 * can override it with their own custom pattern (layer.format).
 */
function layerFormatValue(value, metric, layer, opts) {
  if (layer && layer.format && layer.format.mode === "custom" && layer.format.custom) {
    return applyPattern(value, layer.format.custom, opts);
  }
  return formatMetricValue(value, metric, opts);
}

/** Auto-suggest ratio metrics from "X (Num)" / "X (Denom)" style field pairs. */
function suggestRatioMetrics(measureNames, existingMetrics) {
  var numRe = /^(.+?)\s*[\(\[]\s*(num|numerator)\s*[\)\]]\s*$/i;
  var denRe = /^(.+?)\s*[\(\[]\s*(denom|denominator|den)\s*[\)\]]\s*$/i;
  var nums = {}, dens = {};
  measureNames.forEach(function (n) {
    var clean = cleanFieldName(n);
    var m = numRe.exec(clean);
    if (m) { nums[m[1].trim().toLowerCase()] = { base: m[1].trim(), field: n }; return; }
    m = denRe.exec(clean);
    if (m) { dens[m[1].trim().toLowerCase()] = { base: m[1].trim(), field: n }; }
  });
  var existing = {};
  (existingMetrics || []).forEach(function (mt) {
    if (mt.type === "ratio") existing[(mt.numeratorField || "") + "|" + (mt.denominatorField || "")] = true;
  });
  var out = [];
  Object.keys(nums).forEach(function (k) {
    if (dens[k] && !existing[nums[k].field + "|" + dens[k].field]) {
      out.push({ label: nums[k].base, numeratorField: nums[k].field, denominatorField: dens[k].field });
    }
  });
  return out;
}

/* ─── 6. Aggregation ─────────────────────────────────────── */

/**
 * Raw field references a metric needs, as {field, mn} entries.
 * mn is the Measure Names filter for metrics that live inside Tableau's
 * combined [Measure Values] field — several metrics share one column and
 * are told apart by the Measure Names value on each row.
 */
function metricRawFields(metric) {
  if (!metric) return [];
  if (metric.type === "ratio") {
    return [{ field: metric.numeratorField, mn: null }, { field: metric.denominatorField, mn: null }];
  }
  return [{ field: metric.field, mn: metric.mnFilter || null }];
}

function rawFieldKey(field, mn) {
  return field + "\x00" + (mn || "");
}

/** The [Measure Names] column, wherever it is (matched by cleaned name). */
function findMeasureNamesColumn(columns) {
  for (var c = 0; c < columns.length; c++) {
    if (cleanFieldName(columns[c].fieldName).toLowerCase() === "measure names") return columns[c];
  }
  return null;
}

/** True when a shelf field is Tableau's combined [Measure Values]. */
function isMeasureValuesField(name) {
  return cleanFieldName(name).toLowerCase() === "measure values";
}

function metricById(cfg, id) {
  for (var i = 0; i < cfg.metrics.length; i++) {
    if (cfg.metrics[i].id === id) return cfg.metrics[i];
  }
  return null;
}

/**
 * Resolve a layer's content metric for one instance. The sentinel id
 * "__pointMeasure__" means "the point's own measure": when the Points field
 * is [Measure Names], each point resolves to the metric of that measure —
 * one BAN per measure, each with its own value and its own native format.
 */
var POINT_MEASURE_ID = "__pointMeasure__";

function layerMetric(cfg, layer, inst) {
  var id = layer && layer.options ? layer.options.metricId : null;
  if (id === POINT_MEASURE_ID) {
    if (!inst || !inst.label) return null;
    for (var i = 0; i < cfg.metrics.length; i++) {
      var m = cfg.metrics[i];
      if (m.mnFilter === inst.label || m.label === inst.label) return m;
    }
    return null;
  }
  return metricById(cfg, id);
}

function toDate(v) {
  if (v instanceof Date) return v;
  if (typeof v === "string" || typeof v === "number") {
    var d = new Date(v);
    if (!isNaN(d.getTime())) return d;
  }
  return null;
}

function bucketDate(d, bucket) {
  var y = d.getFullYear(), m = d.getMonth();
  switch (bucket) {
    case "year":
      return { key: String(y), label: String(y), sortValue: new Date(y, 0, 1).getTime() };
    case "quarter":
      var q = Math.floor(m / 3);
      return { key: y + "-Q" + (q + 1), label: "Q" + (q + 1) + " " + y, sortValue: new Date(y, q * 3, 1).getTime() };
    case "month":
      return { key: y + "-" + (m < 9 ? "0" : "") + (m + 1), label: MONTHS_SHORT[m] + " " + String(y).slice(2), sortValue: new Date(y, m, 1).getTime() };
    case "week":
      var ws = new Date(y, m, d.getDate() - d.getDay());
      return { key: ws.toISOString().slice(0, 10), label: MONTHS_SHORT[ws.getMonth()] + " " + ws.getDate(), sortValue: ws.getTime() };
    case "weekday":
      var wd = d.getDay();
      return { key: "wd" + wd, label: WEEKDAYS_SHORT[wd], sortValue: wd };
    case "day":
    default:
      var ds = new Date(y, m, d.getDate());
      return { key: ds.toISOString().slice(0, 10), label: MONTHS_SHORT[m] + " " + d.getDate(), sortValue: ds.getTime() };
  }
}

function autoBucket(cache, dateCol) {
  var min = null, max = null;
  for (var r = 0; r < cache.data.length; r++) {
    var d = toDate(cache.data[r][dateCol.index].nativeValue);
    if (!d) continue;
    var t = d.getTime();
    if (min === null || t < min) min = t;
    if (max === null || t > max) max = t;
  }
  if (min === null) return "month";
  var days = (max - min) / 86400000;
  if (days > 1095) return "year";
  if (days > 180)  return "month";
  if (days > 45)   return "week";
  return "day";
}

/**
 * Group + aggregate. metrics: array of metric objects.
 * grouping: {type:"none"} | {type:"dim", field} | {type:"date", field, bucket}
 * Returns { buckets: [{key,label,sortValue,values:{metricId:n},avgValues:{metricId:n}}], missingFields: [] }
 * Ratios are computed per bucket as SUM(num)/SUM(den) — never averaged.
 * avgValues holds the row-mean for field metrics (used for coordinates,
 * which are not additive); for ratios avgValues === values.
 */
function aggregateBuckets(cache, metrics, grouping) {
  var entries = [], seen = {};
  metrics.forEach(function (mt) {
    metricRawFields(mt).forEach(function (rf) {
      if (!rf.field) return;
      var k = rawFieldKey(rf.field, rf.mn);
      if (!seen[k]) { seen[k] = true; entries.push({ field: rf.field, mn: rf.mn, key: k }); }
    });
  });

  var missing = [];
  var fieldCols = {};
  entries.forEach(function (en) {
    if (fieldCols[en.field] !== undefined || missing.indexOf(en.field) >= 0) return;
    var col = findColumnByName(cache.columns, en.field);
    if (col) fieldCols[en.field] = col.index;
    else missing.push(en.field);
  });

  // Metrics carved out of [Measure Values] filter rows by [Measure Names]
  var mnCol = null;
  if (entries.some(function (en) { return en.mn; })) {
    mnCol = findMeasureNamesColumn(cache.columns);
    if (!mnCol) missing.push("Measure Names");
  }

  var groupCol = null, effBucket = null, categoricalDates = false;
  if (grouping.type !== "none") {
    groupCol = findColumnByName(cache.columns, grouping.field);
    if (!groupCol) missing.push(grouping.field);
  }
  if (missing.length) return { buckets: [], missingFields: missing, bucket: null };

  if (grouping.type === "date") {
    effBucket = grouping.bucket === "auto" || !grouping.bucket ? autoBucket(cache, groupCol) : grouping.bucket;
  }

  var buckets = {}, order = [];
  for (var r = 0; r < cache.data.length; r++) {
    var row = cache.data[r];
    var key = "__all__", label = "", sortValue = 0;

    if (grouping.type === "dim") {
      var cell = row[groupCol.index];
      label = cell.formattedValue;
      key = label;
      sortValue = order.length;
    } else if (grouping.type === "date") {
      var d = toDate(row[groupCol.index].nativeValue);
      if (d) {
        var b = bucketDate(d, effBucket);
        key = b.key; label = b.label; sortValue = b.sortValue;
      } else {
        // Discrete date pill → strings; fall back to categorical in row order
        categoricalDates = true;
        label = row[groupCol.index].formattedValue;
        key = label;
        sortValue = order.length;
      }
    }

    var bkt = buckets[key];
    if (!bkt) {
      bkt = buckets[key] = { key: key, label: label, sortValue: sortValue, sums: {}, counts: {} };
      order.push(key);
    }
    entries.forEach(function (en) {
      if (en.mn) {
        var mnCell = row[mnCol.index];
        if (!mnCell || mnCell.formattedValue !== en.mn) return;
      }
      var v = row[fieldCols[en.field]].nativeValue;
      if (typeof v === "number" && !isNaN(v)) {
        bkt.sums[en.key] = (bkt.sums[en.key] || 0) + v;
        bkt.counts[en.key] = (bkt.counts[en.key] || 0) + 1;
      }
    });
  }

  var out = order.map(function (k) {
    var bkt = buckets[k];
    var values = {}, avgValues = {};
    metrics.forEach(function (mt) {
      if (mt.type === "ratio") {
        var num = bkt.sums[rawFieldKey(mt.numeratorField, null)] || 0;
        var den = bkt.sums[rawFieldKey(mt.denominatorField, null)] || 0;
        values[mt.id] = den === 0 ? null : num / den;
        avgValues[mt.id] = values[mt.id];
      } else {
        var fk = rawFieldKey(mt.field, mt.mnFilter || null);
        values[mt.id] = bkt.sums[fk] !== undefined ? bkt.sums[fk] : null;
        avgValues[mt.id] = bkt.counts[fk] ? bkt.sums[fk] / bkt.counts[fk] : null;
      }
    });
    return { key: bkt.key, label: bkt.label, sortValue: bkt.sortValue, values: values, avgValues: avgValues };
  });

  if (grouping.type === "date" && !categoricalDates) {
    out.sort(function (a, b) { return a.sortValue - b.sortValue; });
  }
  return { buckets: out, missingFields: [], bucket: effBucket };
}

/** Single total value for a metric over a cache (or slice). */
function aggregateTotal(cache, metric) {
  var res = aggregateBuckets(cache, [metric], { type: "none" });
  if (res.missingFields.length || !res.buckets.length) return { value: null, missingFields: res.missingFields };
  return { value: res.buckets[0].values[metric.id], missingFields: [] };
}

/* ─── 7. Canvas engine ───────────────────────────────────── */

function canvasExtent(cfg) {
  var c = cfg.canvas;
  var xr = (c.xMax - c.xMin) || 1;
  var yr = (c.yMax - c.yMin) || 1;
  return { xMin: c.xMin, xMax: c.xMax, yMin: c.yMin, yMax: c.yMax, xr: xr, yr: yr };
}

/**
 * The extent the canvas is currently rendered at. Normally the configured
 * extent; while a zoomed render is in progress it's the zoom bounding box.
 * Layer coordinates always live in config space — only the mapping to
 * percentages changes.
 */
var _renderExtent = null;

function viewExtent(cfg) {
  return _renderExtent || canvasExtent(cfg);
}

/** Canvas x → percent from the left edge. */
function pctX(cfg, x) {
  var e = viewExtent(cfg);
  return (x - e.xMin) / e.xr * 100;
}

/** Canvas y → percent from the top edge (canvas is y-up). */
function pctY(cfg, y) {
  var e = viewExtent(cfg);
  return (e.yMax - y) / e.yr * 100;
}

/** Width/height in canvas units → percent. */
function pctW(cfg, w) { return w / viewExtent(cfg).xr * 100; }
function pctH(cfg, h) { return h / viewExtent(cfg).yr * 100; }

/**
 * Bounding box of every visible layer flagged for zoom (inZoom), padded by
 * canvas.zoom.pad percent of the span. Returns null when nothing qualifies.
 */
function computeZoomExtent(cfg, cache) {
  var minX = null, maxX = null, minY = null, maxY = null;
  function grow(x0, x1, y0, y1) {
    if (minX === null || x0 < minX) minX = x0;
    if (maxX === null || x1 > maxX) maxX = x1;
    if (minY === null || y0 < minY) minY = y0;
    if (maxY === null || y1 > maxY) maxY = y1;
  }
  cfg.layers.forEach(function (layer) {
    if (!layer.visible || layer.inZoom === false) return;
    var resolved = resolveInstances(layer, cfg, cache);
    if (resolved.error) return;
    var isLine = layer.type === "shape" && (layer.options.shape === "line" || layer.options.shape === "arrow");
    resolved.instances.forEach(function (inst) {
      if (isLine) {
        grow(Math.min(inst.x, layer.options.x2), Math.max(inst.x, layer.options.x2),
             Math.min(inst.y, layer.options.y2), Math.max(inst.y, layer.options.y2));
      } else {
        grow(inst.x - layer.size.w / 2, inst.x + layer.size.w / 2,
             inst.y - layer.size.h / 2, inst.y + layer.size.h / 2);
      }
    });
  });
  if (minX === null) return null;
  var padPct = (cfg.canvas.zoom && Number(cfg.canvas.zoom.pad)) || 0;
  var padX = Math.max((maxX - minX) * padPct / 100, 0.5);
  var padY = Math.max((maxY - minY) * padPct / 100, 0.5);
  minX -= padX; maxX += padX; minY -= padY; maxY += padY;
  return { xMin: minX, xMax: maxX, yMin: minY, yMax: maxY, xr: (maxX - minX) || 1, yr: (maxY - minY) || 1 };
}

/** Shallow slice of the data cache: rows where column === formatted value. */
function sliceCache(cache, colIndex, value) {
  var rows = [];
  for (var r = 0; r < cache.data.length; r++) {
    var cell = cache.data[r][colIndex];
    if (cell && cell.formattedValue === value) rows.push(cache.data[r]);
  }
  return { columns: cache.columns, data: rows };
}

/** Unique formatted values of a column, in data or alpha order. */
function pointValues(cache, col, sort) {
  var seen = {}, out = [];
  for (var r = 0; r < cache.data.length; r++) {
    var cell = cache.data[r][col.index];
    var v = cell ? cell.formattedValue : "";
    if (!seen[v]) { seen[v] = true; out.push(v); }
  }
  if (sort === "alpha") out.sort(function (a, b) { return a.localeCompare(b); });
  return out;
}

/** Auto-layout slot for instance i of n. */
function autoSlot(p, i) {
  var col, row;
  if (p.arrangement === "grid") {
    var cols = Math.max(1, Math.round(p.columns) || 1);
    col = i % cols;
    row = Math.floor(i / cols);
  } else if (p.arrangement === "column") {
    col = 0; row = i;
  } else { // row
    col = i; row = 0;
  }
  return { x: p.originX + col * p.spacingX, y: p.originY - row * p.spacingY };
}

/**
 * Resolve a layer to its point instances.
 * Returns { instances: [{key,label,x,y,slice}], error }.
 * Modes:
 *   manual   → one static anchor, slice = whole cache
 *   auto     → one per point value, grid/row/column slots
 *   perValue → one per point value, hand-placed (fallback to auto slot)
 *   fields   → one per point value, x/y from metric averages
 */
function resolveInstances(layer, cfg, cache) {
  var p = layer.placement;

  if (p.mode === "manual") {
    return { instances: [{ key: "__static__", label: "", x: p.x, y: p.y, slice: cache }], error: null };
  }

  if (!p.pointsField) return { instances: [], error: "Pick a Points field" };
  var col = findColumnByName(cache.columns, p.pointsField);
  if (!col) return { instances: [], error: "Field not in data: " + cleanFieldName(p.pointsField) };

  var values = pointValues(cache, col, p.sort);
  if (!values.length) return { instances: [], error: "No data" };

  // Sort points by a metric's aggregated value (uses the layer's own metric,
  // falling back to the first registered metric)
  if (p.sort === "valueAsc" || p.sort === "valueDesc") {
    var sortMetric = metricById(cfg, layer.options && layer.options.metricId) || cfg.metrics[0] || null;
    if (sortMetric) {
      var sres = aggregateBuckets(cache, [sortMetric], { type: "dim", field: p.pointsField });
      if (!sres.missingFields.length) {
        var vmap = {};
        sres.buckets.forEach(function (b) { vmap[b.key] = b.values[sortMetric.id]; });
        values.sort(function (a, b) {
          var va = vmap[a] === null || vmap[a] === undefined ? -Infinity : vmap[a];
          var vb = vmap[b] === null || vmap[b] === undefined ? -Infinity : vmap[b];
          return p.sort === "valueDesc" ? vb - va : va - vb;
        });
      }
    }
  }

  var xyByKey = null;
  if (p.mode === "fields") {
    var xm = metricById(cfg, p.xMetricId), ym = metricById(cfg, p.yMetricId);
    if (!xm || !ym) return { instances: [], error: "Pick X and Y metrics" };
    var res = aggregateBuckets(cache, [xm, ym], { type: "dim", field: p.pointsField });
    if (res.missingFields.length) return { instances: [], error: "Field not in data: " + res.missingFields.map(cleanFieldName).join(", ") };
    xyByKey = {};
    res.buckets.forEach(function (b) {
      // Coordinates are not additive — use the row-mean for field metrics
      xyByKey[b.key] = { x: b.avgValues[xm.id], y: b.avgValues[ym.id] };
    });

    // Scale to fit: normalize the data ranges onto the configured extent with
    // 10% padding, so any pair of measures lands on the canvas without the
    // user matching coordinate ranges by hand. Always maps to the CONFIG
    // extent (never the zoomed view) so zoom stays a pure display transform.
    if (p.fitToCanvas) {
      var xs = [], ys = [];
      Object.keys(xyByKey).forEach(function (k) {
        var pt = xyByKey[k];
        if (pt.x !== null && !isNaN(pt.x)) xs.push(pt.x);
        if (pt.y !== null && !isNaN(pt.y)) ys.push(pt.y);
      });
      if (xs.length && ys.length) {
        var e = canvasExtent(cfg);
        var xMinD = Math.min.apply(null, xs), xMaxD = Math.max.apply(null, xs);
        var yMinD = Math.min.apply(null, ys), yMaxD = Math.max.apply(null, ys);
        var padX = e.xr * 0.1, padY = e.yr * 0.1;
        Object.keys(xyByKey).forEach(function (k) {
          var pt = xyByKey[k];
          if (pt.x === null || pt.y === null || isNaN(pt.x) || isNaN(pt.y)) return;
          pt.x = xMaxD === xMinD ? e.xMin + e.xr / 2
            : e.xMin + padX + (pt.x - xMinD) / (xMaxD - xMinD) * (e.xr - padX * 2);
          pt.y = yMaxD === yMinD ? e.yMin + e.yr / 2
            : e.yMin + padY + (pt.y - yMinD) / (yMaxD - yMinD) * (e.yr - padY * 2);
        });
      }
    }
  }

  var instances = [];
  values.forEach(function (v, i) {
    var pos;
    if (p.mode === "fields") {
      pos = xyByKey[v];
      if (!pos || pos.x === null || pos.y === null || isNaN(pos.x) || isNaN(pos.y)) return;
    } else if (p.mode === "perValue") {
      pos = p.positions[v] || autoSlot(p, i);
    } else {
      pos = autoSlot(p, i);
    }
    instances.push({ key: v, label: v, x: pos.x, y: pos.y, slice: sliceCache(cache, col.index, v) });
  });
  return { instances: instances, error: null };
}

/**
 * Resolve conditional-formatting color for one instance (or null).
 * valueOverride: when the cond metric is "same as content" and the layer
 * displays something other than the slice total (e.g. a latest-period BAN),
 * compare that displayed value instead of re-aggregating.
 */
function resolveCondColor(layer, inst, cfg, fallbackMetricId, valueOverride) {
  var c = layer.cond;
  if (!c || !c.enabled) return null;
  var metric = c.metricId ? metricById(cfg, c.metricId) : layerMetric(cfg, layer, inst);
  if (!metric && fallbackMetricId) metric = metricById(cfg, fallbackMetricId);
  if (!metric) return null;
  var val = (!c.metricId && valueOverride !== undefined && valueOverride !== null)
    ? valueOverride
    : aggregateTotal(inst.slice, metric).value;
  if (val === null) return null;

  var goal;
  if (c.goalType === "metric") {
    var gm = metricById(cfg, c.goalMetricId);
    if (!gm) return null;
    goal = aggregateTotal(inst.slice, gm).value;
    if (goal === null) return null;
  } else {
    goal = Number(c.goalConst) || 0;
  }
  var good = c.direction === "lower" ? val <= goal : val >= goal;
  var color = good ? c.goodColor : c.badColor;
  return color || null; // "" = None chip → keep the default color
}

/** Resolve {tokens} in a text template against one instance. */
function resolveTemplate(tpl, layer, inst, cfg) {
  return String(tpl == null ? "" : tpl).replace(/\{([^{}]+)\}/g, function (_, raw) {
    var token = raw.trim();
    if (/^point$/i.test(token)) return inst.label || "All";

    // 1. Metric by label (or id)
    for (var i = 0; i < cfg.metrics.length; i++) {
      var mt = cfg.metrics[i];
      if (mt.label.toLowerCase() === token.toLowerCase() || mt.id === token) {
        return layerFormatValue(aggregateTotal(inst.slice, mt).value, mt, layer);
      }
    }
    // 2. Column by cleaned field name → first value in the slice
    var col = findColumnByName(inst.slice.columns, token);
    if (col) {
      for (var r = 0; r < inst.slice.data.length; r++) {
        var cell = inst.slice.data[r][col.index];
        if (cell && cell.formattedValue !== null && cell.formattedValue !== "") return cell.formattedValue;
      }
      return "—";
    }
    return "{" + token + "}";
  });
}

/* ─── 8. Content renderers ───────────────────────────────── */

function contentMissing(el, msg) {
  el.innerHTML = '<div class="ml-missing">' + esc(msg) + "</div>";
}

/* — Text — */
function renderTextContent(el, layer, inst, cfg) {
  var o = layer.options;
  var text = resolveTemplate(o.template, layer, inst, cfg);
  var styles = [
    "font-size:" + clampNum(o.size, 8, 96) + "px",
    "font-weight:" + (o.weight || "600"),
    "color:" + (o.color || "#0f172a"),
    "text-align:" + (o.align || "center"),
    "line-height:" + (o.lineHeight || 1.3),
    "justify-content:" + (o.align === "left" ? "flex-start" : o.align === "right" ? "flex-end" : "center"),
    "align-items:" + (o.vAlign === "top" ? "flex-start" : o.vAlign === "bottom" ? "flex-end" : "center"),
  ];
  if (o.uppercase) styles.push("text-transform:uppercase");
  if (o.letterSpacing) styles.push("letter-spacing:" + o.letterSpacing + "em");
  if (o.italic) styles.push("font-style:italic");
  if (o.underline) styles.push("text-decoration:underline");
  if (o.bgEnabled && o.bgColor) {
    styles.push("background:" + esc(o.bgColor));
    styles.push("padding:" + clampNum(o.padding, 0, 40) + "px");
    styles.push("border-radius:" + clampNum(o.radius, 0, 40) + "px");
  }
  el.innerHTML = '<div class="ml-text" style="' + styles.join(";") + '">' + esc(text) + "</div>";
}

/* — BAN / KPI — */
function renderBanContent(el, layer, inst, cfg) {
  var o = layer.options;
  var metric = layerMetric(cfg, layer, inst);
  if (!metric) return contentMissing(el, "Pick a metric");

  // Value: slice total, or the latest date-bucket value (KPI-card style)
  var banValue = null, asOfLabel = null;
  if (o.valueMode === "latest" && o.dateField) {
    var lres = aggregateBuckets(inst.slice, [metric], { type: "date", field: o.dateField, bucket: o.bucket || "month" });
    if (lres.missingFields.length) return contentMissing(el, "Field not in data");
    var lbks = lres.buckets.filter(function (b) { return b.values[metric.id] !== null; });
    if (lbks.length) {
      banValue = lbks[lbks.length - 1].values[metric.id];
      asOfLabel = lbks[lbks.length - 1].label;
    }
  }
  if (banValue === null) {
    var total = aggregateTotal(inst.slice, metric);
    if (total.missingFields.length) return contentMissing(el, "Field not in data");
    banValue = total.value;
    asOfLabel = null;
  }

  var pal = palette(cfg);
  var condColor = resolveCondColor(layer, inst, cfg, o.metricId, banValue);
  var indicator = (layer.cond && layer.cond.indicator) || "text";
  var valueColor = (condColor && indicator === "text") ? condColor : (o.valueColor || "#0f172a");
  var align = o.align || "center";

  var labelTxt = o.label ? resolveTemplate(o.label, layer, inst, cfg) : "";

  var html = '<div class="ml-ban" style="align-items:' +
    (align === "left" ? "flex-start" : align === "right" ? "flex-end" : "center") + ';text-align:' + align + ';">';
  if (labelTxt) html += '<div class="ml-ban-label">' + esc(labelTxt) + "</div>";
  var dotHtml = (condColor && indicator === "dot")
    ? '<span class="ml-cond-dot" style="background:' + esc(condColor) + '"></span>' : "";
  html += '<div class="ml-ban-value" style="color:' + esc(valueColor) + '">' + dotHtml +
    esc(layerFormatValue(banValue, metric, layer)) + "</div>";

  // Delta vs prior period (pop) or the same period last year (yoy)
  var deltaHtml = "";
  if (o.delta && o.delta.enabled && o.delta.dateField) {
    var dres = aggregateBuckets(inst.slice, [metric], { type: "date", field: o.delta.dateField, bucket: o.delta.bucket || "month" });
    var bks = dres.buckets.filter(function (b) { return b.values[metric.id] !== null; });
    if (bks.length >= 2) {
      var curBkt = bks[bks.length - 1];
      var prevBkt = null, vsLabel = "";
      if (o.delta.comparison === "yoy" && dres.bucket && dres.bucket !== "weekday") {
        var d0 = new Date(curBkt.sortValue);
        d0.setFullYear(d0.getFullYear() - 1);
        var targetKey = bucketDate(d0, dres.bucket).key;
        for (var bi = 0; bi < bks.length; bi++) {
          if (bks[bi].key === targetKey) { prevBkt = bks[bi]; break; }
        }
        if (prevBkt) vsLabel = "vs " + prevBkt.label;
      } else {
        prevBkt = bks[bks.length - 2];
        vsLabel = "vs prior " + (dres.bucket || o.delta.bucket || "month");
      }
      if (prevBkt) {
        var cur = curBkt.values[metric.id];
        var prev = prevBkt.values[metric.id];
        if (prev !== 0 && prev !== null && cur !== null) {
          var pct = (cur - prev) / Math.abs(prev) * 100;
          var up = pct >= 0;
          deltaHtml = '<span class="ml-ban-delta" style="color:' + (up ? pal.good : pal.bad) + '">' +
            (up ? "▲" : "▼") + " " + Math.abs(pct).toFixed(1) + "%</span>" +
            '<span class="ml-ban-delta-lbl">' + esc(vsLabel) + "</span>";
        }
      }
    }
  }
  var asOfHtml = (asOfLabel && o.showAsOf !== false)
    ? '<span class="ml-ban-asof">As of ' + esc(asOfLabel) + "</span>" : "";
  if (deltaHtml || asOfHtml) html += '<div class="ml-ban-caption">' + deltaHtml + asOfHtml + "</div>";
  if (o.spark && o.spark.enabled && o.spark.dateField) html += '<div class="ml-ban-spark"></div>';
  html += "</div>";
  el.innerHTML = html;

  // Status indicators on the box itself (KPI-card style)
  if (condColor && (indicator === "barLeft" || indicator === "barTop")) {
    var strip = document.createElement("div");
    strip.className = "ml-cond-bar " + (indicator === "barLeft" ? "ml-cond-bar-left" : "ml-cond-bar-top");
    strip.style.background = condColor;
    el.appendChild(strip);
    // Breathing room between the status bar and the BAN content
    el.classList.add(indicator === "barLeft" ? "ml-cond-pad-left" : "ml-cond-pad-top");
  } else if (condColor && indicator === "cell") {
    el.style.background = hexWithOpacity(condColor, 0.15);
    el.style.borderRadius = "6px";
  }

  if (o.spark && o.spark.enabled && o.spark.dateField) {
    var sres = aggregateBuckets(inst.slice, [metric], { type: "date", field: o.spark.dateField, bucket: o.spark.bucket || "month" });
    var entries = sres.buckets.filter(function (b) { return b.values[metric.id] !== null; });
    entries = lastPeriods(entries, o.spark.periods);
    var host = el.querySelector(".ml-ban-spark");
    if (host && entries.length >= 2) {
      var w = host.clientWidth || 100, h = Math.max(host.clientHeight || 0, 22);
      host.innerHTML = sparklineSvg(entries.map(function (b) { return b.values[metric.id]; }), pal.accent, o.spark.showArea, w, h);
      // Tooltips show the period under the cursor while hovering the sparkline
      el._mlSeries = {
        metric: metric,
        host: host,
        points: entries.map(function (b) { return { label: b.label, v: b.values[metric.id] }; }),
      };
    }
  }
}

function sparklineSvg(values, color, mode, w, h) {
  var min = Math.min.apply(null, values), max = Math.max.apply(null, values);
  var range = max - min || 1;
  var padX = 3, padY = 4;
  var n = values.length;
  var pts = values.map(function (v, i) {
    var x = padX + (i / (n - 1)) * (w - padX * 2);
    var y = padY + (1 - (v - min) / range) * (h - padY * 2);
    return x.toFixed(1) + "," + y.toFixed(1);
  });
  // mode: true/"both" = line + light area, "line" = line only,
  // "area" = filled area only (stronger fill, no stroke)
  var m = mode === true ? "both" : (mode || "line");
  var area = "";
  if (m !== "line") {
    var bottom = (h - padY).toFixed(1);
    area = '<path d="M' + pts[0].split(",")[0] + "," + bottom + " L" + pts.join(" L") +
      " L" + pts[n - 1].split(",")[0] + "," + bottom + 'Z" fill="' + color + '" opacity="' + (m === "area" ? "0.35" : "0.12") + '"/>';
  }
  var lineHtml = "", dotHtml = "";
  if (m !== "area") {
    var last = pts[n - 1].split(",");
    lineHtml = '<polyline points="' + pts.join(" ") + '" fill="none" stroke="' + color + '" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>';
    dotHtml = '<circle cx="' + last[0] + '" cy="' + last[1] + '" r="2.5" fill="' + color + '"/>';
  }
  return '<svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + " " + h + '" style="display:block;overflow:visible;">' +
    area + lineHtml + dotHtml +
    "</svg>";
}

/** Keep only the last n entries of a date-bucket series (0 = all). */
function lastPeriods(entries, n) {
  n = Number(n) || 0;
  return n > 0 && entries.length > n ? entries.slice(entries.length - n) : entries;
}

/**
 * Shared axis chrome for the Line/Area chart and Column chart renderers.
 * Kept as two small helpers rather than duplicated per-renderer, since both
 * charts need the same gridline/label math against different plot shapes.
 */

/** Padding to reserve around the plot area, given which axes are visible. */
function chartPadding(showYAxis, showXAxis) {
  return {
    PT: 4, PR: 4,
    PL: showYAxis ? 30 : 3,
    PB: showXAxis ? 14 : 4,
  };
}

/**
 * Y-axis gridlines + value labels, evenly spaced across the plot rect.
 * rect: {left, right, top, bottom}. Values are formatted through the
 * layer's own metric format (registry default or per-layer override).
 */
function yAxisFragment(minY, maxY, rect, metric, layer, cfg, axisColor, axisFontSize, showGridlines) {
  var lines = [];
  var steps = 3;
  for (var g = 0; g <= steps; g++) {
    var v = minY + (maxY - minY) * (g / steps);
    var y = (rect.bottom - (rect.bottom - rect.top) * (g / steps)).toFixed(1);
    if (showGridlines !== false) {
      lines.push('<line x1="' + rect.left.toFixed(1) + '" y1="' + y + '" x2="' + rect.right.toFixed(1) + '" y2="' + y +
        '" stroke="' + esc(axisColor) + '" stroke-width="1" opacity="0.25"/>');
    }
    lines.push('<text x="' + (rect.left - 4).toFixed(1) + '" y="' + y + '" text-anchor="end" dominant-baseline="middle" ' +
      'fill="' + esc(axisColor) + '" font-size="' + axisFontSize + '" class="ml-axis-text">' +
      esc(layerFormatValue(v, metric, layer, { abbrev: true })) + "</text>");
  }
  return lines.join("");
}

/**
 * X-axis category/date labels, thinned to roughly one per 42px so they
 * don't overlap; the first and last label always show.
 */
function xAxisFragment(labels, toX, y, axisColor, axisFontSize, plotW) {
  var n = labels.length;
  var labelEvery = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(plotW / 42))));
  var out = [];
  for (var i = 0; i < n; i++) {
    if (i % labelEvery !== 0 && i !== n - 1) continue;
    out.push('<text x="' + toX(i).toFixed(1) + '" y="' + y + '" text-anchor="middle" ' +
      'fill="' + esc(axisColor) + '" font-size="' + axisFontSize + '" class="ml-axis-text">' + esc(labels[i]) + "</text>");
  }
  return out.join("");
}

/** Arrowhead polygon points for a line ending at (x2,y2). */
function arrowHeadPoints(x1, y1, x2, y2, len) {
  var ang = Math.atan2(y2 - y1, x2 - x1);
  var a1 = ang + Math.PI - 0.45, a2 = ang + Math.PI + 0.45;
  return x2.toFixed(1) + "," + y2.toFixed(1) + " " +
    (x2 + len * Math.cos(a1)).toFixed(1) + "," + (y2 + len * Math.sin(a1)).toFixed(1) + " " +
    (x2 + len * Math.cos(a2)).toFixed(1) + "," + (y2 + len * Math.sin(a2)).toFixed(1);
}

/* — Shape (circle / ellipse / rect / diagonal arrows; free line & arrow live in the underlay SVG) — */
function renderShapeContent(el, layer, inst, cfg) {
  var o = layer.options;

  // Diagonal arrows: drawn corner-to-corner inside the box
  if (o.shape === "arrowUp" || o.shape === "arrowDown") {
    var W = el.clientWidth || 100, H = el.clientHeight || 100;
    var sw = o.strokeWidth > 0 ? o.strokeWidth : 2;
    var color = o.stroke || o.fill || "#64748b";
    var pad = Math.max(4, sw * 2.5);
    var x1 = pad, x2 = W - pad;
    var y1 = o.shape === "arrowUp" ? H - pad : pad;
    var y2 = o.shape === "arrowUp" ? pad : H - pad;
    el.innerHTML = '<svg class="ml-shape-svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + " " + H + '">' +
      '<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 +
        '" stroke="' + esc(color) + '" stroke-width="' + sw + '" stroke-linecap="round"/>' +
      '<polygon points="' + arrowHeadPoints(x1, y1, x2, y2, Math.max(8, sw * 3.5)) + '" fill="' + esc(color) + '"/>' +
      "</svg>";
    return;
  }

  var fill = o.fill || "transparent";
  var styles = [
    "background:" + (o.fill ? hexWithOpacity(fill, o.fillOpacity) : "transparent"),
    "border:" + (o.strokeWidth > 0 && o.stroke ? o.strokeWidth + "px solid " + o.stroke : "none"),
  ];
  if (o.shape === "circle") {
    // A real circle: diameter = the smaller box side, centered (never an oval)
    var dW = el.clientWidth, dH = el.clientHeight;
    styles.push("border-radius:50%");
    if (dW && dH) {
      var d = Math.min(dW, dH);
      styles.push("width:" + d + "px", "height:" + d + "px");
    } else {
      styles.push("width:100%", "height:100%");
    }
    el.innerHTML = '<div class="ml-shape-wrap"><div class="ml-shape" style="' + styles.join(";") + '"></div></div>';
    return;
  }
  if (o.shape === "ellipse") styles.push("border-radius:50%");
  else styles.push("border-radius:" + clampNum(o.rounded, 0, 60) + "px");
  el.innerHTML = '<div class="ml-shape" style="' + styles.join(";") + '"></div>';
}

/** #rrggbb + alpha → rgba() (leaves non-hex strings untouched). */
function hexWithOpacity(hex, alpha) {
  var a = alpha === undefined || alpha === null ? 1 : clampNum(alpha, 0, 1);
  var m = /^#([0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m || a >= 1) return hex;
  var n = parseInt(m[1], 16);
  return "rgba(" + (n >> 16 & 255) + "," + (n >> 8 & 255) + "," + (n & 255) + "," + a + ")";
}

/** Lines/arrows for one layer instance → SVG fragments in pixel space. */
function underlaySvgFragment(layer, inst, cfg, W, H) {
  var o = layer.options;
  var x1 = pctX(cfg, inst.x) / 100 * W, y1 = pctY(cfg, inst.y) / 100 * H;
  var x2 = pctX(cfg, o.x2) / 100 * W,  y2 = pctY(cfg, o.y2) / 100 * H;
  var color = o.stroke || o.fill || "#64748b";
  var sw = o.strokeWidth > 0 ? o.strokeWidth : 1.5;
  var frag = '<line x1="' + x1.toFixed(1) + '" y1="' + y1.toFixed(1) + '" x2="' + x2.toFixed(1) + '" y2="' + y2.toFixed(1) +
    '" stroke="' + esc(color) + '" stroke-width="' + sw + '" stroke-linecap="round"/>';
  if (o.shape === "arrow") {
    frag += '<polygon points="' + arrowHeadPoints(x1, y1, x2, y2, Math.max(7, sw * 3.5)) + '" fill="' + esc(color) + '"/>';
  }
  return frag;
}

/* — Bar (single / progress / bullet) — */
function renderBarContent(el, layer, inst, cfg, env) {
  var o = layer.options;
  var metric = layerMetric(cfg, layer, inst);
  if (!metric) return contentMissing(el, "Pick a metric");

  var total = aggregateTotal(inst.slice, metric);
  if (total.missingFields.length) return contentMissing(el, "Field not in data");
  var v = total.value;
  if (v === null) return contentMissing(el, "No data");

  var pal = palette(cfg);
  var condColor = resolveCondColor(layer, inst, cfg, o.metricId);
  var fillColor = condColor || o.barColor || pal.accent;
  var trackColor = o.trackColor || "#f1f5f9";

  function goalValue() {
    if (o.goalType === "metric") {
      var gm = metricById(cfg, o.goalMetricId);
      return gm ? aggregateTotal(inst.slice, gm).value : null;
    }
    return Number(o.goalConst) || 0;
  }

  var labelHtml = o.showLabel && inst.label ? '<div class="ml-bar-label">' + esc(inst.label) + "</div>" : "";

  // Value line: metric value, "/ goal" for progress, optional % of the layer total
  var valueParts = [];
  var goal = (o.style === "progress" || o.style === "bullet") ? goalValue() : null;
  if (o.showValue) {
    var vtxt = esc(layerFormatValue(v, metric, layer));
    if (o.style === "progress" && goal) vtxt += '<span class="ml-bar-goal"> / ' + esc(layerFormatValue(goal, metric, layer)) + "</span>";
    valueParts.push(vtxt);
  }
  if (o.showPct && env && env.barSum) {
    valueParts.push('<span class="ml-bar-pct">' + (v / env.barSum * 100).toFixed(1) + "% of total</span>");
  }
  var valueHtml = valueParts.length ? '<div class="ml-bar-val">' + valueParts.join('<span class="ml-bar-goal"> · </span>') + "</div>" : "";

  var trackHtml = "";
  if (o.style === "progress") {
    var frac = goal && goal !== 0 ? clampNum(v / goal, 0, 1) : 0;
    trackHtml = '<div class="ml-bar-track" style="background:' + esc(trackColor) + '">' +
      '<div class="ml-bar-fill" style="width:' + (frac * 100).toFixed(1) + "%;background:" + esc(fillColor) + '"></div></div>';
  } else if (o.style === "bullet") {
    var scaleMax = Math.max(Math.abs(v), goal ? Math.abs(goal) : 0, env && env.barMax ? env.barMax : 0) * 1.1 || 1;
    var vw = Math.abs(v) / scaleMax * 100;
    var gx = goal !== null && goal !== undefined ? Math.abs(goal) / scaleMax * 100 : null;
    trackHtml = '<div class="ml-bar-track ml-bullet" style="background:' + esc(trackColor) + '">' +
      '<div class="ml-bar-fill ml-bullet-fill" style="width:' + vw.toFixed(1) + "%;background:" + esc(fillColor) + '"></div>' +
      (gx !== null ? '<div class="ml-bullet-goal" style="left:' + gx.toFixed(1) + '%"></div>' : "") +
      "</div>";
  } else { // single — scaled against the layer max so bars compare across points
    var maxAbs = env && env.barMax ? env.barMax : Math.abs(v) || 1;
    var w = Math.abs(v) / maxAbs * 100;
    // Negative values default to the palette's "bad" red (matches the
    // column chart's auto-coloring), but an explicit conditional-formatting
    // color always wins over that default — otherwise cond formatting on a
    // negative value was silently overridden and had no visible effect.
    var color2 = v < 0 ? (condColor || pal.bad) : fillColor;
    trackHtml = '<div class="ml-bar-track" style="background:' + esc(trackColor) + '">' +
      '<div class="ml-bar-fill" style="width:' + w.toFixed(1) + "%;background:" + esc(color2) + '"></div></div>';
  }

  el.innerHTML = '<div class="ml-bar">' + labelHtml + trackHtml + valueHtml + "</div>";

  // Track thickness fills whatever the box leaves after label/value lines,
  // so resizing the layer box changes the bar thickness.
  var track = el.querySelector(".ml-bar-track");
  if (track) {
    var used = 6; // flex gaps
    var lblEl = el.querySelector(".ml-bar-label");
    var valEl = el.querySelector(".ml-bar-val");
    if (lblEl) used += lblEl.offsetHeight || 14;
    if (valEl) used += valEl.offsetHeight || 15;
    var trackH = Math.max(3, (el.clientHeight || 40) - used);
    track.style.height = trackH + "px";
    var radius = o.rounded === false ? "0" : Math.min(trackH / 2, 12) + "px";
    track.style.borderRadius = radius;
    var fill = el.querySelector(".ml-bar-fill");
    if (fill) fill.style.borderRadius = radius;
    if (o.style === "bullet" && fill) {
      var inset = Math.max(2, Math.round(trackH * 0.22));
      fill.style.top = inset + "px";
      fill.style.bottom = inset + "px";
    }
  }
}

/* — Sparkline — */
function renderSparkContent(el, layer, inst, cfg) {
  var o = layer.options;
  var metric = layerMetric(cfg, layer, inst);
  if (!metric) return contentMissing(el, "Pick a metric");
  if (!o.dateField) return contentMissing(el, "Pick a date field");

  var res = aggregateBuckets(inst.slice, [metric], { type: "date", field: o.dateField, bucket: o.bucket || "auto" });
  if (res.missingFields.length) return contentMissing(el, "Field not in data");
  var entries = res.buckets.filter(function (b) { return b.values[metric.id] !== null; });
  entries = lastPeriods(entries, o.periods);
  if (entries.length < 2) return contentMissing(el, "Not enough periods");

  // Expose the series so hover tooltips can show the period under the cursor
  el._mlSeries = {
    metric: metric,
    points: entries.map(function (b) { return { label: b.label, v: b.values[metric.id] }; }),
  };

  var pal = palette(cfg);
  var color = o.color || pal.accent;
  var lastHtml = o.showLastValue
    ? '<div class="ml-spark-last" style="color:' + esc(color) + '">' +
      esc(layerFormatValue(entries[entries.length - 1].values[metric.id], metric, layer, { abbrev: true })) + "</div>"
    : "";
  el.innerHTML = '<div class="ml-spark">' + '<div class="ml-spark-svg"></div>' + lastHtml + "</div>";

  var host = el.querySelector(".ml-spark-svg");
  var W = host.clientWidth || 100, H = host.clientHeight || 30;
  var vals = entries.map(function (b) { return b.values[metric.id]; });
  var mode = o.lineStyle || (o.showArea === false ? "line" : "both");

  var pad = chartPadding(o.showYAxis, o.showXAxis);
  var plotW = W - pad.PL - pad.PR, plotH = H - pad.PT - pad.PB;
  var rawMax = Math.max.apply(null, vals);
  var rawMin = o.yZeroStart ? Math.min(0, Math.min.apply(null, vals)) : Math.min.apply(null, vals);
  var zMax = o.yZeroStart ? Math.max(0, rawMax) : rawMax;
  var range = (zMax - rawMin) || Math.abs(zMax) || 1;
  // Padding above/below the data range only makes sense when gridlines are
  // visible, so the line doesn't sit flush against them. With axes off (the
  // default, matching every layer saved before this feature existed) the
  // line still scales exactly to its own data range, unpadded.
  var maxY = o.showYAxis ? zMax + range * 0.08 : zMax;
  var minY = o.showYAxis ? (rawMin === 0 ? 0 : rawMin - range * 0.08) : rawMin;
  var n = vals.length;
  function toX(i) { return pad.PL + (i / (n - 1)) * plotW; }
  function toY(v) { return pad.PT + plotH - ((v - minY) / (maxY - minY)) * plotH; }

  var svg = ['<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + " " + H + '" style="display:block;overflow:visible;">'];

  if (o.showYAxis) {
    svg.push(yAxisFragment(minY, maxY, { left: pad.PL, right: W - pad.PR, top: pad.PT, bottom: H - pad.PB }, metric, layer, cfg, o.axisColor, o.axisFontSize, o.showGridlines));
  }

  var pts = vals.map(function (v, i) { return toX(i).toFixed(1) + "," + toY(v).toFixed(1); });
  if (mode !== "line") {
    var baseY = toY(Math.max(0, minY)).toFixed(1);
    svg.push('<path d="M' + pts[0].split(",")[0] + "," + baseY + " L" + pts.join(" L") +
      " L" + pts[n - 1].split(",")[0] + "," + baseY + 'Z" fill="' + esc(color) + '" opacity="' + (mode === "area" ? "0.35" : "0.12") + '"/>');
  }
  if (mode !== "area") {
    svg.push('<polyline points="' + pts.join(" ") + '" fill="none" stroke="' + esc(color) + '" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>');
    var last = pts[n - 1].split(",");
    svg.push('<circle cx="' + last[0] + '" cy="' + last[1] + '" r="2.5" fill="' + esc(color) + '"/>');
  }
  if (o.showPoints) {
    vals.forEach(function (v, i) {
      svg.push('<circle cx="' + toX(i).toFixed(1) + '" cy="' + toY(v).toFixed(1) + '" r="2" fill="' + esc(color) + '"/>');
    });
  }

  if (o.showXAxis) {
    svg.push(xAxisFragment(entries.map(function (b) { return b.label; }), toX, H - 3, o.axisColor, o.axisFontSize, plotW));
  }

  svg.push("</svg>");
  host.innerHTML = svg.join("");
}

/* — Column chart — */
function renderColumnContent(el, layer, inst, cfg) {
  var o = layer.options;
  var metric = layerMetric(cfg, layer, inst);
  if (!metric) return contentMissing(el, "Pick a metric");

  var grouping;
  if (o.axis === "dim") {
    if (!o.dimField) return contentMissing(el, "Pick a dimension");
    grouping = { type: "dim", field: o.dimField };
  } else {
    if (!o.dateField) return contentMissing(el, "Pick a date field");
    grouping = { type: "date", field: o.dateField, bucket: o.bucket || "month" };
  }

  var res = aggregateBuckets(inst.slice, [metric], grouping);
  if (res.missingFields.length) return contentMissing(el, "Field not in data");
  var bks = res.buckets.filter(function (b) { return b.values[metric.id] !== null; });
  if (o.axis === "date") bks = lastPeriods(bks, o.periods);
  if (o.sort === "desc") bks.sort(function (a, b) { return b.values[metric.id] - a.values[metric.id]; });
  else if (o.sort === "asc") bks.sort(function (a, b) { return a.values[metric.id] - b.values[metric.id]; });
  if (!bks.length) return contentMissing(el, "No data");

  // Hover tooltips get the column under the cursor
  el._mlSeries = {
    metric: metric,
    points: bks.map(function (b) { return { label: b.label, v: b.values[metric.id] }; }),
  };

  var pal = palette(cfg);
  var color = o.color || pal.accent;
  var W = el.clientWidth || 160, H = el.clientHeight || 70;

  var vals = bks.map(function (b) { return b.values[metric.id]; });
  var rawMax = Math.max.apply(null, vals.concat([0]));
  var rawMin = Math.min.apply(null, vals.concat([0]));
  var range = rawMax - rawMin || 1;
  var maxY = rawMax + (o.showValues ? range * 0.18 : range * 0.06);
  var minY = rawMin < 0 ? rawMin - range * 0.06 : 0;

  var pad = chartPadding(o.showYAxis, o.showXAxis);
  var PT = pad.PT, PR = pad.PR, PB = pad.PB, PL = pad.PL;
  var plotW = W - PL - PR, plotH = H - PT - PB;
  var n = bks.length;
  var slot = plotW / n;
  var barW = Math.max(2, Math.min(slot * 0.68, 48));
  function toY(v) { return PT + plotH - ((v - minY) / (maxY - minY)) * plotH; }
  function toX(i) { return PL + slot * i + slot / 2; }
  var zeroY = toY(0);

  var svg = ['<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + " " + H + '" style="display:block">'];

  if (o.showYAxis) {
    svg.push(yAxisFragment(minY, maxY, { left: PL, right: W - PR, top: PT, bottom: H - PB }, metric, layer, cfg, o.axisColor, o.axisFontSize, o.showGridlines));
  }
  svg.push('<line x1="' + PL + '" y1="' + zeroY.toFixed(1) + '" x2="' + (W - PR) + '" y2="' + zeroY.toFixed(1) + '" stroke="#cbd5e1" stroke-width="1"/>');

  bks.forEach(function (b, i) {
    var v = b.values[metric.id];
    var x = toX(i) - barW / 2;
    var y = v >= 0 ? toY(v) : zeroY;
    var h2 = Math.abs(toY(v) - zeroY);
    var barColor = v < 0 ? pal.bad : color;
    svg.push('<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + Math.max(h2, 0.5).toFixed(1) +
      '" rx="1.5" fill="' + barColor + '"><title>' + esc(b.label) + ": " + esc(layerFormatValue(v, metric, layer)) + "</title></rect>");
    if (o.showValues) {
      svg.push('<text x="' + toX(i).toFixed(1) + '" y="' + (v >= 0 ? y - 3 : y + h2 + 10).toFixed(1) +
        '" text-anchor="middle" class="ml-axis-lbl ml-col-val">' + esc(layerFormatValue(v, metric, layer, { abbrev: true })) + "</text>");
    }
  });

  if (o.showXAxis) {
    svg.push(xAxisFragment(bks.map(function (b) { return b.label; }), toX, H - 3, o.axisColor, o.axisFontSize, plotW));
  }

  svg.push("</svg>");
  el.innerHTML = svg.join("");
}

/* — Donut — */
function renderDonutContent(el, layer, inst, cfg) {
  var o = layer.options;
  var metric = layerMetric(cfg, layer, inst);
  if (!metric) return contentMissing(el, "Pick a metric");
  if (!o.sliceField) return contentMissing(el, "Pick a slice dimension");

  var res = aggregateBuckets(inst.slice, [metric], { type: "dim", field: o.sliceField });
  if (res.missingFields.length) return contentMissing(el, "Field not in data");

  var rows = res.buckets
    .filter(function (b) { return b.values[metric.id] !== null && b.values[metric.id] > 0; })
    .sort(function (a, b) { return b.values[metric.id] - a.values[metric.id]; });
  if (!rows.length) return contentMissing(el, "No data");

  var maxSlices = o.maxSlices || 6;
  if (rows.length > maxSlices && o.groupOthers !== false) {
    var head = rows.slice(0, maxSlices - 1);
    var tailSum = 0;
    rows.slice(maxSlices - 1).forEach(function (r) { tailSum += r.values[metric.id]; });
    var others = { key: "__others__", label: "Others", values: {} };
    others.values[metric.id] = tailSum;
    rows = head.concat([others]);
  } else {
    rows = rows.slice(0, maxSlices);
  }

  var total = 0;
  rows.forEach(function (r) { total += r.values[metric.id]; });
  if (total <= 0) return contentMissing(el, "No data");

  var pal = palette(cfg);
  // Size from the layer box itself (flex-child measurements collapse to 0 in
  // small preview boxes, which made donuts vanish); hide the legend when the
  // box is too small to share.
  var boxW = el.clientWidth || 160, boxH = el.clientHeight || 120;
  var legendPos = o.legend || "none";
  if (legendPos === "right" && boxW < 110) legendPos = "none";
  if (legendPos === "bottom" && boxH < 96) legendPos = "none";

  el.innerHTML = '<div class="ml-donut ' + (legendPos === "bottom" ? "ml-donut-vert" : "") + '">' +
    '<div class="ml-donut-svg"></div>' +
    (legendPos === "none" ? "" : '<div class="ml-donut-legend"></div>') +
    "</div>";

  var svgHost = el.querySelector(".ml-donut-svg");
  var size;
  if (legendPos === "right") size = Math.min(boxH, Math.max(40, boxW * 0.5));
  else if (legendPos === "bottom") size = Math.min(boxW, Math.max(40, boxH - 44));
  else size = Math.min(boxW, boxH);
  size = Math.max(18, Math.floor(size));
  svgHost.style.flex = "none";
  svgHost.style.width = size + "px";
  svgHost.style.height = size + "px";
  var cx = size / 2, cy = size / 2;
  var rOuter = size / 2 - 2, rInner = rOuter * 0.68;

  function arcPath(a0, a1) {
    // Donut segment between angles a0→a1 (radians, 0 = 12 o'clock, clockwise)
    var large = a1 - a0 > Math.PI ? 1 : 0;
    function pt(r, a) {
      return (cx + r * Math.sin(a)).toFixed(2) + " " + (cy - r * Math.cos(a)).toFixed(2);
    }
    return "M " + pt(rOuter, a0) + " A " + rOuter + " " + rOuter + " 0 " + large + " 1 " + pt(rOuter, a1) +
      " L " + pt(rInner, a1) + " A " + rInner + " " + rInner + " 0 " + large + " 0 " + pt(rInner, a0) + " Z";
  }

  var svg = ['<svg width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + " " + size + '">'];
  var angle = 0;
  rows.forEach(function (r, i) {
    var frac = r.values[metric.id] / total;
    var a0 = angle, a1 = angle + frac * Math.PI * 2;
    // Cap at just under a full circle so a single 100% slice still draws
    if (a1 - a0 >= Math.PI * 2) a1 = a0 + Math.PI * 2 - 0.0001;
    var color = r.key === "__others__" ? "#cbd5e1" : pal.series[i % pal.series.length];
    svg.push('<path d="' + arcPath(a0, a1) + '" fill="' + color + '" stroke="#ffffff" stroke-width="1.5"><title>' +
      esc(r.label) + ": " + esc(layerFormatValue(r.values[metric.id], metric, layer)) +
      " (" + (frac * 100).toFixed(1) + "% of total)</title></path>");
    angle = a1;
  });
  if (o.showCenterTotal !== false) {
    var totalMetricVal = metric.type === "ratio" ? aggregateTotal(inst.slice, metric).value : total;
    svg.push('<text x="' + cx + '" y="' + cy + '" text-anchor="middle" dominant-baseline="central" class="ml-donut-center">' +
      esc(layerFormatValue(totalMetricVal, metric, layer, { abbrev: size < 130 })) + "</text>");
  }
  svg.push("</svg>");
  svgHost.innerHTML = svg.join("");

  var legendHost = el.querySelector(".ml-donut-legend");
  if (legendHost) {
    var lh = "";
    rows.forEach(function (r, i) {
      var color = r.key === "__others__" ? "#cbd5e1" : pal.series[i % pal.series.length];
      var pct = (r.values[metric.id] / total * 100).toFixed(1) + "%";
      lh += '<div class="ml-legend-row">' +
        '<span class="ml-legend-swatch" style="background:' + color + '"></span>' +
        '<span class="ml-legend-lbl">' + esc(r.label) + "</span>" +
        '<span class="ml-legend-val">' + esc(layerFormatValue(r.values[metric.id], metric, layer, { abbrev: true })) +
        ' <span class="ml-legend-pct">' + pct + "</span></span>" +
        "</div>";
    });
    legendHost.innerHTML = lh;
  }
}

var CONTENT_RENDERERS = {
  text:  renderTextContent,
  ban:   renderBanContent,
  shape: renderShapeContent,
  bar:   renderBarContent,
  spark: renderSparkContent,
  column: renderColumnContent,
  donut: renderDonutContent,
};

/* — click → Tableau parameter (viz mode only) — */

/** The value a click should push, per the layer's action config. */
function computeActionValue(layer, inst, cfg) {
  var a = layer.action;
  if (a.source === "metric") {
    var mt = layerMetric(cfg, layer, inst);
    if (!mt) return null;
    return aggregateTotal(inst.slice, mt).value;
  }
  if (a.source === "custom") {
    return resolveTemplate(a.custom || "", layer, inst, cfg);
  }
  return inst.label || ""; // "point"
}

function setTableauParameter(name, value) {
  var ws = tableau.extensions.worksheetContent.worksheet;
  return ws.getParametersAsync().then(function (params) {
    var target = null;
    (params || []).forEach(function (p) { if (p.name === name) target = p; });
    if (!target) {
      console.warn("[Map Layers] Parameter not found:", name);
      return null;
    }
    return target.changeValueAsync(value);
  });
}

function attachClickAction(box, layer, inst, cfg) {
  box.classList.add("ml-action");
  box.title = box.title || "Set parameter: " + layer.action.parameter;
  box.addEventListener("click", function () {
    var value = computeActionValue(layer, inst, cfg);
    if (value === null || value === undefined) return;
    box.classList.add("ml-action-flash");
    setTimeout(function () { box.classList.remove("ml-action-flash"); }, 350);
    setTableauParameter(layer.action.parameter, value).catch(function (err) {
      console.warn("[Map Layers] Could not set parameter:", err);
    });
  });
}

/* — hover tooltips (viz mode only) — */

function attachTooltip(box, layer, inst, cfg, canvasEl) {
  var tpl = layer.tooltip.template;
  if (!tpl) {
    // Sensible default: point label + the layer's metric value.
    // Spark layers skip the metric total — the hovered period line (below)
    // carries the value in its own context instead of a misleading sum.
    var mt = layerMetric(cfg, layer, inst);
    var parts = [];
    if (inst.label) parts.push("{Point}");
    if (mt && layer.type !== "spark") parts.push(mt.label + ": {" + mt.label + "}");
    tpl = parts.length ? parts.join("\n") : (layer.type === "spark" ? "" : layer.name);
  }
  var baseText = tpl ? resolveTemplate(tpl, layer, inst, cfg) : "";

  function tipEl() {
    var tip = canvasEl.querySelector(".ml-tip");
    if (!tip) {
      tip = document.createElement("div");
      tip.className = "ml-tip";
      canvasEl.appendChild(tip);
    }
    return tip;
  }
  /** Period under the cursor for series content (spark layers + BAN sparklines). */
  function seriesLine(ev) {
    var s = box._mlSeries;
    if (!s || !s.points.length) return "";
    // BAN sparklines occupy part of the box — only show the period line
    // while the cursor is actually over them
    var refEl = s.host || box;
    var r = refEl.getBoundingClientRect();
    if (s.host && r.width) {
      if (ev.clientX < r.left || ev.clientX > r.right ||
          ev.clientY < r.top - 4 || ev.clientY > r.bottom + 4) return "";
    }
    var fx = r.width ? (ev.clientX - r.left) / r.width : 0;
    var idx = Math.round(clampNum(fx, 0, 1) * (s.points.length - 1));
    var pt = s.points[idx];
    return pt.label + ": " + layerFormatValue(pt.v, s.metric, layer);
  }
  function updateText(ev) {
    var tip = tipEl();
    var line = seriesLine(ev);
    tip.textContent = baseText + (line ? (baseText ? "\n" : "") + line : "");
  }
  function position(ev) {
    var tip = tipEl();
    var r = canvasEl.getBoundingClientRect();
    var x = ev.clientX - r.left + 12, y = ev.clientY - r.top + 14;
    if (x > r.width - 170) x = ev.clientX - r.left - 170;
    if (y > r.height - 60) y = ev.clientY - r.top - 50;
    tip.style.left = Math.max(2, x) + "px";
    tip.style.top = Math.max(2, y) + "px";
  }
  box.addEventListener("mouseenter", function (ev) {
    var tip = tipEl();
    updateText(ev);
    tip.style.display = "block";
    position(ev);
  });
  box.addEventListener("mousemove", function (ev) {
    updateText(ev);
    position(ev);
  });
  box.addEventListener("mouseleave", function () {
    var tip = canvasEl.querySelector(".ml-tip");
    if (tip) tip.style.display = "none";
  });
}

/**
 * Render the full canvas into `host` — used by both the viz and the
 * dialog preview. Returns per-layer instance info so the dialog can
 * place drag handles.
 * opts: { preview: bool }
 */
function renderCanvas(host, cfg, cache, opts) {
  opts = opts || {};
  var pal = palette(cfg);

  // Zoom: remap the view to the layers' bounding box. Coordinates stay in
  // config space; only the percent mapping (viewExtent) changes.
  _renderExtent = null;
  if (opts.zoom && cfg.canvas.zoom && cfg.canvas.zoom.enabled) {
    _renderExtent = computeZoomExtent(cfg, cache);
  }
  var e = viewExtent(cfg);

  host.innerHTML = "";
  host.style.background = cfg.canvas.background || "#ffffff";
  host.style.fontFamily = fontStack(cfg);
  host.style.fontSize = (cfg.global.fontSize || 13) + "px";

  // "lock" aspect → letterbox a canvas div inside the host
  var canvasEl = document.createElement("div");
  canvasEl.className = "ml-canvas";
  var hostW = host.clientWidth || 600, hostH = host.clientHeight || 400;
  if (cfg.canvas.aspect === "lock") {
    var extAspect = e.xr / e.yr;
    var w = hostW, h = w / extAspect;
    if (h > hostH) { h = hostH; w = h * extAspect; }
    canvasEl.style.width = w + "px";
    canvasEl.style.height = h + "px";
    canvasEl.style.left = (hostW - w) / 2 + "px";
    canvasEl.style.top = (hostH - h) / 2 + "px";
  } else {
    canvasEl.style.inset = "0";
  }
  host.appendChild(canvasEl);
  var W = canvasEl.clientWidth || hostW, H = canvasEl.clientHeight || hostH;

  // Preview grid overlay (config dialog only) — lines sit at multiples of the
  // step in config space so they stay meaningful in a zoomed view
  if (opts.preview && cfg.canvas.grid.show) {
    var step = Math.max(1, Number(cfg.canvas.grid.step) || 5);
    var gridSvg = ['<svg class="ml-grid" width="' + W + '" height="' + H + '">'];
    for (var gx = Math.ceil(e.xMin / step) * step; gx <= e.xMax + 0.0001; gx += step) {
      var px = (pctX(cfg, gx) / 100 * W).toFixed(1);
      gridSvg.push('<line x1="' + px + '" y1="0" x2="' + px + '" y2="' + H + '"/>');
    }
    for (var gy = Math.ceil(e.yMin / step) * step; gy <= e.yMax + 0.0001; gy += step) {
      var py = (pctY(cfg, gy) / 100 * H).toFixed(1);
      gridSvg.push('<line x1="0" y1="' + py + '" x2="' + W + '" y2="' + py + '"/>');
    }
    gridSvg.push("</svg>");
    canvasEl.insertAdjacentHTML("beforeend", gridSvg.join(""));
  }

  // Underlay SVG for canvas-spanning lines / arrows (pixel space)
  var underFrags = [];
  var layerInfos = [];

  cfg.layers.forEach(function (layer, li) {
    if (!layer.visible) { layerInfos.push({ layer: layer, instances: [], error: null, hidden: true }); return; }
    var resolved = resolveInstances(layer, cfg, cache);
    var info = { layer: layer, instances: resolved.instances, error: resolved.error, hidden: false, boxes: [] };
    layerInfos.push(info);

    if (resolved.error) {
      // Surface binding problems as a small tag at the layer anchor (or canvas corner)
      var msgEl = document.createElement("div");
      msgEl.className = "ml-layer-error";
      msgEl.style.zIndex = 100 + li;
      msgEl.textContent = layer.name + ": " + resolved.error;
      msgEl.style.top = 4 + 20 * layerInfos.filter(function (x) { return x.error; }).length + "px";
      canvasEl.appendChild(msgEl);
      return;
    }

    var isUnderlayShape = layer.type === "shape" && (layer.options.shape === "line" || layer.options.shape === "arrow");

    // Layer-level context for renderers (shared bar scale + total across points)
    var env = { barMax: 0, barSum: 0 };
    if (layer.type === "bar") {
      resolved.instances.forEach(function (inst) {
        var mtx = layerMetric(cfg, layer, inst);
        if (!mtx) return;
        var tv = aggregateTotal(inst.slice, mtx).value;
        if (tv === null) return;
        if (Math.abs(tv) > env.barMax) env.barMax = Math.abs(tv);
        env.barSum += tv;
      });
    }

    resolved.instances.forEach(function (inst) {
      if (isUnderlayShape) {
        underFrags.push({ z: li, frag: underlaySvgFragment(layer, inst, cfg, W, H) });
        return;
      }
      var box = document.createElement("div");
      box.className = "ml-box ml-box-" + layer.type;
      var wPctV = pctW(cfg, layer.size.w), hPctV = pctH(cfg, layer.size.h);
      box.style.left = (pctX(cfg, inst.x) - wPctV / 2) + "%";
      box.style.top = (pctY(cfg, inst.y) - hPctV / 2) + "%";
      box.style.width = wPctV + "%";
      box.style.height = hPctV + "%";
      box.style.zIndex = 10 + li;
      canvasEl.appendChild(box);
      info.boxes.push({ inst: inst, el: box });
      var renderer = CONTENT_RENDERERS[layer.type];
      if (renderer) renderer(box, layer, inst, cfg, env);
      if (!opts.preview && layer.tooltip && layer.tooltip.enabled) {
        attachTooltip(box, layer, inst, cfg, canvasEl);
      }
      if (!opts.preview && layer.action && layer.action.enabled && layer.action.parameter) {
        attachClickAction(box, layer, inst, cfg);
      }
    });
  });

  if (underFrags.length) {
    var under = '<svg class="ml-underlay" width="' + W + '" height="' + H + '">' +
      underFrags.map(function (f) { return f.frag; }).join("") + "</svg>";
    canvasEl.insertAdjacentHTML("afterbegin", under);
  }

  var zoomed = !!_renderExtent;
  _renderExtent = null;
  return { canvasEl: canvasEl, layerInfos: layerInfos, W: W, H: H, zoomed: zoomed };
}

/* ─── 9. Viz boot ────────────────────────────────────────── */

var _cfg = null;
var _cache = null;
var _encodings = null;
var _updating = false;
var _suppressSettingsEvent = false;

function showError(err) {
  console.error("[Mark Layers]", err);
  root.innerHTML = '<div class="ml-error"><b>Mark Layers error</b><br>' + esc(err && err.message ? err.message : err) + "</div>";
}

function wireGear() {
  var gear = document.getElementById("ml-gear");
  if (gear) gear.addEventListener("click", openConfigDialog);
  wireInfoButton("ml-info");
}

function gearHtml() {
  return '<div class="ml-chrome">' +
    '<button id="ml-info" class="ml-chrome-btn" title="How to use" aria-label="How to use">i</button>' +
    '<button id="ml-gear" class="ml-chrome-btn" title="Configure" aria-label="Configure">&#9881;</button>' +
  "</div>";
}

/* — info overlay (shared by viz + dialog) — */

function infoOverlayHtml() {
  return '<div class="ml-info-overlay" id="ml-info-overlay">' +
    '<div class="ml-info-card">' +
      '<div class="ml-info-head"><span>How to use ' + esc(EXT_NAME) + '</span>' +
        '<button id="ml-info-close" aria-label="Close">✕</button></div>' +
      '<div class="ml-info-body">' +
        "<p><b>" + esc(EXT_NAME) + "</b> is a freeform canvas: plot points with regular x,y coordinates " +
        "(0–100, y goes up) and attach content at each point — no MAKEPOINT, no background maps.</p>" +
        "<p><b>1 · Shelves</b> — drag fields onto the marks card: <b>Points</b> (dimensions whose unique " +
        "values become points), <b>Measures</b> (values, goals, coordinates), <b>Context</b> (dates for " +
        "sparklines/deltas, dimensions for donut slices).</p>" +
        "<p><b>2 · Layers</b> — click <b>+ Add layer</b>, click the spot on the preview where it should go, " +
        "then pick the content: Text, BAN, Shape/Line, Bar, Sparkline, Column chart, Donut. Layers stack " +
        "bottom→top; reorder with ▲▼, hide with the eye, remove with ✕.</p>" +
        "<p><b>3 · Placement</b> — <b>Manual</b>: one anchor you drag. <b>Auto layout</b>: one point per " +
        "value in a grid/row/column. <b>Per value</b>: every value gets its own point — click it in the " +
        "Placement list (or grab its labelled handle) and drag it anywhere; unplaced points wait in auto " +
        "slots. <b>From fields</b>: your data places the points — pick an X metric and a Y metric and each " +
        "point lands at its values (turn on <i>Scale to fit canvas</i> and any two measures work; turn it " +
        "off for raw MAKEPOINT-style coordinates).</p>" +
        "<p><b>4 · Preview</b> — drag an anchor to move, drag the corner square to resize, toggle Snap/Grid " +
        "below the canvas. <b>Apply</b> updates the viz behind the dialog; <b>Save &amp; Close</b> keeps it.</p>" +
        "<p><b>Zoom</b> — turn on \"Zoom to layers\" in Global Settings → Canvas to frame the viz around " +
        "your content instead of the full grid; each layer has an \"Include in zoom extent\" switch.</p>" +
        "<p><b>Click actions</b> — a layer's \"Click action\" section can push the clicked point's value " +
        "(or a metric / custom value) into a Tableau parameter, driving other sheets from the canvas.</p>" +
        "<p><b>Preview scale</b> — the preview emulates your Design size (Global Settings → Canvas) so " +
        "text and charts appear at true relative scale; use the − / + control to zoom in for fine placement.</p>" +
        "<p><b>5 · Metrics &amp; formats</b> — every measure gets a metric automatically; add ratios " +
        "(SUM ÷ SUM) in Global Settings. Number formats copy each field's own Tableau formatting.</p>" +
      "</div>" +
    "</div>" +
  "</div>";
}

function wireInfoButton(btnId) {
  var btn = document.getElementById(btnId);
  if (!btn) return;
  btn.addEventListener("click", function () {
    var ov = document.getElementById("ml-info-overlay");
    if (!ov) {
      document.body.insertAdjacentHTML("beforeend", infoOverlayHtml());
      ov = document.getElementById("ml-info-overlay");
      document.getElementById("ml-info-close").addEventListener("click", function () {
        ov.style.display = "none";
      });
      ov.addEventListener("click", function (ev) {
        if (ev.target === ov) ov.style.display = "none";
      });
    }
    ov.style.display = "flex";
  });
}

function renderGlobalMessage(title, bodyHtml) {
  root.innerHTML =
    '<div class="ml-empty">' +
      '<div class="ml-empty-title">' + esc(title) + "</div>" +
      '<div class="ml-empty-body">' + bodyHtml + "</div>" +
      '<div class="ml-empty-attr">' + esc(EXT_NAME) + " · Michael McCusker · v" + VERSION + "</div>" +
    "</div>" + gearHtml();
  wireGear();
}

function renderVizCanvas() {
  root.innerHTML = '<div class="ml-stage" id="ml-stage"></div>' + gearHtml();
  var stage = document.getElementById("ml-stage");
  renderCanvas(stage, _cfg, _cache, { zoom: true });
  wireGear();
}

async function updateViz() {
  if (_updating) return;
  _updating = true;
  try {
    var ws = tableau.extensions.worksheetContent.worksheet;
    _encodings = await getEncodingFields(ws);
    _cache = await readDataTable(ws);
    _cfg = loadConfig() || defaultConfig();

    var changed = ensureMetrics(_cfg, _encodings, _cache);
    if (changed) {
      _suppressSettingsEvent = true;
      try { await saveConfig(_cfg); } catch (e) { _suppressSettingsEvent = false; }
    }

    var nFields = (_encodings.points || []).length + (_encodings.measures || []).length + (_encodings.context || []).length;
    if (!nFields) {
      renderGlobalMessage("Add fields to get started", [
        "Mark Layers is a freeform canvas — plot points with x,y coordinates and attach text, BANs, shapes, bars, and mini charts.",
        "<ol>",
        "<li>Drag a dimension to the <b>Points</b> shelf (each unique value can become a point).</li>",
        "<li>Drag measures to the <b>Measures</b> shelf (values for your content).</li>",
        "<li>Optionally add dates or extra dimensions to <b>Context</b> (sparklines, donut slices).</li>",
        "<li>Open <b>Settings</b> (⚙) and add your first layer.</li>",
        "</ol>",
      ].join(""));
      return;
    }
    if (!_cfg.layers.length) {
      renderGlobalMessage("Ready — add your first layer",
        "Fields detected. Open <b>Settings</b> (⚙ or Configure in the worksheet menu) to add layers: text, BANs, shapes, bars, sparklines, donuts.");
      return;
    }
    renderVizCanvas();
  } finally {
    _updating = false;
  }
}

function openConfigDialog() {
  var url = window.location.origin + window.location.pathname + "?dialog=1";
  tableau.extensions.ui
    .displayDialogAsync(url, "", { width: 960, height: 760, dialogStyle: tableau.DialogStyle.Modal })
    .then(function (result) {
      if (result === "saved") updateViz().catch(showError);
    })
    .catch(function (err) {
      // Dialog closed with X → benign
      if (!err || err.errorCode !== tableau.ErrorCodes.DialogClosedByUser) console.warn(err);
    });
}

function initViz() {
  var ws = tableau.extensions.worksheetContent.worksheet;
  ws.addEventListener(tableau.TableauEventType.SummaryDataChanged, function () {
    updateViz().catch(showError);
  });
  tableau.extensions.settings.addEventListener(tableau.TableauEventType.SettingsChanged, function () {
    if (_suppressSettingsEvent) { _suppressSettingsEvent = false; return; }
    updateViz().catch(showError);
  });
  window.addEventListener("resize", debounce(function () {
    if (_cfg && _cache && _cfg.layers.length) renderVizCanvas();
  }, 150));
  return updateViz();
}

/* ─── 10. Config dialog (?dialog=1) ──────────────────────── */

function $(sel, el) { return (el || document).querySelector(sel); }
function $all(sel, el) { return [].slice.call((el || document).querySelectorAll(sel)); }

var D = {
  cfg: null,          // working copy — saved only on "Save & Close"
  cache: null,
  encodings: null,
  fields: null,       // classifyFields() output
  tab: "layers",      // "layers" | "global"
  selLayerId: null,
  selPointKey: null,  // selected instance key (perValue editing)
  open: {},           // sectionKey → expanded?
  lastTemplateInput: null, // focused template input for chip insertion
  placing: false,     // add-layer flow: waiting for a preview click
  pendingPoint: null, // add-layer flow: chosen anchor awaiting a content type
  previewZoom: 1,     // preview magnification (0.5–3×)
  params: [],         // Tableau parameters available for click actions
};

function dLayer() {
  if (!D.selLayerId) return null;
  for (var i = 0; i < D.cfg.layers.length; i++) {
    if (D.cfg.layers[i].id === D.selLayerId) return D.cfg.layers[i];
  }
  return null;
}

async function buildDialog() {
  var ws = tableau.extensions.worksheetContent.worksheet;
  D.encodings = await getEncodingFields(ws);
  D.cache = await readDataTable(ws);
  D.params = [];
  try {
    var plist = await ws.getParametersAsync();
    D.params = (plist || []).map(function (p) { return { name: p.name, dataType: p.dataType }; });
  } catch (e) {
    console.warn("[Map Layers] Parameters unavailable:", e);
  }
  D.cfg = loadConfig() || defaultConfig();
  ensureMetrics(D.cfg, D.encodings, D.cache); // sync registry in the working copy (saved on Save)
  D.fields = classifyFields(D.encodings, D.cache);
  if (D.cfg.layers.length) D.selLayerId = D.cfg.layers[D.cfg.layers.length - 1].id;
  renderDialog();
}

/* — dialog shell — */

function renderDialog() {
  // Preserve scroll positions across full re-renders (selections in lower
  // sections used to bounce the scrollbar back to the top)
  var prevSections = $("#cfg-sections");
  var prevLeft = $("#cfg-left-body");
  var sectionsScroll = prevSections ? prevSections.scrollTop : 0;
  var leftScroll = prevLeft ? prevLeft.scrollTop : 0;

  var html =
    '<div class="cfg-wrap">' +
      '<div class="cfg-header">' +
        '<span class="cfg-title">' + esc(EXT_NAME) + "</span>" +
        '<span class="cfg-ver">v' + VERSION + "</span>" +
        '<button class="cfg-info-btn" id="cfg-info" title="How to use">i</button>' +
      "</div>" +
      '<div class="cfg-body">' +
        '<div class="cfg-left">' +
          '<div class="cfg-tabs">' +
            '<button class="cfg-tab' + (D.tab === "layers" ? " active" : "") + '" data-tab="layers">Layers</button>' +
            '<button class="cfg-tab' + (D.tab === "global" ? " active" : "") + '" data-tab="global">Global Settings</button>' +
          "</div>" +
          '<div class="cfg-left-body" id="cfg-left-body"></div>' +
        "</div>" +
        '<div class="cfg-right">' +
          '<div class="cfg-preview-zone">' +
            '<div class="cfg-preview" id="cfg-preview" style="height:' + (D.previewH || 250) + 'px"></div>' +
            '<div class="cfg-posbar" id="cfg-posbar"></div>' +
          "</div>" +
          '<div class="cfg-sections" id="cfg-sections"></div>' +
        "</div>" +
      "</div>" +
      '<div class="cfg-footer">' +
        '<span class="cfg-hint" id="cfg-hint"></span>' +
        '<button class="cfg-btn" id="cfg-apply" title="Update the viz behind this dialog without closing">Apply</button>' +
        '<button class="cfg-btn" id="cfg-cancel">Cancel</button>' +
        '<button class="cfg-btn cfg-btn-primary" id="cfg-save">Save &amp; Close</button>' +
      "</div>" +
    "</div>";
  root.innerHTML = html;

  $all(".cfg-tab").forEach(function (btn) {
    btn.addEventListener("click", function () {
      D.tab = btn.getAttribute("data-tab");
      renderDialog();
    });
  });
  $("#cfg-cancel").addEventListener("click", function () {
    tableau.extensions.ui.closeDialog("cancel");
  });
  $("#cfg-apply").addEventListener("click", function () {
    saveConfig(D.cfg)
      .then(function () {
        var hint = $("#cfg-hint");
        if (hint) {
          hint.textContent = "Applied — the viz behind this dialog is updated.";
          setTimeout(function () { if (hint.textContent.indexOf("Applied") === 0) hint.textContent = ""; }, 3000);
        }
      })
      .catch(function (err) { alert("Could not apply settings: " + err); });
  });
  $("#cfg-save").addEventListener("click", function () {
    saveConfig(D.cfg)
      .then(function () { tableau.extensions.ui.closeDialog("saved"); })
      .catch(function (err) { alert("Could not save settings: " + err); });
  });
  wireInfoButton("cfg-info");

  // Esc cancels the add-layer placing flow (wired once per session)
  if (!D._escWired) {
    D._escWired = true;
    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape" && (D.placing || D.pendingPoint)) {
        D.placing = false;
        D.pendingPoint = null;
        renderDialog();
      }
    });
  }

  renderLeftPanel();
  renderPreview();
  renderPosbar();
  renderSections();

  var newSections = $("#cfg-sections");
  if (newSections) newSections.scrollTop = sectionsScroll;
  var newLeft = $("#cfg-left-body");
  if (newLeft) newLeft.scrollTop = leftScroll;
}

/* — left panel: layer list / global nav — */

function renderLeftPanel() {
  var host = $("#cfg-left-body");
  if (D.tab === "global") {
    host.innerHTML =
      '<div class="cfg-left-note">Canvas, palette, metrics and number formats.</div>' +
      ['canvas', 'appearance', 'metrics', 'formats'].map(function (k) {
        var labels = { canvas: "Canvas", appearance: "Appearance", metrics: "Metrics registry", formats: "Number formats" };
        return '<div class="cfg-col-item cfg-nav-item" data-nav="' + k + '">' +
          '<span class="cfg-item-name">' + labels[k] + "</span></div>";
      }).join("");
    $all(".cfg-nav-item", host).forEach(function (item) {
      item.addEventListener("click", function () {
        var key = item.getAttribute("data-nav");
        D.open[key] = true;
        renderSections();
        var sec = $('#cfg-sec-' + key);
        if (sec) sec.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
    return;
  }

  var html = "";
  // Layers are stored bottom → top; show top-most first in the list
  for (var i = D.cfg.layers.length - 1; i >= 0; i--) {
    var ly = D.cfg.layers[i];
    var t = null;
    for (var j = 0; j < LAYER_TYPES.length; j++) if (LAYER_TYPES[j].id === ly.type) t = LAYER_TYPES[j];
    html += '<div class="cfg-col-item' + (ly.id === D.selLayerId ? " selected" : "") + '" data-layer="' + ly.id + '">' +
      '<button class="cfg-item-eye' + (ly.visible ? "" : " off") + '" data-eye="' + ly.id + '" title="Show / hide">' + eyeIconSvg(ly.visible) + "</button>" +
      '<span class="cfg-item-badge">' + (t ? t.badge : "?") + "</span>" +
      '<span class="cfg-item-name">' + esc(ly.name) + "</span>" +
      '<span class="cfg-item-move">' +
        '<button data-move="up" data-layer-move="' + ly.id + '" title="Bring forward">▲</button>' +
        '<button data-move="down" data-layer-move="' + ly.id + '" title="Send backward">▼</button>' +
        '<button class="cfg-item-del" data-del-layer="' + ly.id + '" title="Delete layer">✕</button>' +
      "</span>" +
    "</div>";
  }
  // Add-layer flow: pick the point on the preview first, then the content type
  if (D.placing) {
    html += '<button class="cfg-add-btn cfg-add-cancel" id="cfg-add-layer">✕ Cancel — click the preview</button>' +
      '<div class="cfg-note">Click the spot on the preview where the new layer should go, ' +
      'or <a href="#" id="cfg-place-center">place it at the center</a>.</div>';
  } else if (D.pendingPoint) {
    html += '<div class="cfg-note"><b>2 · What goes at ' + (Math.round(D.pendingPoint.x * 10) / 10) + " · " +
      (Math.round(D.pendingPoint.y * 10) / 10) + "?</b></div>";
  } else {
    html += '<button class="cfg-add-btn" id="cfg-add-layer">+ Add layer</button>';
  }
  html += '<div class="cfg-type-grid" id="cfg-type-grid" style="display:' + (D.pendingPoint ? "grid" : "none") + '">' +
    LAYER_TYPES.map(function (t) {
      return '<button class="cfg-type-card" data-add-type="' + t.id + '">' +
        '<span class="cfg-item-badge">' + t.badge + "</span>" +
        '<span class="cfg-type-label">' + t.label + "</span>" +
        '<span class="cfg-type-hint">' + t.hint + "</span></button>";
    }).join("") + "</div>";
  if (D.pendingPoint) {
    html += '<button class="cfg-btn cfg-btn-ghost cfg-btn-sm" id="cfg-place-cancel">Cancel</button>';
  }
  host.innerHTML = html;

  $all(".cfg-col-item[data-layer]", host).forEach(function (item) {
    item.addEventListener("click", function (ev) {
      if (ev.target.closest("[data-eye],[data-layer-move],[data-del-layer]")) return;
      D.selLayerId = item.getAttribute("data-layer");
      D.selPointKey = null;
      renderDialog();
    });
  });
  $all("[data-del-layer]", host).forEach(function (btn) {
    btn.addEventListener("click", function () {
      var id = btn.getAttribute("data-del-layer");
      D.cfg.layers = D.cfg.layers.filter(function (l) { return l.id !== id; });
      if (D.selLayerId === id) {
        D.selLayerId = D.cfg.layers.length ? D.cfg.layers[D.cfg.layers.length - 1].id : null;
        D.selPointKey = null;
      }
      renderDialog();
    });
  });
  $all("[data-eye]", host).forEach(function (btn) {
    btn.addEventListener("click", function () {
      var ly = layerById(btn.getAttribute("data-eye"));
      if (ly) { ly.visible = !ly.visible; renderDialog(); }
    });
  });
  $all("[data-layer-move]", host).forEach(function (btn) {
    btn.addEventListener("click", function () {
      var id = btn.getAttribute("data-layer-move");
      var dir = btn.getAttribute("data-move"); // up = toward top (end of array)
      var idx = -1;
      D.cfg.layers.forEach(function (l, k) { if (l.id === id) idx = k; });
      if (idx < 0) return;
      var swap = dir === "up" ? idx + 1 : idx - 1;
      if (swap < 0 || swap >= D.cfg.layers.length) return;
      var tmp = D.cfg.layers[idx];
      D.cfg.layers[idx] = D.cfg.layers[swap];
      D.cfg.layers[swap] = tmp;
      renderDialog();
    });
  });
  var addBtn = $("#cfg-add-layer");
  if (addBtn) addBtn.addEventListener("click", function () {
    if (D.placing) {
      D.placing = false;
    } else {
      D.placing = true;
      D.pendingPoint = null;
    }
    renderDialog();
  });
  var placeCenter = $("#cfg-place-center");
  if (placeCenter) placeCenter.addEventListener("click", function (ev) {
    ev.preventDefault();
    var e = canvasExtent(D.cfg);
    D.pendingPoint = { x: e.xMin + e.xr / 2, y: e.yMin + e.yr / 2 };
    D.placing = false;
    renderDialog();
  });
  var placeCancel = $("#cfg-place-cancel");
  if (placeCancel) placeCancel.addEventListener("click", function () {
    D.pendingPoint = null;
    D.placing = false;
    renderDialog();
  });
  $all("[data-add-type]", host).forEach(function (btn) {
    btn.addEventListener("click", function () {
      var type = btn.getAttribute("data-add-type");
      var n = D.cfg.layers.filter(function (l) { return l.type === type; }).length + 1;
      var ly = defaultLayer(type, n);
      if (D.pendingPoint) {
        ly.placement.x = D.pendingPoint.x;
        ly.placement.y = D.pendingPoint.y;
        D.pendingPoint = null;
      }
      // Sensible starting bindings from what's on the shelves
      if (D.fields.pointFields.length) ly.placement.pointsField = D.fields.pointFields[0].name;
      var firstMetric = D.cfg.metrics.length ? D.cfg.metrics[0].id : null;
      // Points come from [Measure Names] → default to "the point's measure"
      // so each point shows its own measure out of the box
      if (layerPointsByMeasureNames(ly) && D.cfg.metrics.some(function (m) { return m.mnFilter; })) {
        firstMetric = POINT_MEASURE_ID;
      }
      if (ly.options.metricId !== undefined) ly.options.metricId = firstMetric;
      if (type === "spark" || type === "column" || type === "ban") {
        var firstDate = D.fields.dates.length ? D.fields.dates[0].name : null;
        if (type === "spark" || type === "column") ly.options.dateField = firstDate;
      }
      if (type === "donut" && D.fields.ctxFields.length) {
        var ctxDim = null;
        D.fields.ctxFields.forEach(function (f) { if (!ctxDim && f.dataType !== "date" && f.dataType !== "datetime" && f.dataType !== "float" && f.dataType !== "int") ctxDim = f.name; });
        ly.options.sliceField = ctxDim;
      }
      D.cfg.layers.push(ly);
      D.selLayerId = ly.id;
      D.selPointKey = null;
      renderDialog();
      // The list shows newest-first (top = front of z-order), so a layer
      // added while scrolled down would otherwise land off-screen above the
      // fixed "+ Add layer" button the user just clicked.
      var newItem = $('.cfg-col-item[data-layer="' + ly.id + '"]');
      if (newItem && newItem.scrollIntoView) newItem.scrollIntoView({ block: "nearest" });
    });
  });
}

function layerById(id) {
  for (var i = 0; i < D.cfg.layers.length; i++) if (D.cfg.layers[i].id === id) return D.cfg.layers[i];
  return null;
}

/** Feather-style eye / eye-off icons (icon-style, not the emoji glyph). */
function eyeIconSvg(on) {
  var base = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">';
  if (on) {
    return base + '<path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  }
  return base + '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/>' +
    '<path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/>' +
    '<line x1="1" y1="1" x2="23" y2="23"/></svg>';
}

/* — preview canvas with drag — */

var _previewView = null;

function renderPreview() {
  var host = $("#cfg-preview");
  if (!host) return;

  /*
   * True-to-scale preview: the canvas renders at the configured design size
   * (the worksheet-zone size it emulates) and is shrunk with a CSS transform,
   * so fonts, bars and donuts look exactly as they will in the viz. Handles
   * live on an unscaled overlay so they stay grabbable at any zoom.
   */
  var refW = clampNum(D.cfg.canvas.designW || 960, 200, 4000);
  var refH = clampNum(D.cfg.canvas.designH || 600, 150, 3000);
  var availW = host.clientWidth - 2, availH = host.clientHeight - 2;
  var fit = Math.min(availW / refW, availH / refH);
  if (!isFinite(fit) || fit <= 0) fit = 0.4;
  var scale = fit * (D.previewZoom || 1);

  host.innerHTML = "";
  var wrap = document.createElement("div");
  wrap.className = "ml-scalewrap";
  wrap.style.width = refW * scale + "px";
  wrap.style.height = refH * scale + "px";
  var scaled = document.createElement("div");
  scaled.className = "ml-scaled";
  scaled.style.width = refW + "px";
  scaled.style.height = refH + "px";
  scaled.style.transform = "scale(" + scale + ")";
  var overlay = document.createElement("div");
  overlay.className = "ml-overlay";
  wrap.appendChild(scaled);
  wrap.appendChild(overlay);
  host.appendChild(wrap);

  _previewView = renderCanvas(scaled, D.cfg, D.cache, { preview: true, zoom: !!D.zoomPreview });
  _previewView.overlay = overlay;

  var sel = dLayer();
  var canvasEl = _previewView.canvasEl;

  // Align the overlay with the canvas (letterboxed when aspect is locked)
  var ow = canvasEl.offsetWidth || refW, oh = canvasEl.offsetHeight || refH;
  overlay.style.left = (canvasEl.offsetLeft || 0) * scale + "px";
  overlay.style.top = (canvasEl.offsetTop || 0) * scale + "px";
  overlay.style.width = ow * scale + "px";
  overlay.style.height = oh * scale + "px";

  // Placing a new layer: a full-canvas catcher takes the next click as the anchor
  if (D.placing) {
    var catcher = document.createElement("div");
    catcher.className = "ml-place-catcher";
    catcher.innerHTML = '<span class="ml-place-hint">Click where the new layer should go</span>';
    overlay.appendChild(catcher);
    catcher.addEventListener("pointerdown", function (ev) {
      var pt = eventToCanvas(ev, _previewView.canvasEl);
      D.pendingPoint = { x: snapCoord(pt.x), y: snapCoord(pt.y) };
      D.placing = false;
      renderDialog();
    });
    return;
  }
  // Anchor chosen, content type pending: show a pulsing marker there
  if (D.pendingPoint) {
    var marker = document.createElement("div");
    marker.className = "ml-place-marker";
    marker.style.left = pctX(D.cfg, D.pendingPoint.x) + "%";
    marker.style.top = pctY(D.cfg, D.pendingPoint.y) + "%";
    overlay.appendChild(marker);
  }

  // Zoomed preview is view-only: boxes render in the remapped extent while
  // editing math stays in config space, so handles/drag are paused.
  if (_previewView.zoomed) {
    var badge = document.createElement("div");
    badge.className = "ml-zoom-badge";
    badge.textContent = "Zoom preview — editing paused";
    overlay.appendChild(badge);
    return;
  }

  // Click any box → select its layer; selected layer gets outline + handles
  _previewView.layerInfos.forEach(function (info) {
    (info.boxes || []).forEach(function (b) {
      b.el.classList.add("ml-clickable");
      if (sel && info.layer.id === sel.id) {
        b.el.classList.add("ml-selected");
        // Corner handle on the overlay (unscaled): drag to resize the layer box
        var rz = document.createElement("div");
        rz.className = "ml-resize";
        rz.title = "Drag to resize";
        rz.style.left = (pctX(D.cfg, b.inst.x) + pctW(D.cfg, info.layer.size.w) / 2) + "%";
        rz.style.top = (pctY(D.cfg, b.inst.y) + pctH(D.cfg, info.layer.size.h) / 2) + "%";
        overlay.appendChild(rz);
        rz.addEventListener("pointerdown", function (ev) {
          ev.stopPropagation();
          startResize(ev, info.layer);
        });
      }
      b.el.addEventListener("pointerdown", function (ev) {
        if (info.layer.id !== D.selLayerId) {
          D.selLayerId = info.layer.id;
          D.selPointKey = b.inst.key;
          renderDialog();
          return;
        }
        startDrag(ev, info.layer, b.inst);
      });
    });
  });

  // Anchor handles for the selected layer
  if (sel && sel.placement.mode !== "fields") {
    var info = null;
    _previewView.layerInfos.forEach(function (x) { if (x.layer.id === sel.id) info = x; });
    if (info && !info.error) {
      info.instances.forEach(function (inst) {
        var h = document.createElement("div");
        h.className = "ml-handle" + (D.selPointKey === inst.key ? " sel" : "");
        h.style.left = pctX(D.cfg, inst.x) + "%";
        h.style.top = pctY(D.cfg, inst.y) + "%";
        h.title = inst.label || "anchor";
        overlay.appendChild(h);
        h.addEventListener("pointerdown", function (ev) { startDrag(ev, sel, inst); });
        // Name chip under the handle so each point is identifiable while placing
        if (inst.label) {
          var lbl = document.createElement("div");
          lbl.className = "ml-handle-lbl" + (D.selPointKey === inst.key ? " sel" : "");
          lbl.textContent = inst.label;
          lbl.style.left = pctX(D.cfg, inst.x) + "%";
          lbl.style.top = pctY(D.cfg, inst.y) + "%";
          overlay.appendChild(lbl);
        }
      });
    }
  }

  // End-point handle for line / arrow shape layers
  if (sel && sel.type === "shape" && (sel.options.shape === "line" || sel.options.shape === "arrow")) {
    var eh = document.createElement("div");
    eh.className = "ml-handle ml-handle-end";
    eh.style.left = pctX(D.cfg, sel.options.x2) + "%";
    eh.style.top = pctY(D.cfg, sel.options.y2) + "%";
    eh.title = "line end";
    overlay.appendChild(eh);
    eh.addEventListener("pointerdown", function (ev) { startDragEnd(ev, sel); });
  }
}

/** Pixel event → canvas coords (y-up). */
function eventToCanvas(ev, canvasEl) {
  var r = canvasEl.getBoundingClientRect();
  var e = canvasExtent(D.cfg);
  var fx = (ev.clientX - r.left) / (r.width || 1);
  var fy = (ev.clientY - r.top) / (r.height || 1);
  return { x: e.xMin + fx * e.xr, y: e.yMax - fy * e.yr };
}

function snapCoord(v) {
  var g = D.cfg.canvas.grid;
  if (!g.snap) return Math.round(v * 10) / 10;
  var step = Math.max(0.5, Number(g.step) || 5);
  return Math.round(v / step) * step;
}

/*
 * Drag loop. Listeners live on window (not the handle) because the
 * preview re-renders during the drag, destroying the original element —
 * pointer capture on it would silently end the drag.
 * The current canvas element is looked up per move for the same reason.
 */
function startDrag(ev, layer, inst) {
  ev.preventDefault();
  var p = layer.placement;
  if (p.mode === "fields") return;

  D.selPointKey = inst.key;
  var start = eventToCanvas(ev, _previewView.canvasEl);
  var orig = { x: inst.x, y: inst.y, originX: p.originX, originY: p.originY };

  function onMove(mv) {
    var cur = eventToCanvas(mv, _previewView.canvasEl);
    var dx = cur.x - start.x, dy = cur.y - start.y;
    if (p.mode === "manual") {
      p.x = snapCoord(orig.x + dx);
      p.y = snapCoord(orig.y + dy);
    } else if (p.mode === "perValue") {
      p.positions[inst.key] = { x: snapCoord(orig.x + dx), y: snapCoord(orig.y + dy) };
    } else if (p.mode === "auto") {
      p.originX = snapCoord(orig.originX + dx);
      p.originY = snapCoord(orig.originY + dy);
    }
    schedulePreviewUpdate();
  }
  function onUp() {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
    renderPreview();
    renderPosbar();
  }
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
}

/**
 * Drag the corner handle to resize. Boxes are centered on their anchor,
 * so a corner drag of dx grows the width by 2·dx (both sides).
 */
function startResize(ev, layer) {
  ev.preventDefault();
  var start = eventToCanvas(ev, _previewView.canvasEl);
  var orig = { w: layer.size.w, h: layer.size.h };

  function onMove(mv) {
    var cur = eventToCanvas(mv, _previewView.canvasEl);
    var dx = cur.x - start.x;
    var dy = cur.y - start.y; // y-up: dragging down is negative
    layer.size.w = Math.max(1, Math.round((orig.w + dx * 2) * 2) / 2);
    layer.size.h = Math.max(1, Math.round((orig.h - dy * 2) * 2) / 2);
    schedulePreviewUpdate();
  }
  function onUp() {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
    renderPreview();
    renderPosbar();
  }
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
}

/** Drag the end point (x2,y2) of a line/arrow shape layer. */
function startDragEnd(ev, layer) {
  ev.preventDefault();
  var o = layer.options;
  var start = eventToCanvas(ev, _previewView.canvasEl);
  var orig = { x2: o.x2, y2: o.y2 };

  function onMove(mv) {
    var cur = eventToCanvas(mv, _previewView.canvasEl);
    o.x2 = snapCoord(orig.x2 + (cur.x - start.x));
    o.y2 = snapCoord(orig.y2 + (cur.y - start.y));
    schedulePreviewUpdate();
  }
  function onUp() {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
    renderPreview();
    renderSections();
  }
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
}

var _previewRaf = null;
function schedulePreviewUpdate() {
  if (_previewRaf) return;
  _previewRaf = requestAnimationFrame(function () {
    _previewRaf = null;
    renderPreview();
    renderPosbar();
  });
}

/* — position bar under the preview — */

var PREVIEW_SIZES = [
  { h: 250, label: "S" },
  { h: 380, label: "M" },
  { h: 500, label: "L" },
];

function previewSizeBtnHtml() {
  var cur = D.previewH || 250;
  var label = "S";
  PREVIEW_SIZES.forEach(function (s) { if (s.h === cur) label = s.label; });
  return '<button class="cfg-btn cfg-btn-sm cfg-btn-ghost" id="cfg-preview-size" title="Cycle preview size">Preview: ' + label + " ⤢</button>";
}

function wirePreviewSizeBtn() {
  var btn = $("#cfg-preview-size");
  if (!btn) return;
  btn.addEventListener("click", function () {
    var cur = D.previewH || 250;
    var idx = 0;
    PREVIEW_SIZES.forEach(function (s, i) { if (s.h === cur) idx = i; });
    D.previewH = PREVIEW_SIZES[(idx + 1) % PREVIEW_SIZES.length].h;
    var pv = $("#cfg-preview");
    if (pv) pv.style.height = D.previewH + "px";
    renderPreview();
    renderPosbar();
  });
}

function previewZoomCtrlHtml() {
  var z = D.previewZoom || 1;
  return '<span class="cfg-pzoom">' +
    '<button class="cfg-btn cfg-btn-sm" id="cfg-pzoom-out" title="Zoom preview out">−</button>' +
    '<span class="cfg-pzoom-val">' + Math.round(z * 100) + "%</span>" +
    '<button class="cfg-btn cfg-btn-sm" id="cfg-pzoom-in" title="Zoom preview in">+</button>' +
  "</span>";
}

function wirePreviewZoomCtrl() {
  function bump(delta) {
    var z = clampNum((D.previewZoom || 1) + delta, 0.5, 3);
    D.previewZoom = Math.round(z * 4) / 4;
    renderPreview();
    renderPosbar();
  }
  var out = $("#cfg-pzoom-out");
  var inn = $("#cfg-pzoom-in");
  if (out) out.addEventListener("click", function () { bump(-0.25); });
  if (inn) inn.addEventListener("click", function () { bump(0.25); });
}

function zoomPreviewBtnHtml() {
  if (!D.cfg.canvas.zoom || !D.cfg.canvas.zoom.enabled) return "";
  return '<button class="cfg-btn cfg-btn-sm' + (D.zoomPreview ? " cfg-btn-primary" : " cfg-btn-ghost") +
    '" id="cfg-zoom-preview" title="Preview the zoomed view (editing paused while on)">Zoom preview: ' +
    (D.zoomPreview ? "on" : "off") + "</button>";
}

function wireZoomPreviewBtn() {
  var btn = $("#cfg-zoom-preview");
  if (!btn) return;
  btn.addEventListener("click", function () {
    D.zoomPreview = !D.zoomPreview;
    renderPreview();
    renderPosbar();
  });
}

function renderPosbar() {
  var host = $("#cfg-posbar");
  if (!host) return;
  var sel = dLayer();
  if (D.placing) {
    host.innerHTML = '<span class="cfg-note"><b>Click a spot on the preview above</b> to place the new layer — Esc to cancel.</span>' +
      previewZoomCtrlHtml();
    wirePreviewZoomCtrl();
    return;
  }
  if (D.pendingPoint) {
    host.innerHTML = '<span class="cfg-note"><b>Point set at ' + (Math.round(D.pendingPoint.x * 10) / 10) + " · " +
      (Math.round(D.pendingPoint.y * 10) / 10) + '.</b> Now pick the content type on the left — Esc to cancel.</span>' +
      previewZoomCtrlHtml();
    wirePreviewZoomCtrl();
    return;
  }
  if (D.tab !== "layers" || !sel) {
    host.innerHTML = '<span class="cfg-note">The preview shows your canvas live. Select a layer to edit it.</span>' +
      previewZoomCtrlHtml() + zoomPreviewBtnHtml() + previewSizeBtnHtml();
    wirePreviewZoomCtrl();
    wireZoomPreviewBtn();
    wirePreviewSizeBtn();
    return;
  }
  var p = sel.placement;
  var html = "";

  function numField(label, id, value, step) {
    return '<label class="cfg-pos-field">' + label +
      '<input type="number" step="' + (step || 1) + '" id="' + id + '" value="' + (Math.round(value * 10) / 10) + '"></label>';
  }

  if (p.mode === "manual") {
    html += numField("X", "pos-x", p.x) + numField("Y", "pos-y", p.y);
  } else if (p.mode === "auto") {
    html += numField("Origin X", "pos-ox", p.originX) + numField("Origin Y", "pos-oy", p.originY);
  } else if (p.mode === "perValue") {
    var pos = D.selPointKey != null && p.positions[D.selPointKey] ? p.positions[D.selPointKey] : null;
    if (D.selPointKey != null) {
      html += '<span class="cfg-pos-point">' + esc(D.selPointKey) + "</span>";
      html += numField("X", "pos-px", pos ? pos.x : 0) + numField("Y", "pos-py", pos ? pos.y : 0);
    } else {
      html += '<span class="cfg-note">Click a point handle to select it, then drag or type coordinates.</span>';
    }
  } else {
    html += '<span class="cfg-note">Position comes from your X / Y metrics (average per point).</span>';
  }
  html += numField("W", "pos-w", sel.size.w) + numField("H", "pos-h", sel.size.h);
  html += '<label class="cfg-check cfg-pos-snap"><input type="checkbox" id="pos-snap"' + (D.cfg.canvas.grid.snap ? " checked" : "") + "> Snap</label>";
  html += '<label class="cfg-check"><input type="checkbox" id="pos-grid"' + (D.cfg.canvas.grid.show ? " checked" : "") + "> Grid</label>";
  html += previewZoomCtrlHtml() + zoomPreviewBtnHtml() + previewSizeBtnHtml();
  host.innerHTML = html;
  wirePreviewZoomCtrl();
  wireZoomPreviewBtn();
  wirePreviewSizeBtn();

  function wireNum(id, fn) {
    var el = $("#" + id);
    if (el) el.addEventListener("input", function () {
      var v = parseFloat(el.value);
      if (!isNaN(v)) { fn(v); renderPreview(); }
    });
  }
  wireNum("pos-x", function (v) { p.x = v; });
  wireNum("pos-y", function (v) { p.y = v; });
  wireNum("pos-ox", function (v) { p.originX = v; });
  wireNum("pos-oy", function (v) { p.originY = v; });
  wireNum("pos-px", function (v) {
    if (D.selPointKey == null) return;
    var cur = p.positions[D.selPointKey] || { x: 0, y: 0 };
    p.positions[D.selPointKey] = { x: v, y: cur.y };
  });
  wireNum("pos-py", function (v) {
    if (D.selPointKey == null) return;
    var cur = p.positions[D.selPointKey] || { x: 0, y: 0 };
    p.positions[D.selPointKey] = { x: cur.x, y: v };
  });
  wireNum("pos-w", function (v) { sel.size.w = Math.max(0.5, v); });
  wireNum("pos-h", function (v) { sel.size.h = Math.max(0.5, v); });
  var snapEl = $("#pos-snap");
  if (snapEl) snapEl.addEventListener("change", function () { D.cfg.canvas.grid.snap = snapEl.checked; });
  var gridEl = $("#pos-grid");
  if (gridEl) gridEl.addEventListener("change", function () { D.cfg.canvas.grid.show = gridEl.checked; renderPreview(); });
}

/* — generic form bindings — */

function setPath(obj, path, val) {
  var parts = path.split(".");
  var cur = obj;
  for (var i = 0; i < parts.length - 1; i++) {
    if (cur[parts[i]] == null) cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = val;
}

function doRefresh(kind) {
  if (kind === "full") renderDialog();
  else if (kind === "none") { /* nothing */ }
  else { renderPreview(); renderPosbar(); }
}

/**
 * Wire every [data-bind] control inside `container` to `target`.
 * data-bind  — dot path into target
 * data-cast  — "num" | "bool" | "nullable" | default string
 * data-refresh — "preview" (default) | "full" | "none"
 * data-event — override event name (e.g. "change" for text inputs that
 *              should commit on blur so a full re-render doesn't eat focus)
 * Buttons use data-value and act as setters on click (pills).
 */
function wireBindings(container, target) {
  $all("[data-bind]", container).forEach(function (el) {
    var path = el.getAttribute("data-bind");
    var cast = el.getAttribute("data-cast") || "str";
    var refresh = el.getAttribute("data-refresh") || "preview";

    function castVal(raw) {
      if (cast === "num") { var n = parseFloat(raw); return isNaN(n) ? undefined : n; }
      if (cast === "bool") return raw === true || raw === "true";
      if (cast === "nullable") return raw === "" ? null : raw;
      return raw;
    }

    if (el.tagName === "BUTTON") {
      el.addEventListener("click", function () {
        var v = castVal(el.getAttribute("data-value"));
        if (v === undefined) return;
        setPath(target, path, v);
        // Pills/palette cards commonly use a "preview" refresh (skips a full
        // section re-render for responsiveness), which otherwise leaves the
        // clicked button's active state stuck on the old selection — sync
        // every button bound to this same path immediately, regardless of
        // refresh kind.
        $all('[data-bind="' + path + '"]', container).forEach(function (btn) {
          if (btn.tagName !== "BUTTON") return;
          var isMatch = castVal(btn.getAttribute("data-value")) === v;
          // Different chip styles mark "selected" with different classes
          // (pills/palette cards use "active", color chips use "sel") —
          // toggling both is a no-op for whichever one a given button
          // doesn't use.
          btn.classList.toggle("active", isMatch);
          btn.classList.toggle("sel", isMatch);
        });
        doRefresh(refresh);
      });
      return;
    }
    if (el.type === "checkbox") {
      el.addEventListener("change", function () {
        setPath(target, path, el.checked);
        doRefresh(refresh);
      });
      return;
    }
    var evName = el.getAttribute("data-event") ||
      (el.tagName === "SELECT" || el.type === "color" || el.type === "range" ? "change" : "input");
    el.addEventListener(evName, function () {
      var v = castVal(el.value);
      if (v === undefined) return;
      setPath(target, path, v);
      doRefresh(refresh);
    });
  });
}

/* — small HTML builders — */

function sectionHtml(key, title, body, opts) {
  opts = opts || {};
  var collapsible = opts.collapsible !== false;
  var open = D.open[key] !== undefined ? D.open[key] : !!opts.open;
  return '<div class="cfg-section' + (collapsible ? " collapsible" : "") + (collapsible && !open ? " collapsed" : "") + '" id="cfg-sec-' + key + '">' +
    '<div class="cfg-section-head"' + (collapsible ? ' data-sec-toggle="' + key + '"' : "") + ">" +
      '<span class="cfg-section-title">' + esc(title) + "</span>" +
      (collapsible ? '<button class="cfg-section-toggle">' + (open ? "−" : "+") + "</button>" : "") +
    "</div>" +
    '<div class="cfg-section-body">' + body + "</div>" +
  "</div>";
}

function wireSectionToggles(container) {
  $all("[data-sec-toggle]", container).forEach(function (head) {
    head.addEventListener("click", function () {
      var key = head.getAttribute("data-sec-toggle");
      var openDefaults = { placement: true, content: true, layer: true, canvas: true, appearance: true };
      var cur = D.open[key] !== undefined ? D.open[key] : !!openDefaults[key];
      D.open[key] = !cur;
      renderSections();
    });
  });
}

function rowHtml(label, controlHtml) {
  return '<div class="cfg-row"><span class="cfg-label">' + esc(label) + "</span>" + controlHtml + "</div>";
}

function selectHtml(bind, options, current, attrs) {
  // options: [{value,label}]
  return '<select class="cfg-select" data-bind="' + bind + '" ' + (attrs || "") + ">" +
    options.map(function (o) {
      return '<option value="' + esc(o.value) + '"' + (String(current) === String(o.value) ? " selected" : "") + ">" + esc(o.label) + "</option>";
    }).join("") + "</select>";
}

function fieldSelectHtml(bind, entries, current, opts) {
  opts = opts || {};
  var options = [];
  if (opts.allowNone !== false) options.push({ value: "", label: opts.noneLabel || "— none —" });
  entries.forEach(function (f) { options.push({ value: f.name, label: f.clean }); });
  return selectHtml(bind, options, current || "", 'data-cast="nullable"' + (opts.refresh ? ' data-refresh="' + opts.refresh + '"' : ""));
}

function metricSelectHtml(bind, current, opts) {
  opts = opts || {};
  var options = [];
  if (opts.allowNone !== false) options.push({ value: "", label: opts.noneLabel || "— pick a metric —" });
  if (opts.pointMeasure && D.cfg.metrics.some(function (m) { return m.mnFilter; })) {
    options.push({ value: POINT_MEASURE_ID, label: "★ The point's measure (Measure Names)" });
  }
  D.cfg.metrics.forEach(function (m) {
    options.push({ value: m.id, label: m.label + (m.type === "ratio" ? " (ratio)" : "") });
  });
  return selectHtml(bind, options, current || "", 'data-cast="nullable"' + (opts.refresh ? ' data-refresh="' + opts.refresh + '"' : ""));
}

/** Is this layer pointed by Tableau's [Measure Names]? */
function layerPointsByMeasureNames(sel) {
  var pf = sel.placement && sel.placement.pointsField;
  return !!pf && cleanFieldName(pf).toLowerCase() === "measure names";
}

/** Content-metric picker + a steer toward "the point's measure" when it applies. */
function contentMetricRow(sel, o) {
  var html = rowHtml("Metric", metricSelectHtml("options.metricId", o.metricId, { pointMeasure: true, refresh: "full" }));
  if (layerPointsByMeasureNames(sel) && o.metricId !== POINT_MEASURE_ID && sel.placement.mode !== "manual") {
    html += '<div class="cfg-note">Your points come from <b>Measure Names</b> — pick <b>★ The point\'s measure</b> ' +
      "so each point shows its own measure (with its own number format), instead of one metric everywhere.</div>";
  }
  return html;
}

function pillsHtml(bind, options, current, refresh) {
  return '<div class="cfg-pills">' + options.map(function (o) {
    return '<button class="cfg-pill' + (String(current) === String(o.value) ? " active" : "") + '" data-bind="' + bind +
      '" data-value="' + esc(o.value) + '"' + (refresh ? ' data-refresh="' + refresh + '"' : ' data-refresh="full"') + ">" + esc(o.label) + "</button>";
  }).join("") + "</div>";
}

function checkHtml(bind, label, checked, refresh) {
  return '<label class="cfg-check"><input type="checkbox" data-bind="' + bind + '"' +
    (checked ? " checked" : "") + (refresh ? ' data-refresh="' + refresh + '"' : "") + "> " + esc(label) + "</label>";
}

function numHtml(bind, value, opts) {
  opts = opts || {};
  return '<input class="cfg-input cfg-input-num" type="number" data-bind="' + bind + '" data-cast="num" value="' + value + '"' +
    (opts.min !== undefined ? ' min="' + opts.min + '"' : "") +
    (opts.max !== undefined ? ' max="' + opts.max + '"' : "") +
    (opts.step !== undefined ? ' step="' + opts.step + '"' : "") +
    (opts.event ? ' data-event="' + opts.event + '"' : "") +
    (opts.refresh ? ' data-refresh="' + opts.refresh + '"' : "") + ">";
}

function textHtml(bind, value, opts) {
  opts = opts || {};
  return '<input class="cfg-input' + (opts.cls ? " " + opts.cls : "") + '" type="text" data-bind="' + bind + '" value="' + esc(value == null ? "" : value) + '"' +
    (opts.event ? ' data-event="' + opts.event + '"' : "") +
    (opts.refresh ? ' data-refresh="' + opts.refresh + '"' : "") +
    (opts.placeholder ? ' placeholder="' + esc(opts.placeholder) + '"' : "") + ">";
}

function textareaHtml(bind, value, opts) {
  opts = opts || {};
  return '<textarea class="cfg-input cfg-textarea' + (opts.cls ? " " + opts.cls : "") + '" rows="' + (opts.rows || 3) +
    '" data-bind="' + bind + '"' +
    (opts.refresh ? ' data-refresh="' + opts.refresh + '"' : "") +
    (opts.placeholder ? ' placeholder="' + esc(opts.placeholder) + '"' : "") +
    ">" + esc(value == null ? "" : value) + "</textarea>";
}

/*
 * Color control: a swatch that opens a palette-first popover (theme colors,
 * Tableau 10, neutrals) with a "Custom…" fallback to the native OS picker.
 * The hidden <input type="color"> stays the single source of truth — palette
 * chips write to it and dispatch "change" so the normal data-bind wiring
 * commits the value.
 */
var TABLEAU_10 = ["#4e79a7", "#f28e2b", "#e15759", "#76b7b2", "#59a14f", "#edc948", "#b07aa1", "#ff9da7", "#9c755f", "#bab0ac"];
var NEUTRAL_COLORS = ["#0f172a", "#334155", "#64748b", "#94a3b8", "#cbd5e1", "#e2e8f0", "#f1f5f9", "#ffffff"];

function colorHtml(bind, value, fallback) {
  var v = value || fallback || "#0f172a";
  return '<span class="cfg-colorwrap">' +
    '<button type="button" class="cfg-color-swatch" data-swatch style="background:' + esc(v) + '" title="Pick a color"></button>' +
    '<input class="cfg-color cfg-color-hidden" type="color" data-bind="' + bind + '" value="' + esc(v) + '">' +
  "</span>";
}

function closeColorPopover() {
  var pop = document.getElementById("cfg-color-pop");
  if (pop) pop.remove();
  document.removeEventListener("pointerdown", onColorPopOutside, true);
}

function onColorPopOutside(ev) {
  var pop = document.getElementById("cfg-color-pop");
  if (pop && !pop.contains(ev.target)) closeColorPopover();
}

function openColorPopover(swatch, input) {
  closeColorPopover();
  var pal = palette(D.cfg);
  function grp(title, colors) {
    return '<div class="cfg-color-grp-title">' + esc(title) + "</div>" +
      '<div class="cfg-color-grp">' + colors.map(function (c) {
        return '<button type="button" class="cfg-color-chip" style="background:' + esc(c) + '" data-pop-color="' + esc(c) + '" title="' + esc(c) + '"></button>';
      }).join("") + "</div>";
  }
  var pop = document.createElement("div");
  pop.id = "cfg-color-pop";
  pop.className = "cfg-color-pop";
  pop.innerHTML =
    grp("Theme — " + pal.label, [pal.accent, pal.good, pal.bad].concat(pal.series)) +
    grp("Tableau 10", TABLEAU_10) +
    grp("Neutrals", NEUTRAL_COLORS) +
    '<button type="button" class="cfg-btn cfg-btn-sm cfg-color-custom" id="cfg-color-custom">Custom…</button>';
  document.body.appendChild(pop);

  var r = swatch.getBoundingClientRect();
  var pw = pop.offsetWidth || 240, ph = pop.offsetHeight || 220;
  var left = Math.min(r.left, (window.innerWidth || 960) - pw - 8);
  var top = r.bottom + 6;
  if (top + ph > (window.innerHeight || 700) - 8) top = Math.max(8, r.top - ph - 6);
  pop.style.left = Math.max(8, left) + "px";
  pop.style.top = top + "px";

  function commit(color) {
    input.value = color;
    input.dispatchEvent(new Event("change"));
    swatch.style.background = color;
    closeColorPopover();
  }
  $all("[data-pop-color]", pop).forEach(function (chip) {
    chip.addEventListener("click", function () { commit(chip.getAttribute("data-pop-color")); });
  });
  $("#cfg-color-custom", pop).addEventListener("click", function () {
    closeColorPopover();
    // Native picker fallback; its change flows through the same binding,
    // so we mirror the final value onto the swatch afterwards. { once: true }
    // means a canceled picker (no "change") can't leave this listener
    // stacking up across repeat "Custom…" clicks on the same input.
    input.addEventListener("change", function () {
      swatch.style.background = input.value;
    }, { once: true });
    input.click();
  });
  setTimeout(function () {
    document.addEventListener("pointerdown", onColorPopOutside, true);
  }, 0);
}

function wireColorSwatches(container) {
  $all("[data-swatch]", container).forEach(function (swatch) {
    var input = swatch.parentElement ? swatch.parentElement.querySelector('input[type="color"]') : null;
    if (!input) return;
    swatch.addEventListener("click", function (ev) {
      ev.preventDefault();
      openColorPopover(swatch, input);
    });
  });
}

/** Good/bad style color chips with a None (diagonal slash) option. */
function colorChipsHtml(bind, current, presets) {
  var chips = presets.map(function (c) {
    return '<button class="cfg-color-chip' + (current === c ? " sel" : "") + '" style="background:' + c +
      '" data-bind="' + bind + '" data-value="' + c + '" data-refresh="preview" title="' + c + '"></button>';
  }).join("");
  chips += '<button class="cfg-color-chip none' + (current === "" ? " sel" : "") +
    '" data-bind="' + bind + '" data-value="" data-refresh="preview" title="None"></button>';
  return '<div class="cfg-chip-colors">' + chips + "</div>";
}

/* — field chips ({token} insertion) — */

function chipRowHtml(layer, targetBind) {
  var isManual = layer.placement && layer.placement.mode === "manual";
  var chips = ['<button class="cl-field-chip cl-field-chip-own" data-chip="{Point}" ' +
    'title="Inserts this layer\'s point value — the Points-field value of each instance on data-driven layers. A Manual layer has no point, so it shows “All”.">★ Point</button>'];
  D.cfg.metrics.forEach(function (m) {
    chips.push('<button class="cl-field-chip" data-chip="{' + esc(m.label) + '}">' + esc(m.label) + "</button>");
  });
  D.fields.dims.forEach(function (f) {
    var cls = f.shelf === "context" ? "cl-field-chip cl-field-chip-ctx" : "cl-field-chip";
    chips.push('<button class="' + cls + '" data-chip="{' + esc(f.clean) + '}">' + esc(f.clean) + "</button>");
  });
  return '<div class="cfg-chip-row" data-chip-target="' + esc(targetBind || "") + '">' + chips.join("") + "</div>" +
    '<div class="cfg-note">Click a chip to insert a {token}. {Point} = each point\'s value on data-driven layers' +
    (isManual ? ' — <b>this layer is Manual, so {Point} shows "All"</b>; switch Placement to a data-driven mode to use it' : "") +
    ".</div>";
}

function wireChips(container, target) {
  $all("[data-chip]", container).forEach(function (chip) {
    chip.addEventListener("click", function () {
      // Each chip row is bound to its own template input, so tooltip chips
      // fill the tooltip template, action chips the action value, and so on
      var row = chip.closest(".cfg-chip-row");
      var targetBind = row ? row.getAttribute("data-chip-target") : "";
      var input = targetBind ? $('.cfg-template[data-bind="' + targetBind + '"]', container) : null;
      if (!input) input = $(".cfg-template", container);
      if (!input) return;
      var token = chip.getAttribute("data-chip");
      var startPos = input.selectionStart != null ? input.selectionStart : input.value.length;
      var endPos = input.selectionEnd != null ? input.selectionEnd : input.value.length;
      input.value = input.value.slice(0, startPos) + token + input.value.slice(endPos);
      input.focus();
      input.selectionStart = input.selectionEnd = startPos + token.length;
      // Commit through the same binding path
      var bind = input.getAttribute("data-bind");
      if (bind) { setPath(target, bind, input.value); doRefresh(input.getAttribute("data-refresh") || "preview"); }
    });
  });
}

/* — sections dispatcher — */

function renderSections() {
  var host = $("#cfg-sections");
  if (!host) return;
  var prevScroll = host.scrollTop;
  renderSectionsInner(host);
  host.scrollTop = prevScroll;
}

function renderSectionsInner(host) {
  if (D.tab === "global") { renderGlobalSections(host); return; }

  var sel = dLayer();
  if (!sel) {
    host.innerHTML = '<div class="cfg-empty-editor">' +
      '<p>No layer selected.</p>' +
      '<p>Add a layer from the list on the left — text, BAN, shape, bar, sparkline, or donut — then place it by dragging on the preview above.</p>' +
      "</div>";
    return;
  }

  var html = "";
  html += sectionHtml("layer", "Layer", layerSectionBody(sel), { collapsible: false });
  html += sectionHtml("placement", "Placement", placementSectionBody(sel), { open: true });
  html += sectionHtml("content", "Content", contentSectionBody(sel), { open: true });
  if (sel.type !== "shape") {
    html += sectionHtml("format", "Number format", formatLayerSectionBody(sel), { open: false });
  }
  // Line/arrow shapes render into the shared canvas-wide underlay SVG, not
  // their own box element, so hover/click never reach them — hide these
  // sections rather than let a user configure something that can't fire.
  var isFreeLine = sel.type === "shape" && (sel.options.shape === "line" || sel.options.shape === "arrow");
  if (!isFreeLine) {
    html += sectionHtml("tooltip", "Tooltip", tooltipSectionBody(sel), { open: false });
    html += sectionHtml("action", "Click action", actionSectionBody(sel), { open: false });
  }
  if (sel.type === "ban" || sel.type === "bar") {
    html += sectionHtml("cond", "Conditional formatting", condSectionBody(sel), { open: false });
  }
  host.innerHTML = html;

  wireSectionToggles(host);
  wireBindings(host, sel);
  wireChips(host, sel);
  wireLayerActions(host, sel);
  wireColorSwatches(host);
}

/* — Layer section (name / duplicate / delete) — */

function layerSectionBody(sel) {
  var html = '<div class="cfg-row">' +
    '<span class="cfg-label">Name</span>' +
    textHtml("name", sel.name, { event: "change", refresh: "full" }) +
    '<button class="cfg-btn cfg-btn-ghost" id="cfg-dup-layer">Duplicate</button>' +
    '<button class="cfg-btn cfg-btn-danger" id="cfg-del-layer">Delete</button>' +
  "</div>";
  if (D.cfg.canvas.zoom && D.cfg.canvas.zoom.enabled) {
    html += rowHtml("Zoom", checkHtml("inZoom", "Include in zoom extent", sel.inZoom !== false, "preview") +
      '<span class="cfg-note" style="margin:0">The zoomed view frames all included layers.</span>');
  }
  return html;
}

function wireLayerActions(host, sel) {
  var del = $("#cfg-del-layer", host);
  if (del) del.addEventListener("click", function () {
    D.cfg.layers = D.cfg.layers.filter(function (l) { return l.id !== sel.id; });
    D.selLayerId = D.cfg.layers.length ? D.cfg.layers[D.cfg.layers.length - 1].id : null;
    D.selPointKey = null;
    renderDialog();
  });
  var dup = $("#cfg-dup-layer", host);
  if (dup) dup.addEventListener("click", function () {
    var copy = deepClone(sel);
    copy.id = uid("ly");
    // Duplicating a duplicate should number up (copy 2, copy 3...) rather
    // than compounding the suffix into "copy copy copy".
    var m = /^(.*) copy(?: (\d+))?$/.exec(sel.name);
    copy.name = m ? m[1] + " copy " + ((m[2] ? parseInt(m[2], 10) : 1) + 1) : sel.name + " copy";
    if (copy.placement.mode === "manual") { copy.placement.x += 5; copy.placement.y -= 5; }
    D.cfg.layers.push(copy);
    D.selLayerId = copy.id;
    renderDialog();
  });
  var reset = $("#cfg-reset-positions", host);
  if (reset) reset.addEventListener("click", function () {
    sel.placement.positions = {};
    renderDialog();
  });
  // Per-value list: click a row to select that point (handle highlights,
  // posbar shows its coordinates)
  $all("[data-pv-key]", host).forEach(function (row) {
    row.addEventListener("click", function () {
      D.selPointKey = row.getAttribute("data-pv-key");
      renderPreview();
      renderPosbar();
      renderSections();
    });
  });
}

/* — Placement section — */

function placementSectionBody(sel) {
  var p = sel.placement;
  var html = rowHtml("Mode", pillsHtml("placement.mode",
    PLACEMENT_MODES.map(function (m) { return { value: m.id, label: m.label }; }), p.mode, "full"));

  var modeObj = null;
  PLACEMENT_MODES.forEach(function (m) { if (m.id === p.mode) modeObj = m; });
  if (modeObj) html += '<div class="cfg-note">' + esc(modeObj.hint) + "</div>";

  if (p.mode === "manual") {
    html += '<div class="cfg-note">Drag the box on the preview, or type X / Y under the canvas.</div>';
    return html;
  }

  // All data-driven modes need a points field
  var pointsEntries = D.fields.pointFields.length ? D.fields.pointFields : D.fields.dims;
  html += rowHtml("Points field", fieldSelectHtml("placement.pointsField", pointsEntries, p.pointsField, { refresh: "full", noneLabel: "— pick a field —" }));
  if (!D.fields.pointFields.length) {
    html += '<div class="cfg-note">Tip: put the field on the <b>Points</b> shelf on the marks card.</div>';
  }

  if (p.mode === "auto") {
    html += rowHtml("Arrange", pillsHtml("placement.arrangement",
      [{ value: "grid", label: "Grid" }, { value: "row", label: "Row" }, { value: "column", label: "Column" }],
      p.arrangement, "full"));
    if (p.arrangement === "grid") {
      html += rowHtml("Columns", numHtml("placement.columns", p.columns, { min: 1, max: 20, step: 1 }));
    }
    if (p.arrangement !== "column") html += rowHtml("Spacing X", numHtml("placement.spacingX", p.spacingX, { step: 1 }));
    if (p.arrangement !== "row") html += rowHtml("Spacing Y", numHtml("placement.spacingY", p.spacingY, { step: 1 }));
    html += rowHtml("Sort", selectHtml("placement.sort",
      [{ value: "data", label: "Data order" }, { value: "alpha", label: "A → Z" },
       { value: "valueDesc", label: "Metric value ↓" }, { value: "valueAsc", label: "Metric value ↑" }], p.sort));
    html += '<div class="cfg-note">Drag any point on the preview to move the whole arrangement.</div>';
  } else if (p.mode === "perValue") {
    html += rowHtml("Sort", selectHtml("placement.sort",
      [{ value: "data", label: "Data order" }, { value: "alpha", label: "A → Z" },
       { value: "valueDesc", label: "Metric value ↓" }, { value: "valueAsc", label: "Metric value ↑" }], p.sort));
    html += '<div class="cfg-note"><b>How it works:</b> every unique value of the Points field gets its own ' +
      "anchor. Click a point below (or its handle on the preview), then drag it or type X/Y under the canvas. " +
      "Points you haven't placed yet sit in temporary auto-layout slots (<i>auto</i>).</div>";
    var pvResolved = resolveInstances(sel, D.cfg, D.cache);
    if (!pvResolved.error && pvResolved.instances.length) {
      html += '<div class="cfg-pv-list">' + pvResolved.instances.map(function (inst) {
        var placedPt = p.positions && p.positions[inst.key];
        return '<div class="cfg-pv-row' + (D.selPointKey === inst.key ? " sel" : "") + '" data-pv-key="' + esc(inst.key) + '">' +
          '<span class="cfg-pv-name">' + esc(inst.label) + "</span>" +
          '<span class="cfg-pv-tag' + (placedPt ? " placed" : "") + '">' + (placedPt ? "placed" : "auto") + "</span>" +
          '<span class="cfg-pv-xy">' + (Math.round(inst.x * 10) / 10) + " · " + (Math.round(inst.y * 10) / 10) + "</span>" +
        "</div>";
      }).join("") + "</div>";
    }
    html += '<div class="cfg-row"><button class="cfg-btn cfg-btn-ghost" id="cfg-reset-positions">Reset all positions</button></div>';
  } else if (p.mode === "fields") {
    html += rowHtml("X metric", metricSelectHtml("placement.xMetricId", p.xMetricId, { refresh: "full" }));
    html += rowHtml("Y metric", metricSelectHtml("placement.yMetricId", p.yMetricId, { refresh: "full" }));
    html += rowHtml("", checkHtml("placement.fitToCanvas", "Scale to fit canvas", p.fitToCanvas, "full"));
    html += '<div class="cfg-note"><b>How it works:</b> each point sits where your data says — the X metric ' +
      "becomes the x coordinate, the Y metric becomes y (average row value per point; ratios SUM ÷ SUM). " +
      (p.fitToCanvas
        ? "With <b>Scale to fit</b> on, the data ranges are stretched onto the canvas automatically — any two measures work."
        : "With <b>Scale to fit</b> off, raw values are used as coordinates, so they must fall inside the canvas extent (" +
          D.cfg.canvas.xMin + "–" + D.cfg.canvas.xMax + " × " + D.cfg.canvas.yMin + "–" + D.cfg.canvas.yMax + ") — the classic MAKEPOINT workflow.") +
      "</div>";
    var fResolved = resolveInstances(sel, D.cfg, D.cache);
    if (fResolved.error) {
      html += '<div class="cfg-note">' + esc(fResolved.error) + "</div>";
    } else if (fResolved.instances.length) {
      var ext = canvasExtent(D.cfg);
      html += '<div class="cfg-pv-list">' +
        '<div class="cfg-pv-row cfg-pv-head"><span class="cfg-pv-name">Point</span><span class="cfg-pv-tag"></span><span class="cfg-pv-xy">x · y</span></div>' +
        fResolved.instances.map(function (inst) {
          var out = inst.x < ext.xMin || inst.x > ext.xMax || inst.y < ext.yMin || inst.y > ext.yMax;
          return '<div class="cfg-pv-row">' +
            '<span class="cfg-pv-name">' + esc(inst.label) + "</span>" +
            '<span class="cfg-pv-tag' + (out ? " warn" : "") + '">' + (out ? "⚠ off canvas" : "") + "</span>" +
            '<span class="cfg-pv-xy">' + (Math.round(inst.x * 10) / 10) + " · " + (Math.round(inst.y * 10) / 10) + "</span>" +
          "</div>";
        }).join("") + "</div>";
    }
  }
  return html;
}

/* — Content section per type — */

function contentSectionBody(sel) {
  var o = sel.options;
  switch (sel.type) {
    case "text":  return textEditorBody(sel, o);
    case "ban":   return banEditorBody(sel, o);
    case "shape": return shapeEditorBody(sel, o);
    case "bar":   return barEditorBody(sel, o);
    case "spark": return sparkEditorBody(sel, o);
    case "column": return columnEditorBody(sel, o);
    case "donut": return donutEditorBody(sel, o);
    default: return '<div class="cfg-note">Unknown layer type.</div>';
  }
}

function textEditorBody(sel, o) {
  var html = rowHtml("Template", textareaHtml("options.template", o.template, { cls: "cfg-template cfg-grow", placeholder: "{Point}\n{Sales}" })) +
    chipRowHtml(sel, "options.template") +
    '<div class="cfg-note">Press Enter for a new line — the layer renders every line.</div>' +
    rowHtml("Size", numHtml("options.size", o.size, { min: 8, max: 96, step: 1 }) +
      '<span class="cfg-label">Weight</span>' + selectHtml("options.weight",
        [{ value: "400", label: "Regular" }, { value: "500", label: "Medium" }, { value: "600", label: "Semibold" }, { value: "700", label: "Bold" }], o.weight)) +
    rowHtml("Style", checkHtml("options.italic", "Italic", o.italic) +
      checkHtml("options.underline", "Underline", o.underline) +
      checkHtml("options.uppercase", "Uppercase", o.uppercase)) +
    rowHtml("Color", colorHtml("options.color", o.color, "#0f172a") +
      '<span class="cfg-label">Line height</span>' + numHtml("options.lineHeight", o.lineHeight, { min: 0.9, max: 2.5, step: 0.05 }) +
      '<span class="cfg-label">Tracking</span>' + numHtml("options.letterSpacing", o.letterSpacing, { min: 0, max: 0.3, step: 0.02 })) +
    rowHtml("Align", pillsHtml("options.align",
      [{ value: "left", label: "Left" }, { value: "center", label: "Center" }, { value: "right", label: "Right" }], o.align, "preview") +
      pillsHtml("options.vAlign",
      [{ value: "top", label: "Top" }, { value: "middle", label: "Middle" }, { value: "bottom", label: "Bottom" }], o.vAlign || "middle", "preview")) +
    rowHtml("Background", checkHtml("options.bgEnabled", "Fill behind text", o.bgEnabled, "full"));
  if (o.bgEnabled) {
    html += rowHtml("", colorHtml("options.bgColor", o.bgColor, "#f1f5f9") +
      '<span class="cfg-label">Padding</span>' + numHtml("options.padding", o.padding, { min: 0, max: 40, step: 1 }) +
      '<span class="cfg-label">Radius</span>' + numHtml("options.radius", o.radius, { min: 0, max: 40, step: 1 }));
  }
  return html;
}

function banEditorBody(sel, o) {
  var dates = D.fields.dates;
  var bucketOpts = BUCKETS.map(function (b) { return { value: b.id, label: b.label }; });
  var html =
    contentMetricRow(sel, o) +
    rowHtml("Value", pillsHtml("options.valueMode",
      [{ value: "total", label: "Total" }, { value: "latest", label: "Latest period" }], o.valueMode || "total", "full"));
  if (o.valueMode === "latest") {
    if (!dates.length) html += '<div class="cfg-note">Add a date field to the Context shelf to use latest-period values.</div>';
    html += rowHtml("Date field", fieldSelectHtml("options.dateField", dates, o.dateField, { noneLabel: "— pick a date —" })) +
      rowHtml("Period", selectHtml("options.bucket", bucketOpts, o.bucket)) +
      rowHtml("", checkHtml("options.showAsOf", 'Show "As of <period>" caption', o.showAsOf !== false));
  }
  html +=
    rowHtml("Label", textHtml("options.label", o.label, { cls: "cfg-template cfg-grow", placeholder: "{Point}" })) +
    chipRowHtml(sel, "options.label") +
    rowHtml("Align", pillsHtml("options.align",
      [{ value: "left", label: "Left" }, { value: "center", label: "Center" }, { value: "right", label: "Right" }], o.align, "preview")) +
    rowHtml("Value color", colorHtml("options.valueColor", o.valueColor, "#0f172a"));

  html += '<div class="cfg-subhead">' + checkHtml("options.delta.enabled", "Delta chip", o.delta.enabled, "full") + "</div>";
  if (o.delta.enabled) {
    if (!dates.length) html += '<div class="cfg-note">Add a date field to the Context shelf to enable deltas.</div>';
    html += rowHtml("Compare", pillsHtml("options.delta.comparison",
        [{ value: "pop", label: "Prior period" }, { value: "yoy", label: "Year over year" }], o.delta.comparison || "pop", "preview")) +
      rowHtml("Date field", fieldSelectHtml("options.delta.dateField", dates, o.delta.dateField)) +
      rowHtml("Period", selectHtml("options.delta.bucket", bucketOpts, o.delta.bucket));
  }
  html += '<div class="cfg-subhead">' + checkHtml("options.spark.enabled", "Inline sparkline", o.spark.enabled, "full") + "</div>";
  if (o.spark.enabled) {
    if (!dates.length) html += '<div class="cfg-note">Add a date field to the Context shelf to enable the sparkline.</div>';
    html += rowHtml("Date field", fieldSelectHtml("options.spark.dateField", dates, o.spark.dateField)) +
      rowHtml("Bucket", selectHtml("options.spark.bucket", bucketOpts, o.spark.bucket) +
        '<span class="cfg-label">Periods</span>' + numHtml("options.spark.periods", o.spark.periods || 0, { min: 0, max: 60, step: 1 })) +
      rowHtml("", checkHtml("options.spark.showArea", "Area fill", o.spark.showArea)) +
      '<div class="cfg-note">Periods = show only the last N (e.g. 12 months, 8 quarters); 0 shows everything.</div>';
  }
  return html;
}

function shapeEditorBody(sel, o) {
  var html = rowHtml("Shape", pillsHtml("options.shape",
    [{ value: "circle", label: "Circle" }, { value: "ellipse", label: "Ellipse" }, { value: "rect", label: "Rectangle" },
     { value: "line", label: "Line" }, { value: "arrow", label: "Arrow" },
     { value: "arrowUp", label: "Arrow ↗" }, { value: "arrowDown", label: "Arrow ↘" }],
    o.shape, "full"));
  var isLine = o.shape === "line" || o.shape === "arrow";
  var isDiag = o.shape === "arrowUp" || o.shape === "arrowDown";
  if (isLine) {
    html += rowHtml("End X", numHtml("options.x2", o.x2, { step: 1 })) +
      rowHtml("End Y", numHtml("options.y2", o.y2, { step: 1 })) +
      rowHtml("Color", colorHtml("options.stroke", o.stroke, "#64748b")) +
      rowHtml("Width", numHtml("options.strokeWidth", o.strokeWidth, { min: 0.5, max: 20, step: 0.5 })) +
      '<div class="cfg-note">The line runs from this layer\'s anchor(s) to the end point. With a data-driven mode, every point draws its own line to the same end — instant spider/flow lines.</div>' +
      '<div class="cfg-note">Lines and arrows draw into a shared canvas-wide layer, so they can\'t receive hover or click — Tooltip and Click action aren\'t available for this shape.</div>';
  } else if (isDiag) {
    html += rowHtml("Color", colorHtml("options.stroke", o.stroke, "#64748b")) +
      rowHtml("Width", numHtml("options.strokeWidth", o.strokeWidth, { min: 0.5, max: 20, step: 0.5 })) +
      '<div class="cfg-note">A diagonal arrow drawn corner-to-corner inside the layer box — resize the box to angle it.</div>';
  } else {
    html += rowHtml("Fill", colorHtml("options.fill", o.fill, "#3b82f6") +
        '<span class="cfg-label">Opacity</span>' +
        '<input class="cfg-range" type="range" min="0" max="1" step="0.05" data-bind="options.fillOpacity" data-cast="num" value="' + o.fillOpacity + '">') +
      rowHtml("Stroke", colorHtml("options.stroke", o.stroke, "#3b82f6") +
        '<span class="cfg-label">Width</span>' + numHtml("options.strokeWidth", o.strokeWidth, { min: 0, max: 20, step: 0.5 }));
    if (o.shape === "rect") html += rowHtml("Corner radius", numHtml("options.rounded", o.rounded, { min: 0, max: 60, step: 1 }));
    if (o.shape === "circle") html += '<div class="cfg-note">Circles stay perfectly round — the diameter is the smaller side of the box. Use Ellipse to fill the box.</div>';
  }
  return html;
}

function barEditorBody(sel, o) {
  var html = rowHtml("Style", pillsHtml("options.style",
    [{ value: "single", label: "Single" }, { value: "progress", label: "Progress" }, { value: "bullet", label: "Bullet" }],
    o.style, "full")) +
    contentMetricRow(sel, o);

  if (o.style === "progress" || o.style === "bullet") {
    html += rowHtml("Goal", pillsHtml("options.goalType",
      [{ value: "constant", label: "Constant" }, { value: "metric", label: "Metric" }], o.goalType, "full"));
    if (o.goalType === "metric") {
      html += rowHtml("Goal metric", metricSelectHtml("options.goalMetricId", o.goalMetricId));
    } else {
      html += rowHtml("Goal value", numHtml("options.goalConst", o.goalConst, { step: 1 }));
    }
  } else {
    html += '<div class="cfg-note">Single bars share one scale across all points of this layer, so lengths compare.</div>';
  }
  html += rowHtml("Show", checkHtml("options.showLabel", "Point label", o.showLabel) +
      checkHtml("options.showValue", "Value", o.showValue) +
      checkHtml("options.showPct", "% of total", o.showPct)) +
    rowHtml("Corners", checkHtml("options.rounded", "Rounded (uncheck for square)", o.rounded !== false)) +
    rowHtml("Bar color", colorHtml("options.barColor", o.barColor, palette(D.cfg).accent)) +
    rowHtml("Track color", colorHtml("options.trackColor", o.trackColor, "#f1f5f9")) +
    '<div class="cfg-note">Bar thickness follows the layer box — resize the box (corner handle or W/H) to make bars thicker or thinner.</div>';
  return html;
}

/**
 * Shared "Axes" sub-group for the Line/Area chart and Column chart editors.
 * opts.zeroStart adds the "Start Y axis at zero" toggle (Line/Area only —
 * bars are already effectively zero-anchored by the nature of the form).
 */
function axesEditorBody(o, opts) {
  opts = opts || {};
  var html = '<div class="cfg-subhead">Axes</div>' +
    rowHtml("", checkHtml("options.showXAxis", "Show X axis", o.showXAxis, "full") +
      checkHtml("options.showYAxis", "Show Y axis", o.showYAxis, "full"));
  if (opts.zeroStart) {
    html += rowHtml("", checkHtml("options.yZeroStart", "Start Y axis at zero", o.yZeroStart, "preview"));
  }
  if (o.showYAxis) {
    html += rowHtml("", checkHtml("options.showGridlines", "Show gridlines", o.showGridlines !== false, "preview")) +
      '<div class="cfg-note">Turn off gridlines to keep just the value labels, no lines running across the chart.</div>';
  }
  if (o.showXAxis || o.showYAxis) {
    html += rowHtml("Axis color", colorHtml("options.axisColor", o.axisColor, "#94a3b8")) +
      rowHtml("Axis size", numHtml("options.axisFontSize", o.axisFontSize, { min: 7, max: 16, step: 1 }));
  }
  return html;
}

function sparkEditorBody(sel, o) {
  var bucketOpts = BUCKETS.map(function (b) { return { value: b.id, label: b.label }; });
  var html = contentMetricRow(sel, o) +
    rowHtml("Date field", fieldSelectHtml("options.dateField", D.fields.dates, o.dateField, { noneLabel: "— pick a date —" })) +
    rowHtml("Bucket", selectHtml("options.bucket", bucketOpts, o.bucket) +
      '<span class="cfg-label">Periods</span>' + numHtml("options.periods", o.periods || 0, { min: 0, max: 60, step: 1 })) +
    rowHtml("Style", pillsHtml("options.lineStyle",
      [{ value: "line", label: "Line" }, { value: "area", label: "Area" }, { value: "both", label: "Line + area" }],
      o.lineStyle || "both", "preview")) +
    rowHtml("Show", checkHtml("options.showPoints", "Points", o.showPoints) +
      checkHtml("options.showLastValue", "Last value", o.showLastValue)) +
    rowHtml("Color", colorHtml("options.color", o.color, palette(D.cfg).accent)) +
    '<div class="cfg-note">Periods = show only the last N (e.g. 12 months, 8 quarters); 0 shows everything.</div>';
  if (!D.fields.dates.length) {
    html += '<div class="cfg-note">Add a date field to the <b>Context</b> shelf to feed the sparkline.</div>';
  }
  html += axesEditorBody(o, { zeroStart: true });
  return html;
}

function columnEditorBody(sel, o) {
  var bucketOpts = BUCKETS.map(function (b) { return { value: b.id, label: b.label }; });
  var html = contentMetricRow(sel, o) +
    rowHtml("Axis", pillsHtml("options.axis",
      [{ value: "date", label: "Date" }, { value: "dim", label: "Dimension" }], o.axis || "date", "full"));
  if (o.axis === "dim") {
    html += rowHtml("Dimension", fieldSelectHtml("options.dimField", D.fields.dims, o.dimField, { noneLabel: "— pick a dimension —" })) +
      rowHtml("Sort", selectHtml("options.sort",
        [{ value: "none", label: "Data order" }, { value: "desc", label: "Value ↓" }, { value: "asc", label: "Value ↑" }], o.sort || "none"));
  } else {
    html += rowHtml("Date field", fieldSelectHtml("options.dateField", D.fields.dates, o.dateField, { noneLabel: "— pick a date —" })) +
      rowHtml("Bucket", selectHtml("options.bucket", bucketOpts, o.bucket) +
        '<span class="cfg-label">Periods</span>' + numHtml("options.periods", o.periods || 0, { min: 0, max: 60, step: 1 })) +
      '<div class="cfg-note">Periods = show only the last N (e.g. 12 months, 8 quarters); 0 shows everything.</div>';
    if (!D.fields.dates.length) {
      html += '<div class="cfg-note">Add a date field to the <b>Context</b> shelf to feed the columns.</div>';
    }
  }
  html += rowHtml("Show", checkHtml("options.showValues", "Values above bars", o.showValues)) +
    rowHtml("Color", colorHtml("options.color", o.color, palette(D.cfg).accent)) +
    '<div class="cfg-note">Negative bars pick up the palette\'s bad color automatically.</div>';
  html += axesEditorBody(o, { zeroStart: false });
  return html;
}

function donutEditorBody(sel, o) {
  var dimEntries = D.fields.dims;
  var html = contentMetricRow(sel, o) +
    rowHtml("Slice by", fieldSelectHtml("options.sliceField", dimEntries, o.sliceField, { noneLabel: "— pick a dimension —" })) +
    rowHtml("Max slices", numHtml("options.maxSlices", o.maxSlices, { min: 2, max: 12, step: 1 })) +
    rowHtml("Show", checkHtml("options.groupOthers", "Group others", o.groupOthers) +
      checkHtml("options.showCenterTotal", "Center total", o.showCenterTotal)) +
    rowHtml("Legend", selectHtml("options.legend",
      [{ value: "none", label: "None" }, { value: "right", label: "Right" }, { value: "bottom", label: "Bottom" }], o.legend));
  if (!dimEntries.length) {
    html += '<div class="cfg-note">Add a dimension to the <b>Context</b> shelf to slice by (e.g. Category).</div>';
  }
  return html;
}

/* — Number format section (per-layer override of the registry) — */

function formatLayerSectionBody(sel) {
  var f = sel.format;
  var metric = metricById(D.cfg, sel.options && sel.options.metricId) || D.cfg.metrics[0] || null;
  var html = rowHtml("Format", pillsHtml("format.mode",
    [{ value: "registry", label: "Registry default" }, { value: "custom", label: "Custom" }], f.mode || "registry", "full"));

  var sample = metric ? aggregateTotal(D.cache, metric).value : null;
  if (sample === null || sample === undefined) sample = 1234.5;
  var previewTxt = metric ? layerFormatValue(sample, metric, sel) : applyPattern(sample, (f.custom || defaultCustomPattern()));
  html += rowHtml("Preview", '<span class="cfg-fmt-preview">' + esc(previewTxt) + "</span>");

  if (f.mode !== "custom") {
    html += '<div class="cfg-note">Numbers on this layer follow the metrics registry (Global Settings → Number formats). Switch to Custom to override just this layer.</div>';
    return html;
  }
  // Seed the custom pattern from the active registry pattern the first time
  if (!f.custom) f.custom = Object.assign(defaultCustomPattern(), metric ? metricPattern(metric) : {});
  var base = "format.custom.";
  html += rowHtml("Prefix", textHtml(base + "prefix", f.custom.prefix, { event: "change", refresh: "full" }) +
      '<span class="cfg-label">Suffix</span>' + textHtml(base + "suffix", f.custom.suffix, { event: "change", refresh: "full" })) +
    rowHtml("Decimals", numHtml(base + "decimals", f.custom.decimals, { min: 0, max: 6, step: 1, event: "change", refresh: "full" }) +
      checkHtml(base + "thousands", "Thousands sep", f.custom.thousands, "full") +
      checkHtml(base + "abbreviate", "Abbreviate (K/M/B)", f.custom.abbreviate, "full")) +
    rowHtml("Negatives", selectHtml(base + "negativeStyle",
      [{ value: "minus", label: "-123" }, { value: "paren", label: "(123)" }], f.custom.negativeStyle, 'data-refresh="full"'));
  return html;
}

/* — Tooltip section (all layer types) — */

function tooltipSectionBody(sel) {
  var t = sel.tooltip;
  var html = rowHtml("", checkHtml("tooltip.enabled", "Show a tooltip on hover", t.enabled, "full"));
  if (!t.enabled) {
    html += '<div class="cfg-note">A hover card in the viz showing the point value and metrics. Off by default.</div>';
    return html;
  }
  html += rowHtml("Template", textHtml("tooltip.template", t.template, { cls: "cfg-template cfg-grow", placeholder: "{Point}: {Sales}" })) +
    chipRowHtml(sel, "tooltip.template") +
    '<div class="cfg-note">Leave the template empty for an automatic tooltip (point value + this layer\'s metric). Tooltips show in the viz, not in this preview.</div>';
  return html;
}

/* — Click action section (all layer types) — */

function actionSectionBody(sel) {
  var a = sel.action;
  var html = rowHtml("", checkHtml("action.enabled", "Set a parameter on click", a.enabled, "full"));
  if (!a.enabled) {
    html += '<div class="cfg-note">Clicking this layer in the viz pushes a value into a Tableau parameter — drive other sheets, calcs, or filters from the canvas.</div>';
    return html;
  }
  if (!D.params.length) {
    html += '<div class="cfg-note">No parameters found on this worksheet. Create one in Tableau (and reference it in the sheet) first, then reopen this dialog.</div>';
    return html;
  }
  var paramOpts = [{ value: "", label: "— pick a parameter —" }];
  D.params.forEach(function (p) {
    paramOpts.push({ value: p.name, label: p.name + " (" + p.dataType + ")" });
  });
  html += rowHtml("Parameter", selectHtml("action.parameter", paramOpts, a.parameter || "", 'data-cast="nullable"')) +
    rowHtml("Send", pillsHtml("action.source",
      [{ value: "point", label: "Point value" }, { value: "metric", label: "Metric value" }, { value: "custom", label: "Custom" }],
      a.source || "point", "full"));
  if (a.source === "custom") {
    html += rowHtml("Value", textHtml("action.custom", a.custom, { cls: "cfg-template cfg-grow", placeholder: "{Point} or fixed text" })) +
      chipRowHtml(sel, "action.custom");
  } else if (a.source === "metric") {
    html += '<div class="cfg-note">Sends this layer\'s metric value for the clicked point (raw number).</div>';
  } else {
    html += '<div class="cfg-note">Sends the clicked point\'s value (e.g. the Region name).</div>';
  }
  html += '<div class="cfg-note">Clicks work in the viz, not in this preview. Make sure the parameter\'s data type matches what you send.</div>';
  return html;
}

/* — Conditional formatting section (BAN + bar) — */

function condSectionBody(sel) {
  var c = sel.cond;
  var html = rowHtml("", checkHtml("cond.enabled", "Enable conditional formatting", c.enabled, "full"));
  if (!c.enabled) {
    html += '<div class="cfg-note">Colors the ' + (sel.type === "ban" ? "BAN value" : "bar fill") + " by comparing a metric to a goal.</div>";
    return html;
  }
  html += rowHtml("Metric", metricSelectHtml("cond.metricId", c.metricId, { noneLabel: "Same as content metric" })) +
    rowHtml("Goal", pillsHtml("cond.goalType",
      [{ value: "constant", label: "Constant" }, { value: "metric", label: "Metric" }], c.goalType, "full"));
  if (c.goalType === "metric") {
    html += rowHtml("Goal metric", metricSelectHtml("cond.goalMetricId", c.goalMetricId));
  } else {
    html += rowHtml("Goal value", numHtml("cond.goalConst", c.goalConst, { step: 1 }));
  }
  html += rowHtml("Better", pillsHtml("cond.direction",
    [{ value: "higher", label: "Higher" }, { value: "lower", label: "Lower" }], c.direction, "preview"));
  if (sel.type === "ban") {
    html += rowHtml("Indicator", pillsHtml("cond.indicator",
      [{ value: "text", label: "Text color" }, { value: "dot", label: "Dot" },
       { value: "barLeft", label: "Left bar" }, { value: "barTop", label: "Top bar" },
       { value: "cell", label: "Whole cell" }], c.indicator || "text", "preview"));
  }
  html += rowHtml("Good", colorChipsHtml("cond.goodColor", c.goodColor, ["#10b981", "#22c55e", "#3b82f6", "#0f766e"])) +
    rowHtml("Bad", colorChipsHtml("cond.badColor", c.badColor, ["#ef4444", "#f97316", "#f43f5e", "#a16207"])) +
    '<div class="cfg-note">Pick the slash chip for "None" to leave that state at its default color.</div>';
  return html;
}

/* — Global settings sections — */

function renderGlobalSections(host) {
  var html = "";
  html += sectionHtml("canvas", "Canvas", canvasSectionBody(), { open: true });
  html += sectionHtml("appearance", "Appearance", appearanceSectionBody(), { open: true });
  html += sectionHtml("metrics", "Metrics registry", metricsSectionBody(), { open: false });
  html += sectionHtml("formats", "Number formats", formatsSectionBody(), { open: false });
  host.innerHTML = html;
  wireSectionToggles(host);
  wireBindings(host, D.cfg);
  wireMetricsActions(host);
  wireColorSwatches(host);
}

function canvasSectionBody() {
  var c = D.cfg.canvas;
  return rowHtml("X extent", numHtml("canvas.xMin", c.xMin, { step: 1 }) + '<span class="cfg-label">to</span>' + numHtml("canvas.xMax", c.xMax, { step: 1 })) +
    rowHtml("Y extent", numHtml("canvas.yMin", c.yMin, { step: 1 }) + '<span class="cfg-label">to</span>' + numHtml("canvas.yMax", c.yMax, { step: 1 })) +
    rowHtml("Resize", pillsHtml("canvas.aspect",
      [{ value: "stretch", label: "Stretch to fill" }, { value: "lock", label: "Lock aspect" }], c.aspect, "preview")) +
    rowHtml("Background", colorHtml("canvas.background", c.background, "#ffffff")) +
    rowHtml("Grid", checkHtml("canvas.grid.show", "Show in preview", c.grid.show) +
      '<span class="cfg-label">Step</span>' + numHtml("canvas.grid.step", c.grid.step, { min: 1, max: 50, step: 1 }) +
      checkHtml("canvas.grid.snap", "Snap", c.grid.snap, "none")) +
    rowHtml("Zoom", checkHtml("canvas.zoom.enabled", "Zoom to layers", c.zoom.enabled, "full") +
      '<span class="cfg-label">Padding %</span>' + numHtml("canvas.zoom.pad", c.zoom.pad, { min: 0, max: 40, step: 1 })) +
    rowHtml("Design size", numHtml("canvas.designW", c.designW || 960, { min: 200, max: 4000, step: 10 }) +
      '<span class="cfg-label">×</span>' + numHtml("canvas.designH", c.designH || 600, { min: 150, max: 3000, step: 10 }) +
      '<span class="cfg-label">px</span>') +
    '<div class="cfg-note">Design size is the worksheet-zone size the preview emulates — set it close to your real ' +
      'dashboard zone and the preview shows text, bars and donuts at their true relative scale.</div>' +
    '<div class="cfg-note">Zoom frames the viz around your layers instead of the full grid — untick "Include in zoom extent" ' +
      'on any layer to leave it out of the framing. Use the "Zoom preview" toggle under the canvas to see it here.</div>' +
    '<div class="cfg-note">Coordinates work like a math plot: (0,0) is bottom-left, y goes up. The grid never shows in the viz — only here.</div>';
}

function appearanceSectionBody() {
  var g = D.cfg.global;
  var cards = Object.keys(PALETTES).map(function (key) {
    var p = PALETTES[key];
    var dots = p.series.slice(0, 4).map(function (c) {
      return '<span class="cfg-pal-dot" style="background:' + c + '"></span>';
    }).join("");
    return '<button class="cfg-pal-card' + (g.palette === key ? " active" : "") +
      '" data-bind="global.palette" data-value="' + key + '" data-refresh="full">' +
      dots + '<span class="cfg-pal-name">' + p.label + "</span></button>";
  }).join("");
  return rowHtml("Palette", '<div class="cfg-pal-row">' + cards + "</div>") +
    rowHtml("Font", selectHtml("global.fontFamily",
      FONT_FAMILIES.map(function (f) { return { value: f.id, label: f.label }; }), g.fontFamily)) +
    rowHtml("Base size", numHtml("global.fontSize", g.fontSize, { min: 12, max: 18, step: 1 }) + '<span class="cfg-label">px</span>');
}

function metricsSectionBody() {
  var measures = D.fields.measures;
  var rows = D.cfg.metrics.map(function (m, i) {
    var detail = m.type === "ratio"
      ? esc(cleanFieldName(m.numeratorField || "?")) + " ÷ " + esc(cleanFieldName(m.denominatorField || "?"))
      : m.mnFilter
        ? esc(cleanFieldName(m.field || "?")) + " · " + esc(m.mnFilter)
        : esc(cleanFieldName(m.field || "?"));
    var missing = m.type === "field" && !findColumnByName(D.cache.columns, m.field);
    return '<div class="cfg-metric-row">' +
      '<span class="cfg-item-badge">' + (m.type === "ratio" ? "RATIO" : "FLD") + "</span>" +
      '<input class="cfg-input cfg-metric-label" type="text" value="' + esc(m.label) + '" data-metric-label="' + m.id + '">' +
      '<span class="cfg-metric-detail">' + detail + (missing ? ' <b class="cfg-missing">not in data</b>' : "") + "</span>" +
      (m.type === "ratio" ? '<button class="cfg-btn cfg-btn-danger cfg-btn-sm" data-del-metric="' + m.id + '">✕</button>'
                          : '<span class="cfg-metric-auto" title="Auto-managed from the Measures shelf">auto</span>') +
      "</div>";
  }).join("");

  var measOpts = measures.map(function (f) {
    return '<option value="' + esc(f.name) + '">' + esc(f.clean) + "</option>";
  }).join("");

  var suggestions = "";
  if (D.ratioSuggestions && D.ratioSuggestions.length) {
    suggestions = '<div class="cfg-subhead-sm">Suggested ratios</div>' + D.ratioSuggestions.map(function (s, i) {
      return '<div class="cfg-suggest-row">' +
        '<span>' + esc(s.label) + ' <span class="cfg-metric-detail">' + esc(cleanFieldName(s.numeratorField)) + " ÷ " + esc(cleanFieldName(s.denominatorField)) + "</span></span>" +
        '<button class="cfg-btn cfg-btn-sm" data-add-suggestion="' + i + '">Add</button>' +
        "</div>";
    }).join("");
  } else if (D.ratioSuggestions) {
    suggestions = '<div class="cfg-note">No "X (Num)" / "X (Denom)" pairs found on the Measures shelf.</div>';
  }

  return '<div class="cfg-note">Every measure on the shelf gets a metric automatically. Add ratio metrics (numerator ÷ denominator) here — they always aggregate as SUM ÷ SUM, never an average of averages.</div>' +
    rows +
    '<div class="cfg-subhead-sm">Add a ratio metric</div>' +
    '<div class="cfg-metric-add">' +
      '<input class="cfg-input" type="text" id="cfg-ratio-label" placeholder="Label (e.g. Margin %)">' +
      '<select class="cfg-select" id="cfg-ratio-num"><option value="">Numerator…</option>' + measOpts + "</select>" +
      '<select class="cfg-select" id="cfg-ratio-den"><option value="">Denominator…</option>' + measOpts + "</select>" +
      '<button class="cfg-btn" id="cfg-add-ratio">Add</button>' +
    "</div>" +
    '<div class="cfg-note cfg-error" id="cfg-ratio-error" style="display:none">Pick a numerator and a denominator.</div>' +
    '<div class="cfg-row"><button class="cfg-btn cfg-btn-ghost" id="cfg-detect-ratios">Detect ratio pairs</button></div>' +
    suggestions;
}

function formatsSectionBody() {
  var rows = D.cfg.metrics.map(function (m, i) {
    var sample = aggregateTotal(D.cache, m).value;
    if (sample === null && m.type !== "ratio") sample = 1234.5;
    if (sample === null) sample = 0.1234;
    var previewTxt = formatMetricValue(sample, m);
    var isCustom = m.format && m.format.mode === "custom";
    var html = '<div class="cfg-fmt-row">' +
      '<span class="cfg-fmt-name">' + esc(m.label) + "</span>" +
      '<select class="cfg-select cfg-fmt-mode" data-fmt-mode="' + m.id + '">' +
        '<option value="auto"' + (isCustom ? "" : " selected") + ">Auto (from Tableau)</option>" +
        '<option value="custom"' + (isCustom ? " selected" : "") + ">Custom</option>" +
      "</select>" +
      '<span class="cfg-fmt-preview">' + esc(previewTxt) + "</span>" +
    "</div>";
    if (isCustom) {
      var cp = m.format.custom || defaultCustomPattern();
      var base = "metrics." + i + ".format.custom.";
      html += '<div class="cfg-fmt-custom">' +
        rowHtml("Prefix", textHtml(base + "prefix", cp.prefix, { event: "change", refresh: "full" }) +
          '<span class="cfg-label">Suffix</span>' + textHtml(base + "suffix", cp.suffix, { event: "change", refresh: "full" })) +
        rowHtml("Decimals", numHtml(base + "decimals", cp.decimals, { min: 0, max: 6, step: 1, event: "change", refresh: "full" }) +
          checkHtml(base + "thousands", "Thousands sep", cp.thousands, "full") +
          checkHtml(base + "abbreviate", "Abbreviate (K/M/B)", cp.abbreviate, "full")) +
        rowHtml("Negatives", selectHtml(base + "negativeStyle",
          [{ value: "minus", label: "-123" }, { value: "paren", label: "(123)" }], cp.negativeStyle, 'data-refresh="full"')) +
      "</div>";
    }
    return html;
  }).join("");
  return '<div class="cfg-note">Auto mode copies each field\'s own Tableau format (currency, percent, decimals) from live samples — re-aggregated values keep their native look. Ratios without a format default to percent, 1 decimal.</div>' + rows;
}

function wireMetricsActions(host) {
  $all("[data-metric-label]", host).forEach(function (input) {
    input.addEventListener("change", function () {
      var m = metricById(D.cfg, input.getAttribute("data-metric-label"));
      if (m && input.value.trim()) { m.label = input.value.trim(); renderDialog(); }
    });
  });
  $all("[data-del-metric]", host).forEach(function (btn) {
    btn.addEventListener("click", function () {
      var id = btn.getAttribute("data-del-metric");
      D.cfg.metrics = D.cfg.metrics.filter(function (m) { return m.id !== id; });
      renderDialog();
    });
  });
  var add = $("#cfg-add-ratio", host);
  if (add) add.addEventListener("click", function () {
    var label = $("#cfg-ratio-label", host).value.trim();
    var num = $("#cfg-ratio-num", host).value;
    var den = $("#cfg-ratio-den", host).value;
    var errEl = $("#cfg-ratio-error", host);
    if (!num || !den) { if (errEl) errEl.style.display = "block"; return; }
    if (errEl) errEl.style.display = "none";
    if (!label) label = cleanFieldName(num) + " ÷ " + cleanFieldName(den);
    D.cfg.metrics.push({ id: uid("mr"), label: label, type: "ratio", numeratorField: num, denominatorField: den, format: defaultFormat() });
    renderDialog();
  });
  var detect = $("#cfg-detect-ratios", host);
  if (detect) detect.addEventListener("click", function () {
    var names = D.fields.measures.map(function (f) { return f.name; });
    D.ratioSuggestions = suggestRatioMetrics(names, D.cfg.metrics);
    renderSections();
  });
  $all("[data-add-suggestion]", host).forEach(function (btn) {
    btn.addEventListener("click", function () {
      var s = D.ratioSuggestions[parseInt(btn.getAttribute("data-add-suggestion"), 10)];
      if (!s) return;
      D.cfg.metrics.push({ id: uid("mr"), label: s.label, type: "ratio", numeratorField: s.numeratorField, denominatorField: s.denominatorField, format: defaultFormat() });
      D.ratioSuggestions = null;
      renderDialog();
    });
  });
  $all("[data-fmt-mode]", host).forEach(function (sel) {
    sel.addEventListener("change", function () {
      var m = metricById(D.cfg, sel.getAttribute("data-fmt-mode"));
      if (!m) return;
      m.format = m.format || defaultFormat();
      m.format.mode = sel.value;
      if (sel.value === "custom" && !m.format.custom) {
        // Start the custom pattern from whatever Auto inferred
        m.format.custom = Object.assign(defaultCustomPattern(), m.format.inferred || {});
      }
      renderSections();
      renderPreview();
    });
  });
}

/* ─── Boot ───────────────────────────────────────────────── */

if (typeof tableau === "undefined" || !tableau.extensions) {
  root.innerHTML = '<div class="ml-error">Tableau Extensions API failed to load.</div>';
  throw new Error("tableau.extensions unavailable");
}

var isDialog = new URLSearchParams(window.location.search).get("dialog") === "1";

if (isDialog) {
  document.body.classList.add("ml-dialog-mode");
  tableau.extensions.initializeDialogAsync()
    .then(function () { return buildDialog(); })
    .catch(function (err) {
      root.innerHTML = '<div class="ml-error">Could not open settings: ' + esc(err && err.message ? err.message : err) + "</div>";
      console.error(err);
    });
} else {
  root.innerHTML = '<div class="ml-loading">Loading…</div>';
  tableau.extensions.initializeAsync({ configure: openConfigDialog })
    .then(initViz)
    .catch(showError);
}

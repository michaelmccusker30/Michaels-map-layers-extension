/**
 * Tableau Extensions API stub for Mark Layers local dev (HTTP preview).
 *
 * Implements the same method signatures as the real API so main.js
 * runs identically in dev (browser) and in Tableau Desktop (HTTPS).
 *
 * Key shapes matched:
 *   getVisualSpecificationAsync  → marksSpecifications[n].encodings[] — multiple entries per shelf id
 *   getSummaryDataReaderAsync    → paged reader with pageCount + getPageAsync
 *   initializeDialogAsync        → for the ?dialog=1 settings page
 *   settings.addEventListener    → fires SettingsChanged after saveAsync
 */
(function () {
  "use strict";

  // ── Seeded RNG for reproducible mock data ────────────────────
  function seededRng(seed) {
    return function () { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
  }
  var rand = seededRng(42);

  // ── Superstore-style mock data (240 rows at order grain) ─────
  var REGIONS    = ["East", "West", "Central", "South"];
  var CATEGORIES = ["Furniture", "Technology", "Office Supplies"];
  var SEGMENTS   = ["Consumer", "Corporate", "Home Office"];

  // Per-region coordinates for testing the "From fields" placement mode.
  // AVG per region gives clean canvas positions.
  var REGION_XY = {
    "East":    { x: 75, y: 70 },
    "West":    { x: 20, y: 65 },
    "Central": { x: 48, y: 55 },
    "South":   { x: 60, y: 25 },
  };

  function pick(arr) { return arr[Math.floor(rand() * arr.length)]; }
  function rInt(min, max) { return min + Math.floor(rand() * (max - min + 1)); }
  function rFloat(min, max) { return min + rand() * (max - min); }

  var rawRows = [];
  for (var i = 0; i < 240; i++) {
    var region = pick(REGIONS);
    var cat    = pick(CATEGORIES);
    var seg    = pick(SEGMENTS);
    var sales  = Math.round(rFloat(50, 5000) * 100) / 100;
    var margin = rFloat(-0.15, 0.45);
    var profit = Math.round(sales * margin * 100) / 100;
    var qty    = rInt(1, 20);
    var goal   = Math.round(sales * rFloat(0.8, 1.3));
    var yr     = rInt(2023, 2025);
    var mo     = rInt(1, 12);
    var dy     = rInt(1, 28);
    var orderDate = new Date(yr, mo - 1, dy);

    rawRows.push({
      region: region, category: cat, segment: seg,
      sales: sales, profit: profit, quantity: qty, goal: goal,
      x: REGION_XY[region].x + rFloat(-0.001, 0.001),
      y: REGION_XY[region].y + rFloat(-0.001, 0.001),
      orderDate: orderDate,
    });
  }

  // ?mv=1 → emulate Tableau's combined [Measure Names]/[Measure Values] pills:
  // one numeric column carries every measure, told apart by Measure Names,
  // with each row's formattedValue keeping that measure's own native format.
  var MV_MODE = /[?&]mv=1/.test(window.location.search);

  // Columns must match fieldName exactly (no aggregation wrapper for dimensions;
  // measures get SUM()/AVG() wrapper to match how Tableau returns them in the real API)
  var COLUMNS = [
    { index: 0, fieldName: "Region",         dataType: "string" },
    { index: 1, fieldName: "Category",       dataType: "string" },
    { index: 2, fieldName: "Segment",        dataType: "string" },
    { index: 3, fieldName: "SUM(Sales)",     dataType: "float"  },
    { index: 4, fieldName: "SUM(Profit)",    dataType: "float"  },
    { index: 5, fieldName: "SUM(Quantity)",  dataType: "int"    },
    { index: 6, fieldName: "SUM(Goal)",      dataType: "float"  },
    { index: 7, fieldName: "AVG(X Coord)",   dataType: "float"  },
    { index: 8, fieldName: "AVG(Y Coord)",   dataType: "float"  },
    { index: 9, fieldName: "Order Date",     dataType: "date"   },
  ];

  function money(v) {
    var neg = v < 0;
    var s = "$" + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
    return neg ? "(" + s + ")" : s;
  }

  var MV_COLUMNS = [
    { index: 0, fieldName: "Region",         dataType: "string" },
    { index: 1, fieldName: "Category",       dataType: "string" },
    { index: 2, fieldName: "Measure Names",  dataType: "string" },
    { index: 3, fieldName: "Order Date",     dataType: "date"   },
    { index: 4, fieldName: "Measure Values", dataType: "float"  },
  ];

  function makeRows() {
    if (MV_MODE) {
      var out = [];
      rawRows.forEach(function (r) {
        var dims = [
          { nativeValue: r.region,    formattedValue: r.region },
          { nativeValue: r.category,  formattedValue: r.category },
        ];
        var dateCell = { nativeValue: r.orderDate, formattedValue: r.orderDate.toLocaleDateString() };
        out.push(dims.concat([{ nativeValue: "Sales", formattedValue: "Sales" }, dateCell,
          { nativeValue: r.sales, formattedValue: money(r.sales) }]));
        out.push(dims.concat([{ nativeValue: "Quantity", formattedValue: "Quantity" }, dateCell,
          { nativeValue: r.quantity, formattedValue: String(r.quantity) }]));
      });
      return out;
    }
    return rawRows.map(function (r) {
      return [
        { nativeValue: r.region,    formattedValue: r.region    },
        { nativeValue: r.category,  formattedValue: r.category  },
        { nativeValue: r.segment,   formattedValue: r.segment   },
        { nativeValue: r.sales,     formattedValue: money(r.sales)  },
        { nativeValue: r.profit,    formattedValue: money(r.profit) },
        { nativeValue: r.quantity,  formattedValue: String(r.quantity) },
        { nativeValue: r.goal,      formattedValue: money(r.goal) },
        { nativeValue: r.x,         formattedValue: r.x.toFixed(1) },
        { nativeValue: r.y,         formattedValue: r.y.toFixed(1) },
        { nativeValue: r.orderDate, formattedValue: r.orderDate.toLocaleDateString() },
      ];
    });
  }

  // ── Paged reader ─────────────────────────────────────────────
  function makePagesReader() {
    var PAGE_SIZE = 500;
    var all = makeRows();
    var pages = [];
    for (var i = 0; i < all.length; i += PAGE_SIZE) {
      pages.push(all.slice(i, i + PAGE_SIZE));
    }
    if (pages.length === 0) pages.push([]);
    var cols = MV_MODE ? MV_COLUMNS : COLUMNS;
    return {
      pageCount: pages.length,
      getPageAsync: function (p) {
        return Promise.resolve({ columns: cols, data: pages[p] || [] });
      },
      releaseAsync: function () { return Promise.resolve(); },
    };
  }

  // ── Settings store ───────────────────────────────────────────
  var _s  = {};  // settings store
  var _ls = [];  // listeners

  var _settingsObj = {
    get:    function (k)    { return _s[k]; },
    set:    function (k, v) { _s[k] = v; },
    getAll: function ()     { return Object.assign({}, _s); },
    saveAsync: function () {
      console.log("[Dev] Settings saved:", Object.keys(_s));
      _ls.forEach(function (fn) { fn(); });
      // Cross-window sync for dialog popup → main window
      if (window.opener && window.opener !== window) {
        try {
          var openerSettings = window.opener.tableau.extensions.settings;
          Object.keys(_s).forEach(function (k) { openerSettings._rawStore[k] = _s[k]; });
          openerSettings._listeners.forEach(function (fn) { fn(); });
        } catch (e) { console.warn("[Dev] Cross-window sync failed:", e); }
      }
      return Promise.resolve();
    },
    addEventListener: function (eventType, handler) {
      if (eventType === "settingsChanged") _ls.push(handler);
    },
    // Expose for cross-window sync
    _rawStore: _s,
    _listeners: _ls,
  };

  // ── Encoding spec (multi-field shelves) ──────────────────────
  // Each entry in encodings[] has { id, field: { name } }.
  // Multiple fields on the same shelf → multiple entries with the same id.
  var ENCODINGS = MV_MODE ? [
    { id: "points",   field: { name: "Region" } },
    { id: "measures", field: { name: "Measure Values" } },
    { id: "context",  field: { name: "Measure Names" } },
    { id: "context",  field: { name: "Category" } },
    { id: "context",  field: { name: "Order Date" } },
  ] : [
    { id: "points",   field: { name: "Region" } },
    { id: "measures", field: { name: "SUM(Sales)" } },
    { id: "measures", field: { name: "SUM(Profit)" } },
    { id: "measures", field: { name: "SUM(Quantity)" } },
    { id: "measures", field: { name: "SUM(Goal)" } },
    { id: "measures", field: { name: "AVG(X Coord)" } },
    { id: "measures", field: { name: "AVG(Y Coord)" } },
    { id: "context",  field: { name: "Category" } },
    { id: "context",  field: { name: "Order Date" } },
  ];

  // ── tableau global ───────────────────────────────────────────
  window.tableau = {
    extensions: {
      initializeAsync: function (opts) {
        console.log("[Dev] initializeAsync");
        return Promise.resolve();
      },

      initializeDialogAsync: function () {
        console.log("[Dev] initializeDialogAsync (dialog mode)");
        // In dialog mode, sync settings from the opener window so the dialog
        // sees whatever was saved previously.
        if (window.opener && window.opener !== window) {
          try {
            var openerStore = window.opener.tableau.extensions.settings._rawStore;
            Object.keys(openerStore).forEach(function (k) { _s[k] = openerStore[k]; });
          } catch (e) { console.warn("[Dev] Could not sync settings from opener:", e); }
        }
        return Promise.resolve();
      },

      worksheetContent: {
        worksheet: {
          name: "Mark Layers Dev",

          getVisualSpecificationAsync: function () {
            return Promise.resolve({
              activeMarksSpecificationIndex: 0,
              marksSpecifications: [{ encodings: ENCODINGS }],
            });
          },

          getSummaryDataReaderAsync: function (_n, _opts) {
            return Promise.resolve(makePagesReader());
          },

          getParametersAsync: function () {
            function mockParam(name, dataType) {
              return {
                name: name,
                dataType: dataType,
                changeValueAsync: function (value) {
                  console.log("[Dev] Parameter set:", name, "=", value);
                  window.__lastParamSet = { name: name, value: value };
                  return Promise.resolve();
                },
              };
            }
            return Promise.resolve([
              mockParam("Selected Region", "string"),
              mockParam("Sales Target", "float"),
            ]);
          },

          addEventListener: function (eventType, handler) {
            console.log("[Dev] worksheet.addEventListener:", eventType, "(no-op)");
          },
        },
      },

      settings: _settingsObj,

      ui: {
        displayDialogAsync: function (url, payload, opts) {
          var w = (opts && opts.width)  || 960;
          var h = (opts && opts.height) || 760;
          var popup = window.open(url, "marklayers-settings", "width=" + w + ",height=" + h);
          // Resolve when the popup window closes so the main window's .then() fires.
          return new Promise(function (resolve) {
            var poll = setInterval(function () {
              if (!popup || popup.closed) {
                clearInterval(poll);
                resolve();
              }
            }, 300);
          });
        },
        closeDialog: function (payload) {
          console.log("[Dev] closeDialog:", payload);
          window.close();
        },
      },
    },

    TableauEventType: {
      SummaryDataChanged: "summaryDataChanged",
      FilterChanged:      "filterChanged",
      SettingsChanged:    "settingsChanged",
    },

    DialogStyle: { Modal: "modal" },
    ErrorCodes:  { DialogClosedByUser: "DialogClosedByUser" },
  };
})();

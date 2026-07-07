# Michael's Map Layers Extension — Tableau Viz Extension

A layered freeform canvas for Tableau. The classic "map layers for non-map purposes" technique —
`MAKEPOINT(y, x)` on a blank map, layer upon layer — without the lat/longs, background-map washing,
or calc gymnastics. Plot points with regular x,y coordinates, then attach content at each point:
text, BANs, shapes, bars, sparklines, donuts.

## How it works

- **Canvas** — a virtual coordinate space (default 0–100 × 0–100, y-up like a math plot).
  Stretches to fill the worksheet zone, or locks its aspect ratio.
- **Layers** — ordered bottom → top (z-order). Each layer has a *placement* and a *content type*.
- **Placement modes**
  - **Manual** — one anchor you drag or type coordinates for.
  - **Auto layout** — bind a Points field; one anchor per unique value, arranged in a
    grid / row / column with spacing controls. Drag any point to move the whole arrangement.
  - **Per value** — one anchor per unique value, each dragged/typed individually.
    Unplaced values fall back to auto-layout slots.
  - **From fields** — X and Y come from measures (average row value per point; ratios SUM÷SUM).
    The MAKEPOINT workflow, no map required.
- **Content types** — Text (with `{Field}` tokens), BAN/KPI (delta chip + inline sparkline),
  Shape/Line/Arrow, Bar (single / progress / bullet), Sparkline, Donut.
- **Data-driven layers** repeat their content once per point value — instant small multiples,
  each instance fed by that value's slice of the data.
- **Metrics registry** — every measure on the shelf becomes a metric automatically; add ratio
  metrics (numerator ÷ denominator) that always aggregate as SUM÷SUM.
- **Number formats** — inferred from each field's own Tableau formatting (currency, percent,
  decimals, negatives), with a Custom override and live preview.

## Marks card shelves

| Shelf | What to put there |
|---|---|
| **Points** | Dimension(s) whose unique values become points (e.g. Region, KPI Name) |
| **Measures** | All measures your content needs (values, goals, x/y coordinate fields) |
| **Context** | Date fields (sparklines, deltas) and extra dimensions (donut slices) |

## Development

```bash
npm install
npm start          # HTTP dev preview on http://localhost:3005 (browser, stubbed data)
npm run tableau    # HTTPS on https://localhost:3004 (for Tableau Desktop)
```

`npm run tableau` needs a local HTTPS certificate (Tableau Desktop requires extensions to be
served over HTTPS, even locally). Generate one with [mkcert](https://github.com/FiloSottile/mkcert):

```bash
brew install mkcert
mkcert -install
mkcert localhost
```

This creates `localhost.pem` and `localhost-key.pem` in the project root, which `server-tableau.js`
looks for by default. They're gitignored, so each clone generates its own.

The two servers use different ports so they can run at the same time. Note the protocols:
`npm run tableau` serves **https only** — `http://localhost:3004` will show nothing. And opening
`https://localhost:3004` in a plain browser just says "Loading…" forever, because it loads the
real Extensions API, which only initializes inside Tableau. For browser testing always use the
HTTP preview on 3005 (it swaps in the stub with mock data).

- Load `mark-layers.trex` in Tableau Desktop (worksheet → Marks card → Add Extension).
- HTML/JS/CSS edits → right-click the viz → **Reload**. Any `.trex` change → remove and re-add.
- The HTTP preview uses `public/src/dev/tableauStub.js` (Superstore-style mock data) so the
  full viz + config dialog run in a plain browser.

## Hosting (Vercel)

`vercel.json` is already set for a static deployment (`framework: null`, `buildCommand: null`,
`outputDirectory: "public"`, iframe headers). There are three manifests, one per environment:

- `mark-layers.trex` — `localhost` (local dev)
- `mark-layers.hosted.trex` — the `*.vercel.app` domain (works everywhere, including for
  orgs that block a newer custom domain)
- `mark-layers.production.trex` — `map-layers.extensions.michael-mccusker.com` (the one
  linked from my portfolio)

**Before each deploy**, sync two files into `public/` from their root counterparts:
- `public/mark-layers.trex` ← `mark-layers.production.trex` (custom domain)
- `public/mark-layers.hosted.trex` ← `mark-layers.hosted.trex` (Vercel domain)

Vercel serves one `public/` folder at *both* domains, so each file must point at itself, not at
the other domain. That's the only way the Vercel-domain download is a genuine fallback: an org
blocking the custom domain still needs a manifest whose `source-location` points at `*.vercel.app`,
not one that's merely reachable there but still tries to load the blocked domain. The root
`mark-layers.trex` stays pointed at `localhost` for local dev, untouched by any of this.

## Files

```
public/index.html            single page: viz mode + config dialog (?dialog=1)
public/src/main.js           everything — engine, renderers, dialog
public/src/dev/tableauStub.js  Extensions API stub for browser dev
public/styles/marklayers.css
mark-layers.trex             localhost manifest (dev)
mark-layers.hosted.trex      Vercel-domain manifest
mark-layers.production.trex  custom-domain manifest
server.js / server-tableau.js  HTTP dev / HTTPS Tableau servers (port 3004)
```

/* =====================================================================
   Data Dashboard shell + category registry  (served as data.html)

   Design goal: adding a new data category = appending one object to the
   CATEGORIES array below. The shell handles tabs, KPI strips, chart
   rendering, recession shading, country toggles, range sliders/presets,
   technical-detail disclosure, deep-link hashes, and GA4 events.

   Data arrays are loaded (as globals) by the <script> tags in the HTML:
     - SP_DATA, SP_DATA_CA                         (unemployment benchmarks)
     - BE_DATES/PAYROLL_GROWTH/BE_LR/BE_SR (+ _CA)  (breakeven payrolls)
     - LFT_DATES, LFT_LF_ACTUAL/TREND/PROJ, LFT_LFPR_ACTUAL/TREND/PROJ
     - UF_DATES, UF_URATE, UF_USS, UF_INFLOW, UF_OUTFLOW, UF_DELTA_EU/NEU,
       UF_F_UE/UNE                                  (unemployment flows)
   ===================================================================== */
(function () {
"use strict";

/* ---------- Shared style constants (mirror styles.css / data.html) ---- */
var COL = {
    navy:   '#2c5aa0',
    dark:   '#1a2332',
    teal:   '#00837E',
    red:    '#B63B36',
    gray:   '#888888',
    gold:   '#c8850a',
    salmon: '#DA6B5C',   // counterfactual line (distinct from teal actual; not a standalone gender mapping)
    text:   '#333333'
};
var FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

/* Recession bands (peak->trough). US = NBER; CA = common dating. */
var RECESSIONS = {
    US: [
        ['1969-12-01','1970-11-01'], ['1973-11-01','1975-03-01'],
        ['1980-01-01','1980-07-01'], ['1981-07-01','1982-11-01'],
        ['1990-07-01','1991-03-01'], ['2001-03-01','2001-11-01'],
        ['2007-12-01','2009-06-01'], ['2020-02-01','2020-04-01']
    ],
    CA: [
        ['1981-06-01','1982-10-01'], ['1990-04-01','1992-04-01'],
        ['2008-10-01','2009-05-01'], ['2020-02-01','2020-04-01']
    ]
};

/* ---------- Small helpers --------------------------------------------- */
function lastNonNull(arr) {
    for (var i = arr.length - 1; i >= 0; i--) {
        if (arr[i] !== null && arr[i] !== undefined && !isNaN(arr[i])) return arr[i];
    }
    return null;
}
function lastNonNullDate(dates, arr) {
    for (var i = arr.length - 1; i >= 0; i--) {
        if (arr[i] !== null && arr[i] !== undefined && !isNaN(arr[i])) return dates[i];
    }
    return null;
}
function col(dataRows, idx) { return dataRows.map(function (r) { return r[idx]; }); }
function fmtMonthYear(s) {
    var d = new Date(s);
    return d.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' }) + ' ' + d.getUTCFullYear();
}
function fmtShortMY(s) {
    var d = new Date(s);
    return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
}
function fmtQuarter(s) {
    var d = new Date(s);
    return d.getUTCFullYear() + ':Q' + (Math.floor(d.getUTCMonth() / 3) + 1);
}
function slug(s) { return s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }
function ga(name, params) { if (typeof gtag === 'function') gtag('event', name, params); }
/* Unique DOM-id prefix per chart. Uses slug() (keeps digits + hyphens) so ids
   that differ only by digits/case/separators do NOT collapse together. */
function chartPrefix(cat, chartSpec) { return slug(cat.id) + '__' + chartSpec.id; }
/* True only if every global name in `requires` is defined. Data files declare
   their series with top-level `const`, which are global-lexical (not on window),
   so we probe with `typeof` via eval (never throws, even for undeclared names). */
function hasData(cat) {
    if (!cat.requires) return true;
    for (var i = 0; i < cat.requires.length; i++) {
        try { if (eval('typeof ' + cat.requires[i]) === 'undefined') return false; }
        catch (e) { return false; }
    }
    return true;
}
// True on phone-width viewports; used to shrink canvas-drawn chart elements
// (legend, axis ticks) that CSS media queries can't reach.
function isMobile() { return typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(max-width: 600px)').matches; }

function pct1(v) { return (v === null || v === undefined || isNaN(v)) ? '—' : v.toFixed(1) + '%'; }
function kfmt(v) { return (v === null || v === undefined || isNaN(v)) ? '—' : Math.round(v) + 'K'; }

/* ---------- Demographic composition: browser-side counterfactual --------
   Everything is recomputed in the browser from the 10 sex x age cells (globals
   CELL_SHARE_{sex}_{age} / CELL_LFPR_{sex}_{age}, aligned to CELL_DATES). The
   aggregate participation rate is the exact un-normalized share-weighted sum of
   the cell rates, LFPR_t = sum_j w_j(t)*L_j(t); freezing the weights at a base
   year t0 gives the composition-constant counterfactual cf_t = sum_j w_j(t0)*L_j(t).
   Three "breakdowns" choose which composition dimension is frozen: the AGE
   marginal (sexes summed), the SEX marginal (ages summed), or the full AGE x SEX
   cells. The "actual" series is identical across breakdowns; only what the
   counterfactual holds fixed differs. */

var SEXES = ['M', 'F'];
var AGE_KEYS = ['16_24', '25_34', '35_44', '45_54', '55_pl'];
var AGE_TEXT = { '16_24': '16–24', '25_34': '25–34', '35_44': '35–44', '45_54': '45–54', '55_pl': '55+' };
var SEX_TEXT = { 'M': 'Men', 'F': 'Women' };

// Group colors. Age: single blue ramp deepening with age (mirrors the notes'
// DEMADJ_AGE_COLORS). Sex: teal (men) / amber (women), the site gender convention.
// Age x sex: men in a blue ramp, women in a gold->salmon ramp (mirrors DEMADJ_COLORS).
// The lightest ramp members are darkened off pure-pale so they clear WCAG non-text
// contrast as 2px lines on white (the youngest cohorts are exactly what readers track).
var AGE_RAMP = { '16_24': '#8fb0d0', '25_34': '#5f86b4', '35_44': '#4B5D77', '45_54': '#2f3f59', '55_pl': '#16263d' };
var SEX_RAMP = { 'M': '#00837E', 'F': '#c8850a' };
var CELL_RAMP = {
    'M_16_24': '#8fb0d0', 'M_25_34': '#6d88ab', 'M_35_44': '#5a7596', 'M_45_54': '#3c5578', 'M_55_pl': '#2C3143',
    'F_16_24': '#e8c06a', 'F_25_34': '#f0b921', 'F_35_44': '#e79a4d', 'F_45_54': '#da6b5c', 'F_55_pl': '#a84334'
};

// Human wording for the frozen dimension, used in labels/KPIs/sources.
var BREAKDOWN_NOUN = { age: 'age', sex: 'sex', agesex: 'age and sex' };

// The ordered groups for a breakdown: [{key, label, color}].
function groupsFor(breakdown) {
    if (breakdown === 'sex') {
        return SEXES.map(function (s) { return { key: s, label: SEX_TEXT[s], color: SEX_RAMP[s] }; });
    }
    if (breakdown === 'agesex') {
        var out = [];
        SEXES.forEach(function (s) {
            AGE_KEYS.forEach(function (a) {
                var g = s + '_' + a;
                out.push({ key: g, label: SEX_TEXT[s] + ' ' + AGE_TEXT[a], color: CELL_RAMP[g] });
            });
        });
        return out;
    }
    // default: age
    return AGE_KEYS.map(function (a) { return { key: a, label: AGE_TEXT[a], color: AGE_RAMP[a] }; });
}

// Read the 10 raw cell arrays from the globals into share/lfpr dicts keyed by
// 'M_16_24' etc. Lazily cached (the globals never change).
var _cells = null;
function cellData() {
    if (_cells) return _cells;
    var share = {}, lfpr = {};
    SEXES.forEach(function (s) {
        AGE_KEYS.forEach(function (a) {
            var g = s + '_' + a;
            share[g] = eval('CELL_SHARE_' + g);
            lfpr[g] = eval('CELL_LFPR_' + g);
        });
    });
    _cells = { share: share, lfpr: lfpr, n: CELL_DATES.length };
    return _cells;
}

/* Recompute the composition-constant counterfactual for a BREAKDOWN and a base
   YEAR (uses the first month whose year matches, i.e. January when present).
   Returns, aligned to CELL_DATES: the group weights `w` (frozen dimension's
   marginal share) and rates `L`, the `actual`/`cf`/`effect` aggregate series, and
   the per-group `contrib` = (w_g(t) - w_g(t0))*L_g(t) (sums exactly to effect).
   Pure function of the globals + (breakdown, year), so results are memoized. */
var _demoCache = {};
function demoCompute(breakdown, year) {
    var ck = breakdown + '|' + year;
    if (_demoCache[ck]) return _demoCache[ck];
    var cells = cellData();
    var n = cells.n;
    var groups = groupsFor(breakdown);

    // Base index: first month whose year matches (CELL_DATES are 'YYYY-MM' strings).
    var t0 = 0;
    for (var k = 0; k < n; k++) { if (CELL_DATES[k].slice(0, 4) === String(year)) { t0 = k; break; } }

    // Which raw cells feed each group (sum over the collapsed dimension).
    function cellsOf(gkey) {
        if (breakdown === 'sex') return AGE_KEYS.map(function (a) { return gkey + '_' + a; });
        if (breakdown === 'agesex') return [gkey];
        return SEXES.map(function (s) { return s + '_' + gkey; }); // age
    }

    // Per-group weight w_g(t) = sum of member cell shares; rate L_g(t) = the
    // share-weighted mean of member cell rates (= that cell's own rate for agesex).
    var w = {}, L = {};
    groups.forEach(function (grp) {
        var mem = cellsOf(grp.key);
        var wg = new Array(n), Lg = new Array(n);
        for (var t = 0; t < n; t++) {
            var sw = 0, swl = 0;
            for (var m = 0; m < mem.length; m++) {
                var c = mem[m];
                sw += cells.share[c][t];
                swl += cells.share[c][t] * cells.lfpr[c][t];
            }
            wg[t] = sw;
            Lg[t] = sw !== 0 ? swl / sw : null;
        }
        w[grp.key] = wg; L[grp.key] = Lg;
    });

    // Base-period aggregate rate LFPR_{t0}; the growth denominator and the reference
    // rate for the relative-share framing. (Equals actual[t0] once computed below.)
    var lfBase = 0;
    for (var gb = 0; gb < groups.length; gb++) { var kb = groups[gb].key; lfBase += w[kb][t0] * L[kb][t0]; }

    // Composition-constant counterfactual (existing) PLUS the full change-since-base
    // decomposition (new). For each group and month:
    //   share    = (w(t) - w(t0)) * L(t)              composition term (== contrib)
    //   rate     = w(t0) * (L(t) - L(t0))             behavioral term (base-weighted)
    //   gtot     = w(t)*L(t) - w(t0)*L(t0)            total group contribution (share+rate)
    //   relshare = (w(t) - w(t0)) * (L(t) - lfBase)   composition re-centered on LFPR_{t0}
    //   relcontrib = relshare + rate                  group total under the relative framing
    // sum_j gtot == actual - actual(t0); sum_j share == effect; sum_j relshare == sum_j share
    // (the reference terms (w(t)-w(t0))*lfBase cancel when the group shares sum to the same
    // value at t and t0 — guarded below).
    var actual = new Array(n), cf = new Array(n), effect = new Array(n);
    var contrib = {}, rate = {}, gtot = {}, relshare = {}, relcontrib = {};
    groups.forEach(function (grp) {
        contrib[grp.key] = new Array(n); rate[grp.key] = new Array(n);
        gtot[grp.key] = new Array(n); relshare[grp.key] = new Array(n);
        relcontrib[grp.key] = new Array(n);
    });
    for (var t = 0; t < n; t++) {
        var a = 0, c = 0;
        for (var gi = 0; gi < groups.length; gi++) {
            var key = groups[gi].key;
            a += w[key][t] * L[key][t];
            c += w[key][t0] * L[key][t];
            var sh = (w[key][t] - w[key][t0]) * L[key][t];
            var rt = w[key][t0] * (L[key][t] - L[key][t0]);
            var rs = (w[key][t] - w[key][t0]) * (L[key][t] - lfBase);
            contrib[key][t] = sh;
            rate[key][t] = rt;
            gtot[key][t] = w[key][t] * L[key][t] - w[key][t0] * L[key][t0];
            relshare[key][t] = rs;
            relcontrib[key][t] = rs + rt;
        }
        actual[t] = a; cf[t] = c; effect[t] = a - c;
    }

    // Relative-variant invariant guard (mirrors _shiftshare_core in lfp_series.py):
    // the reference terms cancel in the aggregate only when the endpoint's group-share
    // sum equals the base's. The sums are ~1 but dip to ~0.995 in 1983-89, so warn if
    // the current endpoint deviates from the base — the "aggregate unchanged" reading
    // of the relative framing would no longer hold.
    // Threshold 1e-4 separates a genuine break (the 1983-89 dip to ~0.995, a ~5e-3
    // deviation → ~0.3 pp residual) from the ~2e-6 rounding noise in the shipped
    // 6-decimal cell shares, which is immaterial.
    var i = n - 1, sSumEnd = 0, sSumBase = 0;
    for (var gg = 0; gg < groups.length; gg++) { var kg = groups[gg].key; sSumEnd += w[kg][i]; sSumBase += w[kg][t0]; }
    if (Math.abs(sSumEnd - sSumBase) > 1e-4 && typeof console !== 'undefined') {
        console.warn('demoCompute(' + breakdown + ',' + year + '): share-sum base ' +
            sSumBase.toFixed(6) + ' vs endpoint ' + sSumEnd.toFixed(6) +
            '; relative-framing reference term does not fully cancel (~' +
            ((sSumEnd - sSumBase) * lfBase).toFixed(3) + ' pp aggregate residual).');
    }

    var out = { n: n, t0: t0, breakdown: breakdown, groups: groups,
                w: w, L: L, actual: actual, cf: cf, effect: effect, contrib: contrib,
                rate: rate, gtot: gtot, relshare: relshare, relcontrib: relcontrib, lfBase: lfBase };
    _demoCache[ck] = out;
    return out;
}

/* Per-group latest-month readout for the "What's driving it" panels. Both framings
   decompose the group's total contribution to the change since the base into a
   composition part + a behavioral part; `framing` sets how the composition part reads:
   'relative' (default) re-centers it on the base-period aggregate rate (`relShare`), so
   a below-average group that gains share is a drag and `bar` = relShare + rate; 'total'
   uses each group's own rate (`share`) and `bar` = share + rate = gtot. Rows keep the
   canonical demographic order from groupsFor (youngest to oldest age group; for age ×
   sex, men then women each youngest to oldest) — the ONE shared ordering both panels
   use, so a row reads across. Also carries dShare / dRate (the raw input changes since
   base). Memoized by (breakdown, year) via demoCompute's cache. */
function demadjRankedLatest(breakdown, year, framing) {
    var r = demoCompute(breakdown, year);
    var i = r.n - 1, t0 = r.t0;
    return r.groups.map(function (g) {
        var k = g.key;
        var share = r.contrib[k][i], rt = r.rate[k][i], rs = r.relshare[k][i];
        var bar = framing === 'total' ? r.gtot[k][i] : r.relcontrib[k][i];  // default: relative
        return {
            key: k, label: g.label, color: g.color,
            bar: bar, contrib: share, share: share, rate: rt, relShare: rs,
            gtot: r.gtot[k][i], relcontrib: r.relcontrib[k][i],
            dShare: (r.w[k][i] - r.w[k][t0]) * 100,
            dRate: r.L[k][i] - r.L[k][t0]
        };
    });
}

// Filter a built chart spec to the trailing `years` (null = keep all). Slices
// spec.dates and every dataset's data to the window so the chart plots only
// in-window points — the correct way to zoom a time-series bar chart. Returns a
// shallow-cloned spec; the original (full) spec is left intact for later widening.
// Normalize a range token to number (trailing years) | {since:YYYY} | null (full).
// Accepts a number, the string "since:1999", a numeric string, or null/'null'/''.
function parseRangeToken(tok) {
    if (tok == null || tok === 'null' || tok === '') return null;
    if (typeof tok === 'number') return tok;
    // Already-normalized fixed-start object (e.g. the seeded default): pass through.
    if (typeof tok === 'object') return (tok.since) ? { since: tok.since } : null;
    if (typeof tok === 'string' && tok.indexOf('since:') === 0) {
        var y = parseInt(tok.slice(6), 10);
        return isNaN(y) ? null : { since: y };
    }
    var n = parseInt(tok, 10);
    return isNaN(n) ? null : n;
}

// Canonical comparison key for a range value (preset or state): 'full' | 'yN' |
// 'since:YYYY'. Lets button state + updates compare number and {since} uniformly.
function rangeKey(range) {
    var r = parseRangeToken(range);
    if (!r) return 'full';
    return (typeof r === 'object' && r.since) ? 'since:' + r.since : 'y' + r;
}

function filterSpecToYears(spec, range, anchorDate) {
    var r = parseRangeToken(range);
    if (!r) return spec;
    var dates = spec.dates;
    var cutoff;
    if (typeof r === 'object' && r.since) {
        // Fixed calendar start: "since 1999" always means Jan 1999, regardless of
        // how far the series extends (does not drift as the data updates).
        cutoff = new Date(Date.UTC(r.since, 0, 1));
    } else {
        // Trailing window: anchor at anchorDate (e.g. the last actual month) when
        // provided, so any projection tail AFTER the anchor is always kept;
        // otherwise anchor at the last date in the series.
        var anchor = anchorDate ? new Date(anchorDate) : new Date(dates[dates.length - 1]);
        cutoff = new Date(Date.UTC(anchor.getUTCFullYear() - r, anchor.getUTCMonth(), 1));
    }
    var start = 0;
    for (var i = 0; i < dates.length; i++) {
        if (new Date(dates[i]).getTime() >= cutoff.getTime()) { start = i; break; }
    }
    var out = {};
    for (var k in spec) if (spec.hasOwnProperty(k)) out[k] = spec[k];
    out.dates = dates.slice(start);
    var fullLen = dates.length;
    out.datasets = spec.datasets.map(function (d) {
        var nd = {};
        for (var kk in d) if (d.hasOwnProperty(kk)) nd[kk] = d[kk];
        // Slice `data` AND every per-point array property (e.g. backgroundColor /
        // borderColor arrays that carry one entry per bar) by the same offset, so
        // colors stay aligned to their data points in a trimmed window. Scalar
        // props (a single color string, numbers, flags) are copied unchanged.
        for (var p in d) {
            if (d.hasOwnProperty(p) && Array.isArray(d[p]) && d[p].length === fullLen) {
                nd[p] = d[p].slice(start);
            }
        }
        return nd;
    });
    return out;
}

// Trailing (backward) moving average of `arr` over `window` points. Each output
// is the mean of the current point and the prior window-1 points; positions
// without a full window (or spanning a null) are left null so the line starts
// only where a complete average exists. Non-mutating.
function trailingMA(arr, window) {
    if (!window || window < 2) return arr.slice();
    var out = new Array(arr.length).fill(null);
    for (var i = window - 1; i < arr.length; i++) {
        var sum = 0, ok = true;
        for (var j = i - window + 1; j <= i; j++) {
            if (arr[j] === null || arr[j] === undefined || isNaN(arr[j])) { ok = false; break; }
            sum += arr[j];
        }
        if (ok) out[i] = sum / window;
    }
    return out;
}

/* ---------- Recession-shading plugin ---------------------------------- */
/* Reads chart.$recessions (array of [start,end] ISO strings) and paints
   translucent bands within the plot area using the time scale. */
var recessionPlugin = {
    id: 'recessionBands',
    beforeDatasetsDraw: function (chart) {
        var bands = chart.$recessions;
        if (!bands || !bands.length) return;
        var xScale = chart.scales.x, area = chart.chartArea, ctx = chart.ctx;
        if (!xScale || !area) return;
        ctx.save();
        ctx.fillStyle = 'rgba(90, 90, 90, 0.10)';
        for (var i = 0; i < bands.length; i++) {
            var x0 = xScale.getPixelForValue(new Date(bands[i][0]).getTime());
            var x1 = xScale.getPixelForValue(new Date(bands[i][1]).getTime());
            var left = Math.max(area.left, Math.min(x0, x1));
            var right = Math.min(area.right, Math.max(x0, x1));
            if (right <= area.left || left >= area.right) continue;
            ctx.fillRect(left, area.top, right - left, area.bottom - area.top);
        }
        ctx.restore();
    }
};

/* ---------- End-of-line direct-label plugin --------------------------- */
/* For dense multi-line charts (chart.$endLabels === true), draw each series'
   label at its last non-null point in the series color, instead of relying on a
   crowded top legend. Labels are nudged vertically to avoid overlap and drawn in
   the right-margin gutter (the chart reserves right padding via layout.padding).
   Desktop only — on phones there's no horizontal room, so the legend is kept. */
var endLabelPlugin = {
    id: 'endLabels',
    afterDatasetsDraw: function (chart) {
        if (!chart.$endLabels || isMobile()) return;
        var area = chart.chartArea, ctx = chart.ctx;
        var yScale = chart.scales.y;
        if (!area || !yScale) return;
        // Collect the last visible point of each line.
        var pts = [];
        chart.data.datasets.forEach(function (ds, di) {
            var meta = chart.getDatasetMeta(di);
            if (meta.hidden) return;
            var data = ds.data || [];
            for (var i = data.length - 1; i >= 0; i--) {
                var v = data[i];
                if (v === null || v === undefined || isNaN(v)) continue;
                var el = meta.data[i];
                if (!el) break;
                pts.push({ y: el.y, color: ds.borderColor, text: ds.label });
                break;
            }
        });
        if (!pts.length) return;
        // De-collide vertically: sort by y and push apart by a minimum gap.
        pts.sort(function (a, b) { return a.y - b.y; });
        var gap = 13;
        for (var i = 1; i < pts.length; i++) {
            if (pts[i].y - pts[i - 1].y < gap) pts[i].y = pts[i - 1].y + gap;
        }
        // Clamp within the plot vertical extent.
        var overflow = pts.length ? pts[pts.length - 1].y - area.bottom : 0;
        if (overflow > 0) pts.forEach(function (p) { p.y -= overflow; });
        ctx.save();
        ctx.font = '11px ' + FONT;
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        var x = area.right + 6;
        pts.forEach(function (p) {
            ctx.fillStyle = p.color;
            ctx.fillText(p.text, x, p.y);
        });
        ctx.restore();
    }
};

/* ---------- Chart option factory (single source of truth) ------------- */
function baseOptions(opts) {
    // opts: { yLabel, yMin, yMax, valueFmt, titleFmt, endLabels }
    // With direct end-of-line labels (dense multi-line views), hide the top legend
    // on desktop and reserve a right gutter for the labels; on mobile the end-label
    // plugin is off, so keep the legend there.
    var useEndLabels = opts.endLabels && !isMobile();
    return {
        responsive: true,
        // On phones, DON'T tie chart height to width (a 2:1 aspect on a ~330px-wide
        // screen leaves a tiny plot). Instead let the canvas fill a fixed-height
        // container sized in CSS (.chart-canvas-wrap on mobile) so the chart is big.
        maintainAspectRatio: !isMobile(),
        aspectRatio: 2,
        layout: useEndLabels ? { padding: { right: 96 } } : {},
        interaction: { mode: 'index', intersect: false },
        plugins: {
            legend: {
                display: !useEndLabels,
                position: 'top',
                // Tighten the legend on phones so 3-4 series don't crowd the plot.
                labels: {
                    usePointStyle: true,
                    boxWidth: isMobile() ? 12 : 20,
                    padding: isMobile() ? 8 : 10,
                    color: COL.text,
                    font: { family: FONT, size: isMobile() ? 11 : 12 },
                    // Make the legend marker honor each line's dash pattern, so the
                    // projection entries render DASHED (matching the chart) instead of
                    // solid. The default generateLabels ignores borderDash for point-
                    // style line markers; copy it onto the item's lineDash.
                    generateLabels: function (chart) {
                        var items = Chart.defaults.plugins.legend.labels.generateLabels(chart);
                        // On phones, drop the "(36-mo)" drift-overlay duplicates from the
                        // legend only (the primary + projected entries stay). They're a
                        // secondary comparison series and would otherwise push the legend to
                        // 3-4 rows and crush the plot. Desktop keeps everything.
                        if (isMobile()) {
                            items = items.filter(function (item) {
                                var ds = chart.data.datasets[item.datasetIndex];
                                return !(ds && ds.isDriftOverlay);
                            });
                        }
                        items.forEach(function (item) {
                            var ds = chart.data.datasets[item.datasetIndex];
                            if (ds && ds.borderDash && ds.borderDash.length) item.lineDash = ds.borderDash;
                        });
                        return items;
                    }
                }
            },
            tooltip: {
                callbacks: {
                    title: function (c) { return opts.titleFmt(c[0].label); },
                    label: function (c) {
                        if (c.parsed.y === null) return null;
                        return revisionLabel(c, opts.valueFmt);
                    }
                }
            }
        },
        scales: {
            x: {
                type: 'time',
                time: { unit: 'year', tooltipFormat: 'yyyy-MM-dd', displayFormats: { year: 'yyyy' } },
                title: { display: false },
                // offset:false anchors ticks/gridlines at their EXACT date coordinate.
                // Bar charts default to offset:true (half-category padding), which shifts
                // every gridline off the year boundary — the misalignment we're fixing.
                // With offset:false each Jan-1 gridline sits exactly on the year start,
                // and align:'start' puts the year label just to its right.
                offset: false,
                grid: { offset: false },
                // autoSkip thins year labels when they'd collide (narrow phone widths);
                // keep them horizontal so they stay readable rather than rotating.
                ticks: { color: COL.text, font: { size: isMobile() ? 11 : 13, family: FONT }, maxRotation: 0, minRotation: 0, align: 'start', autoSkip: true, autoSkipPadding: isMobile() ? 8 : 4 }
            },
            y: {
                min: opts.yMin, max: opts.yMax,
                // Trim the y-title padding on phones so the axis label hugs the ticks
                // instead of leaving a wide empty gutter on the left.
                title: { display: true, text: opts.yLabel, color: COL.text, font: { size: isMobile() ? 11 : 13, family: FONT }, padding: isMobile() ? 0 : 4 },
                ticks: { color: COL.text, font: { size: isMobile() ? 11 : 13, family: FONT } },
                // Soft caps: auto-scale to the visible data (optimal viewing), but never
                // let the axis extend past yCapMin/yCapMax. Extremes beyond the cap run
                // off-edge; when data stays within, the axis shrinks to fit. Applied to
                // the data limits so Chart.js still computes nice ticks from the result.
                afterDataLimits: (opts.yCapMin != null || opts.yCapMax != null) ? function (scale) {
                    if (opts.yCapMin != null && scale.min < opts.yCapMin) scale.min = opts.yCapMin;
                    if (opts.yCapMax != null && scale.max > opts.yCapMax) scale.max = opts.yCapMax;
                } : undefined
            }
        }
    };
}

/* ---------- Dual-thumb range slider (ported from styles.css version) ---
   histEnd (ISO date | null): the last actual/history observation, used by the
   'HIST' preset to clip the view at the history/projection join — data-driven,
   no hardcoded year. entry (optional): the chart's state record; when the user
   drags a handle we clear any active preset button via entry.clearPresets(). */
function setupRangeSlider(prefix, chart, dates, histEnd, entry) {
    var minI = document.getElementById(prefix + 'RangeMin');
    var maxI = document.getElementById(prefix + 'RangeMax');
    var startL = document.getElementById(prefix + 'RangeStart');
    var endL = document.getElementById(prefix + 'RangeEnd');
    var fill = document.getElementById(prefix + 'TrackFill');
    var n = dates.length;

    function idxDate(i) { return fmtShortMY(dates[i]); }
    function nearestIndex(target) {
        var bestI = 0, bestD = Infinity;
        for (var i = 0; i < n; i++) {
            var d = Math.abs(new Date(dates[i]).getTime() - target.getTime());
            if (d < bestD) { bestD = d; bestI = i; }
        }
        return bestI;
    }
    function update() {
        var lo = parseInt(minI.value, 10), hi = parseInt(maxI.value, 10);
        if (lo >= hi) { lo = Math.max(0, hi - 1); minI.value = lo; }
        var iLo = Math.round(lo / 100 * (n - 1));
        var iHi = Math.round(hi / 100 * (n - 1));
        startL.textContent = idxDate(iLo);
        endL.textContent = idxDate(iHi);
        // announce the actual dates (not the 0-100 percent) to screen readers
        minI.setAttribute('aria-valuetext', idxDate(iLo));
        maxI.setAttribute('aria-valuetext', idxDate(iHi));
        fill.style.left = lo + '%';
        fill.style.width = (hi - lo) + '%';
        chart.options.scales.x.min = dates[iLo];
        chart.options.scales.x.max = dates[iHi];
        chart.update('none');
    }
    // Dragging a handle is a manual range change: drop any active preset highlight.
    function onManual() { if (entry && entry.clearPresets) entry.clearPresets(); update(); }
    minI.oninput = onManual;
    maxI.oninput = onManual;
    minI.value = 0; maxI.value = 100;
    update();
    // expose a preset setter used by quick-range buttons
    return function applyPreset(years) {
        if (years === null) { minI.value = 0; maxI.value = 100; update(); return; }
        if (years === 'HIST') {
            // Clip the end handle at the last actual observation (history only).
            minI.value = 0;
            maxI.value = histEnd ? Math.round(nearestIndex(new Date(histEnd)) / (n - 1) * 100) : 100;
            update();
            return;
        }
        // numeric: N years back from the last date
        var last = new Date(dates[n - 1]);
        var target = new Date(Date.UTC(last.getUTCFullYear() - years, last.getUTCMonth(), 1));
        minI.value = Math.round(nearestIndex(target) / (n - 1) * 100);
        maxI.value = 100;
        update();
    };
}

/* =====================================================================
   CATEGORY REGISTRY

   HOW TO ADD A CATEGORY (checklist):
   1. Export the aggregate series to assets/data/<slug>_data.js as top-level
      `const` globals. Prefer the PARALLEL-ARRAY shape (a shared DATES array +
      one array per series, null-padded), matching labor_force_data.js. Add a
      header comment: generator script, source, last obs, any projection join,
      units. (SP_DATA uses an older rows-of-arrays shape read via col(); new
      categories should not copy that.)
   2. Add a <script src="assets/data/<slug>_data.js"> tag in data.html
      BEFORE data-dashboard.js.
   3. Append one object to CATEGORIES below with a UNIQUE `id`.
   4. List every global name your closures use in `requires: [...]`. If any is
      missing at load, the shell degrades that ONE category to a placeholder
      (the rest of the page keeps working) — so this list is the safety net.
   5. Write kpis(country) and each charts[].build(country).

   CATEGORY SCHEMA
     id        (string, required, unique)  DOM ids + deep-link hash derive from it
     tab       (string, required)          label in the sticky tab row
     requires  (string[], recommended)     global names the closures need
     heading, subtitle, prose[] , reference (strings; reference '' allowed)
     hasCountry(bool)   render the US/CA toggle; build()/kpis() get 'US'|'CA'
     chartToggle(bool)  with >1 chart, show one at a time behind a View switch
                        (keeps tall panels from double-scrolling); charts may set
                        viewLabel for a short switch label (falls back to title)
     kpis(country) -> [{value,label,note,color}]  color: navy|teal|red|gray|gold
     charts[]  each: { id (unique within category), title, viewLabel, rangeSlider(bool),
                       presets ([{label, years}] | null; years: number | null(=Max)
                                | 'HIST'(=clip at histEnd)),
                       build(country) -> { dates, recession([[s,e]]|null),
                           histEnd(ISO|undefined; last actual obs, for 'HIST'),
                           yLabel, yMin, yMax, valueFmt(v), titleFmt(isoDate),
                           datasets[] (Chart.js dataset objects) },
                       source(country) -> html string }
     download  ({href,label,note} | omit)
     technical ([{label, html}]  collapsible detail boxes)
     pending   (string | omit)   render a "Coming soon" box instead of charts

   Each build(country) returns a Chart.js-ready spec; the shell owns tabs, KPI
   strip, recession shading, sliders/presets, toggles, and disclosure.
   ===================================================================== */
// Range presets shared by the demographic-composition time-series views
// (counterfactual, group rates, group shares). Default is a FIXED start of Jan
// 1999 (not a rolling window, so it does not drift as the data updates); "Full
// history" shows 1976+. The endpoint-bar "What's driving it" view has no date
// axis, so it omits these. Defined before CATEGORIES so the specs can reference it.
var DEMO_RANGE_DEFAULT = { since: 1999 };
var DEMO_RANGE_PRESETS = [
    { label: 'Since 1999', years: { since: 1999 } },
    { label: 'Full history', years: null }
];
var CATEGORIES = [

/* --- 1. Unemployment benchmarks ------------------------------------- */
{
    id: 'unemployment-benchmarks',
    tab: 'Unemployment Benchmarks',
    requires: ['SP_DATA', 'SP_DATA_CA'],
    heading: 'Benchmark Rates of Unemployment',
    subtitle: 'How hot or cold is the labor market, relative to its benchmarks?',
    prose: [
        'Policymakers monitor the unemployment rate closely, but the headline number alone does not reveal whether the labor market is running hot or cold. That assessment requires a benchmark.',
        'The horizon of interest gives two complementary benchmarks. The <em>longer-run</em> benchmark reflects the unemployment rate expected after all cyclical shocks dissipate; it moves slowly with demographics and structural features. The <em>stable-price</em> benchmark answers a different question: at what unemployment rate would inflation neither accelerate nor decelerate, given current conditions? This rate can shift quickly in response to large shocks.',
        'These two benchmarks typically coincide, as they did at roughly 4 percent in late 2019, but can diverge sharply when large disturbances alter the short-run unemployment&ndash;inflation relationship. Use the toggle to switch between the United States and Canada; Canada&rsquo;s benchmarks sit well above U.S. levels.',
        'A third line answers a different question again. Rather than asking where unemployment settles, the <em>potential minimum</em> asks how low it could go, building the answer from the bottom up: what each of 120 demographic groups has reached when conditions are as good as they get, weighted by labor-force shares. It is shown for the United States only.'
    ],
    reference: 'References: Crump, Nekarda, and Petrosky-Nadeau, "<a href="https://www.federalreserve.gov/econres/feds/unemployment-rate-benchmarks.htm" target="_blank">Unemployment Rate Benchmarks</a>," Finance and Economics Discussion Series 2020-072, 2020; Bok, Crump, Nekarda, and Petrosky-Nadeau, "<a href="https://www.frbsf.org/economic-research/publications/working-papers/2023/25/" target="_blank">Estimating Natural Rates of Unemployment: A Primer</a>," Federal Reserve Bank of San Francisco Working Paper 2023-25, 2023.',
    hasCountry: true,
    kpis: function (country) {
        var d = country === 'CA' ? SP_DATA_CA : SP_DATA;
        var unrate = lastNonNull(col(d, 1)), usp = lastNonNull(col(d, 2)), ulr = lastNonNull(col(d, 3));
        var date = lastNonNullDate(d.map(function (r) { return r[0]; }), col(d, 1));
        var out = [
            { value: pct1(unrate), label: 'Unemployment rate', note: date ? fmtQuarter(date) : '', color: 'red' },
            { value: pct1(usp), label: 'Stable-price benchmark (U-SP)', note: 'preferred estimate', color: 'navy' },
            { value: pct1(ulr), label: 'Longer-run benchmark (U-LR)', note: country === 'CA' ? 'model' : 'CBO', color: 'gray' }
        ];
        // Potential minimum: US only. SP_DATA_CA has no 5th column (the Canadian
        // estimate exists but is not published here), so this is gated, not nulled.
        if (country !== 'CA') {
            out.push({ value: pct1(lastNonNull(col(d, 4))), label: 'Potential minimum (U-PM)', note: 'bottom-up benchmark', color: 'gold' });
        }
        return out;
    },
    charts: [{
        id: 'benchmark',
        renderer: 'plotly',
        title: 'Estimates of Benchmark Rates of Unemployment',
        rangeSlider: true,
        // Two-tier progressive disclosure (matches Breakeven): the coarse presets
        // (10Y/20Y/Max) are the everyday range control on top; the fine-grained
        // dual-handle slider is gated into the "Chart options" disclosure below so
        // there aren't two competing range UIs on the primary surface (UI research
        // findings #6/#7).
        sliderInAdvanced: true,
        presets: [{ label: '10Y', years: 10 }, { label: '20Y', years: 20 }, { label: 'Max', years: null }],
        build: function (country) {
            var d = country === 'CA' ? SP_DATA_CA : SP_DATA;
            var lrLabel = country === 'CA' ? 'U-LR (model)' : 'U-LR (CBO)';
            var datasets = [
                // pointStyle:'line' -> legend shows line-style markers (matching
                // Breakeven), not the ambiguous hollow circles; the dashed U-LR
                // then renders as a dashed line swatch via the legend's
                // borderDash->lineDash copy in baseOptions.
                // The actual rate is the subject; the benchmarks are the reference. Weight
                // carries that hierarchy (2.5 primary / 2 secondary / 1.5 dashed U-LR is
                // the same vocabulary the Breakeven chart uses), and order:-1 draws it
                // over the benchmarks so the crossings in 1997-2007 don't break it up.
                { label: 'Unemployment rate', data: col(d, 1), borderColor: COL.red, borderWidth: 2.5, pointRadius: 0, tension: 0.1, pointStyle: 'line', order: -1 },
                { label: 'U-SP (preferred)', data: col(d, 2), borderColor: COL.navy, borderWidth: 2, pointRadius: 0, tension: 0.1, pointStyle: 'line' },
                { label: lrLabel, data: col(d, 3), borderColor: COL.gray, borderWidth: 1.5, borderDash: [8, 4], pointRadius: 0, tension: 0.1, pointStyle: 'line' }
            ];
            // Potential minimum (US only). Gold, not teal: teal reads as navy on screen
            // next to U-SP, and CIEDE2000 says the real problem was teal against the gray
            // dashed U-LR — dE 4.6 under protanopia, i.e. the same color. Gold lifts the
            // chart's weakest pair to 17.5 (red/gold under deuteranopia) and makes
            // navy/gold the strongest pair here at 61.6. The cost is contrast against
            // white, 3.1:1 vs teal's 4.6:1 — still over the 3:1 floor for a graphical
            // object, and the reason the KPI swatch uses a darker gold for text.
            // Solid throughout with no cutoff marker (NPN's call) — the held tail is
            // disclosed in the "Potential minimum" technical box, not on the chart and
            // no longer in the source line.
            if (country !== 'CA') {
                datasets.push({ label: 'U-PM (potential minimum)', data: col(d, 4), borderColor: COL.gold, borderWidth: 2, pointRadius: 0, tension: 0.1, pointStyle: 'line' });
            }
            return {
                dates: d.map(function (r) { return r[0]; }),
                recession: RECESSIONS[country],
                yLabel: 'Percent', yMin: 2, yMax: 14,
                valueFmt: function (v) { return v.toFixed(2) + '%'; },
                titleFmt: fmtQuarter,
                datasets: datasets
            };
        },
        source: function (country) {
            return country === 'CA'
                ? 'Source: author&rsquo;s estimates following Bok, Crump, Nekarda, and Petrosky-Nadeau (2023), applied to Statistics Canada and Bank of Canada data through 2026:Q3. U-SP begins 2000:Q1; U-LR is the model estimate.'
                // Keep this to one clause per plotted series. The potential minimum's
                // method, its 2018:Q3 cutoff and the carry-forward all live in the
                // "Potential minimum" technical box instead (NPN's call).
                : 'Source: U-SP follows Bok, Crump, Nekarda, and Petrosky-Nadeau, "Estimating Natural Rates of Unemployment: A Primer" (2023), updated through 2026:Q3. The potential minimum is the author&rsquo;s calculation applying that paper&rsquo;s method; see Technical Details. CBO NROU from the Congressional Budget Office.';
        }
    }],
    download: { href: 'assets/data/unemployment_benchmarks_data.csv', label: 'Download data (CSV)', note: 'includes United States and Canada, with suggested citation in the file header; the potential-minimum column is United States only.' },
    technical: [
        { label: 'Model', html: '<p>The estimate comes from a Phillips curve relationship embedded in a state-space model. The observation equation links changes in inflation to the unemployment gap&mdash;the difference between the actual unemployment rate and the unobserved natural rate&mdash;which follows a random walk. Parameters are estimated by maximum likelihood over 1985:Q1&ndash;2019:Q4 (excluding the pandemic), and the Kalman filter tracks the natural rate through the latest quarter. One parameter, the volatility of the natural-rate random walk, is calibrated to avoid a well-known identification problem.</p><p><strong>Canada.</strong> The Canadian stable-price rate uses the same model estimated over 2000:Q1&ndash;2019:Q4 (the exchange-rate control&rsquo;s data begin in 1999). The Canadian long-run rate is a demographic decomposition weighting each group&rsquo;s unemployment rate by its labor-force share.' },
        { label: 'Potential minimum', html: '<p><strong>United States only.</strong> This series is the author&rsquo;s calculation, applying the method set out in the working paper referenced above to data through 2026:Q2. It is not an estimate reported in that paper, whose own figures end in 2021:Q4 and treat the closing quarters differently, as described below. The potential minimum takes a different approach to a benchmark, adapting to unemployment a method DeLong and Summers (1988) developed for potential output. The labor force is divided into 120 groups by sex, age, education, and race or ethnicity. Within each group, the estimate traces a floor forward through the sample. In any given quarter that floor declines at the slowest rate consistent with the lowest unemployment rate the group goes on to record over the following eight years. The benchmark is the sum of those group floors, weighted by labor-force shares. Dividing the labor force into groups rather than treating it as a whole lowers the resulting benchmark a touch, as each group&rsquo;s minimum is not always reached in the same quarter.</p><p><strong>End of sample.</strong> The eight-year look-ahead means that on data ending in 2026:Q2, the last quarter the method can estimate is 2018:Q3. Each group keeps its estimated floor from that quarter thereafter, so the benchmark moves only with the changing composition of the labor force. That amounts to a net 0.04 percentage point through 2026:Q2, though the path is not flat: it declines about a tenth of a percentage point in 2020, when the pandemic changed who was in the labor force. The line is drawn solid throughout, but its closing quarters carry the last estimate forward rather than adding new ones.</p><p><strong>Unemployment has run below it.</strong> The unemployment rate averaged 3.5% from mid-2022 through mid-2023, about a hundredth of a percentage point below this benchmark. That is not a contradiction. The benchmark is built from each group&rsquo;s lowest recorded rate, not from a bound on what any group can achieve next, and in these closing quarters each group&rsquo;s floor is fixed at its 2018:Q3 value. Groups that went on to better their own records can therefore pull the aggregate below it.</p>' },
        { label: 'Data', html: '<p>The model takes three inputs as quarterly averages of monthly BLS/FRED data: the civilian unemployment rate, core PCE inflation (year-over-year), and the broad trade-weighted dollar index (year-over-year). The preferred specification uses a counterfactual unemployment rate that removes excess temporary layoffs relative to their 2019:Q4 share, so the pandemic spike is not read as a jump in the natural rate. The estimation sample runs 1985:Q1&ndash;2019:Q4; the filter extends the estimate through 2026:Q3.</p><p><strong>Canada.</strong> Canadian estimates use Labour Force Survey unemployment, the Bank of Canada&rsquo;s CPI-trim core inflation, and the Canadian effective exchange rate, with the same temporary-layoff adjustment.</p><p><strong>Potential minimum.</strong> The 120-group panel of unemployment rates and labor-force shares is built from Current Population Survey (CPS) microdata. The group series are seasonally adjusted with X-13ARIMA-SEATS. October 2025 is missing from the survey and is imputed as the average of September and November. The panel begins in 1976; the chart starts in 1985 to match the other two series.</p>' }
    ]
},

/* --- 2. Breakeven payrolls ------------------------------------------ */
{
    id: 'breakeven-payrolls',
    tab: 'Breakeven Payrolls',
    requires: ['BE_DATES', 'BE_LR', 'BE_SR', 'PAYROLL_GROWTH', 'BE_DATES_CA', 'BE_LR_CA', 'BE_SR_CA', 'PAYROLL_GROWTH_CA'],
    heading: 'Breakeven Payroll Growth',
    subtitle: 'How many jobs a month keep unemployment from rising?',
    prose: [
        'How many jobs must the economy create each month to keep the unemployment rate from rising? The answer depends almost entirely on how fast the labor force is growing.',
        'This <em>breakeven</em> pace equals trend labor-force growth times the share of the labor force that is employed. When actual job creation exceeds breakeven, unemployment tends to fall; when it falls short, unemployment tends to rise. The <em>long-run</em> breakeven captures slow demographic forces; the <em>short-run</em> breakeven captures medium-frequency variation from immigration, participation, and population growth.',
        'For the United States, the dashed lines extend the estimate to 2028 using a demographic labor-force projection, and the <em>endpoint drift</em> control shows how sensitive the latest reading is to how the recent trend is carried forward. See Technical details for how the projection is built.',
        'The same framework applies to Canada. Because Canada&rsquo;s labor force is roughly one-seventh the U.S. size, its breakeven pace is smaller in absolute terms&mdash;compare actual hiring to the breakeven line <em>within</em> each country. For Canada, hiring is measured by establishment-survey employment (SEPH), the closest analogue to U.S. nonfarm payrolls.'
    ],
    reference: 'Reference: Petrosky-Nadeau and Stewart, "<a href="https://www.frbsf.org/research-and-insights/publications/economic-letter/2024/07/breakeven-employment-growth/" target="_blank">Breakeven Employment Growth</a>," FRBSF Economic Letter 2024-18, 2024.',
    hasCountry: true,
    // "What it means for unemployment" calculator under the figure (U.S. only for now).
    // See the Breakeven calculator block after breakevenNote().
    calculator: true,
    kpis: function (country, drift) {
        drift = drift || 'full';
        var isCA = country === 'CA';
        var dates = isCA ? BE_DATES_CA : BE_DATES;
        var lr = isCA ? BE_LR_CA : BE_LR, sr = isCA ? BE_SR_CA : BE_SR;
        var pay = isCA ? PAYROLL_GROWTH_CA : PAYROLL_GROWTH;
        var payV = lastNonNull(pay);
        var payDate = lastNonNullDate(dates, pay);
        // US breakeven KPIs read the spliced series at the join month (last actual),
        // matching the chart. Canada uses the published series' latest value.
        var lrV, srV, beDate;
        var splAvail = !isCA && typeof BE_SPL_DATES !== 'undefined' && BE_SPL_DATES.length;
        if (splAvail) {
            var j = BE_SPL_DATES.indexOf(BE_SPL_NOW);
            lrV = (drift === 'loc' ? BE_SPL_LR_LOC : BE_SPL_LR_FULL)[j];
            srV = (drift === 'loc' ? BE_SPL_SR_LOC : BE_SPL_SR_FULL)[j];
            beDate = BE_SPL_NOW;
        } else {
            lrV = lastNonNull(lr); srV = lastNonNull(sr);
            beDate = lastNonNullDate(dates, sr);
        }
        var beNote = beDate ? fmtMonthYear(beDate) : 'jobs/month';
        return [
            { value: kfmt(lrV), label: 'Long-run breakeven', note: beNote, color: 'navy' },
            { value: kfmt(srV), label: 'Short-run breakeven', note: beNote, color: 'gold' },
            { value: kfmt(payV), label: isCA ? 'Latest SEPH employment' : 'Latest payroll growth', note: payDate ? fmtMonthYear(payDate) : '', color: 'gray' }
        ];
    },
    charts: [{
        id: 'breakeven',
        title: 'Estimates of Breakeven Payroll Growth',
        // Drawn with Plotly (stage 1 of the Plotly move, NPN 2026-11-10); falls back to
        // the Chart.js path below if Plotly does not load. See plotlyBreakeven().
        renderer: 'plotly',
        plotly: function (spec, ctx) { return plotlyBreakeven(spec, ctx); },
        note: function (country, st, spec) { return breakevenNote(country, st, spec); },
        plotlySource: function (country) {
            return country === 'CA'
                ? 'Source: Statistics Canada (LFS 14-10-0287; SEPH 14-10-0223) and author&rsquo;s calculations, following Petrosky-Nadeau and Stewart (2024).'
                : 'Source: BLS via FRED and author&rsquo;s calculations, based on Petrosky-Nadeau and Stewart (2024). The projection splices a Census-based demographic labor-force projection onto the actual series; see Technical details.';
        },
        // Range presets FILTER the data to a trailing HISTORY window measured back
        // from the last actual month (not the projection end), and ALWAYS keep the
        // full projection tail. So '3Y' shows 3 years of history + projection to
        // 2028; 'All' (years:null) shows everything (2016 -> 2028, the default).
        // The shell honors `rangeAnchor: 'histEnd'` to cut relative to histEnd.
        rangeSlider: false,
        rangeAnchor: 'histEnd',
        // Default to 3Y, as on the LAMP page (NPN, 2026-11-10). With the y-axis fitted
        // to the window, 3Y shows the recent months at a readable scale; 'All' is
        // still dominated by 2020, which runs off the +/-1,000 cap.
        defaultYears: 3,
        rangePresets: [
            { label: '3Y', years: 3 },
            { label: '5Y', years: 5 },
            { label: '10Y', years: 10 },
            { label: 'All', years: null }
        ],
        // Smoothing toggle: trailing moving average of payroll growth. Default is
        // 12-mo; window=0 -> No smoothing (raw bars only). Shell reads state[cat].smoothing.
        smoothing: [
            { label: '12-mo avg', window: 12 },
            { label: '6-mo avg', window: 6 },
            { label: 'None', window: 0 }   // 'None' (was 'No smoothing') so the row fits a 375px phone beside the Smoothing label
        ],
        // Endpoint-drift OVERLAY toggle (US only). Full-sample is the always-on
        // baseline; 'loc' ADDS the 36-month-drift lines on top for comparison
        // (not a swap). Shell reads state[cat].drift ('full' = baseline only,
        // 'loc' = baseline + 36-month overlay).
        driftOptions: [
            { label: 'Full-sample', drift: 'full' },
            { label: '+ 36-month', drift: 'loc' }
        ],
        // Projection show/hide (US only). Shell reads state[cat].showProj (default true).
        projectionToggle: [
            { label: 'Show', showProj: true },
            { label: 'Hide', showProj: false }
        ],
        // Two-tier progressive disclosure (UI research, FRED model). Smoothing and
        // Projection moved up to the everyday rail beside Country and Range
        // (NPN, 2026-12-03); only the methodological Endpoint drift stays behind
        // the "Chart options" disclosure below the chart.
        advanced: ['drift'],
        build: function (country, ma, drift, showProj) {
            ma = (ma === undefined) ? 12 : ma;
            drift = drift || 'full';
            showProj = (showProj === undefined) ? true : showProj;
            var isCA = country === 'CA';
            var dates = isCA ? BE_DATES_CA : BE_DATES;
            var lr = isCA ? BE_LR_CA : BE_LR, sr = isCA ? BE_SR_CA : BE_SR;
            var pay = isCA ? PAYROLL_GROWTH_CA : PAYROLL_GROWTH;
            // US only: replace the published history LR/SR with ONE continuous
            // seam-reconciled spliced series (breakeven_projection_data.js), drawn
            // solid through the join month and dashed after — same construction on
            // both sides, so there is no discrete jump where the projection starts.
            // Full-sample is the baseline; the 36-month overlay is added when drift
            // === 'loc'. Payroll comes from BE_SPL_PAY on the same 2016-2028 axis.
            var splAvail = !isCA && typeof BE_SPL_DATES !== 'undefined' && BE_SPL_DATES.length;
            var lrHist = null, srHist = null, lrProj = null, srProj = null;
            var lrHistL = null, srHistL = null, lrProjL = null, srProjL = null;
            if (splAvail) {
                var nowIdx = BE_SPL_DATES.indexOf(BE_SPL_NOW);
                dates = BE_SPL_DATES;
                pay = (typeof BE_SPL_PAY !== 'undefined') ? BE_SPL_PAY : pay;
                var splitHist = function (a) { return a.map(function (v, i) { return i <= nowIdx ? v : null; }); };
                var splitProj = function (a) { return a.map(function (v, i) { return i >= nowIdx ? v : null; }); };
                // Baseline (full-sample drift)
                lrHist = splitHist(BE_SPL_LR_FULL); srHist = splitHist(BE_SPL_SR_FULL);
                lrProj = splitProj(BE_SPL_LR_FULL); srProj = splitProj(BE_SPL_SR_FULL);
                lr = lrHist; sr = srHist;
                // Overlay (36-month local drift), only when requested
                if (drift === 'loc') {
                    lrHistL = splitHist(BE_SPL_LR_LOC); srHistL = splitHist(BE_SPL_SR_LOC);
                    lrProjL = splitProj(BE_SPL_LR_LOC); srProjL = splitProj(BE_SPL_SR_LOC);
                }
            }
            // Payroll bars are drawn at their RAW magnitude (no ±500K clip): the
            // moving-average line is uncapped, so clipping only the bars would be
            // inconsistent. The COVID months therefore run to full scale.
            var barVals = pay.slice();
            // When a moving average is on, fade the raw bars so the MA line reads
            // as the foreground signal; otherwise use the normal bar opacity.
            var barFill = ma ? 0.10 : 0.25, barNeg = ma ? 0.15 : 0.40;
            var bg = barVals.map(function (v) { return v !== null && v < 0 ? 'rgba(183,59,54,' + barNeg + ')' : 'rgba(44,90,160,' + barFill + ')'; });
            var bd = barVals.map(function (v) { return v !== null && v < 0 ? 'rgba(183,59,54,' + (barNeg + 0.2) + ')' : 'rgba(44,90,160,' + (barFill + 0.15) + ')'; });
            // Prior-revision ghost bars: only for the CA path (its payroll is on
            // BE_DATES_CA). The US path now uses BE_SPL_PAY on the spliced axis, so
            // the old PAYROLL_GROWTH_PRIOR (2022+ BE_DATES) would misalign — skip it.
            var priorRaw = isCA ? (typeof PAYROLL_GROWTH_PRIOR_CA !== 'undefined' ? PAYROLL_GROWTH_PRIOR_CA : null) : null;
            var prior = priorRaw ? priorRaw.slice() : null;   // raw (unclipped), matches bars
            var hasRevisions = prior && prior.some(function (v) { return v !== null; });
            var datasets = [
                { label: isCA ? 'SEPH employment growth' : 'Nonfarm payroll growth', data: barVals, type: 'bar', backgroundColor: bg, borderColor: bd, borderWidth: 1, order: 2, isPayroll: true, pointStyle: 'rect' },
                { label: 'Long-run breakeven', data: lr, type: 'line', borderColor: COL.navy, borderWidth: 2.5, pointRadius: 0, tension: 0.1, order: 1, pointStyle: 'line' },
                { label: 'Short-run breakeven', data: sr, type: 'line', borderColor: COL.gold, borderWidth: 2.5, pointRadius: 0, tension: 0.1, spanGaps: false, order: 0, pointStyle: 'line' }
            ];
            if (lrProj && showProj) {
                // Dashed forward paths (projection). Same colors as history, dashed.
                datasets.push(
                    { label: 'Long-run breakeven (projected)', data: lrProj, type: 'line', borderColor: COL.navy, borderWidth: 2, borderDash: [6, 4], pointRadius: 0, tension: 0.1, spanGaps: false, order: 1, isProjection: true, pointStyle: 'line' },
                    { label: 'Short-run breakeven (projected)', data: srProj, type: 'line', borderColor: COL.gold, borderWidth: 2, borderDash: [6, 4], pointRadius: 0, tension: 0.1, spanGaps: false, order: 0, isProjection: true, pointStyle: 'line' }
                );
            }
            if (lrHistL) {
                // 36-month-drift OVERLAY (lighter/thinner) so both drifts compare at
                // once against the full-sample baseline. History solid, projection dashed.
                datasets.push(
                    { label: 'Long-run breakeven (36-mo)', data: lrHistL, type: 'line', borderColor: COL.navyLight || 'rgba(44,90,160,0.55)', borderWidth: 1.75, pointRadius: 0, tension: 0.1, spanGaps: false, order: 1, isDriftOverlay: true, pointStyle: 'line' },
                    { label: 'Short-run breakeven (36-mo)', data: srHistL, type: 'line', borderColor: 'rgba(230,168,23,0.65)', borderWidth: 1.75, pointRadius: 0, tension: 0.1, spanGaps: false, order: 0, isDriftOverlay: true, pointStyle: 'line' }
                );
                if (showProj) {
                    datasets.push(
                        { label: 'Long-run breakeven (36-mo, projected)', data: lrProjL, type: 'line', borderColor: COL.navyLight || 'rgba(44,90,160,0.55)', borderWidth: 1.5, borderDash: [3, 3], pointRadius: 0, tension: 0.1, spanGaps: false, order: 1, isDriftOverlay: true, pointStyle: 'line' },
                        { label: 'Short-run breakeven (36-mo, projected)', data: srProjL, type: 'line', borderColor: 'rgba(230,168,23,0.65)', borderWidth: 1.5, borderDash: [3, 3], pointRadius: 0, tension: 0.1, spanGaps: false, order: 0, isDriftOverlay: true, pointStyle: 'line' }
                    );
                }
            }
            if (ma) {
                // Trailing MA of raw payroll growth. For the US spliced axis, use the
                // PRECOMPUTED arrays (BE_SPL_PAY_MA*), which are built in Python with a
                // pre-2016 lead-in so the line is complete from the first shown month
                // (Jan 2016) — a browser MA over the 2016+ array alone would be null for
                // its first 11 months. Fall back to a browser MA (Canada / no precompute).
                var avg;
                if (splAvail && ma === 12 && typeof BE_SPL_PAY_MA12 !== 'undefined') avg = BE_SPL_PAY_MA12;
                else if (splAvail && ma === 6 && typeof BE_SPL_PAY_MA6 !== 'undefined') avg = BE_SPL_PAY_MA6;
                else avg = trailingMA(pay, ma);
                datasets.push({
                    label: ma + '-month average', data: avg, type: 'line',
                    borderColor: COL.teal, borderWidth: 2.5, pointRadius: 0, tension: 0.25,
                    spanGaps: false, order: 0, isMA: true, maWindow: ma, pointStyle: 'line'
                });
            }
            if (hasRevisions) {
                // Insert the ghost bar right after the payroll bars so it shares
                // their axis; grouped:false overlays rather than shrinking bars.
                datasets.splice(1, 0, {
                    label: 'Prior estimate', data: prior, type: 'bar',
                    backgroundColor: 'rgba(0,0,0,0)', borderColor: 'rgba(120,120,120,0.9)',
                    borderWidth: 1.25, borderDash: [3, 2], grouped: false, order: 3,
                    isPrior: true, revisedData: barVals
                });
            }
            return {
                dates: dates,
                recession: null,
                // Join month (last actual) — range presets anchor their trailing
                // window here so the projection tail is always kept.
                histEnd: splAvail ? BE_SPL_NOW : lastNonNullDate(dates, sr),
                // US only: SOFT-cap the y-axis at ±1000 for readability. The axis
                // auto-scales to the visible data (optimal viewing when it's small, e.g.
                // the 5Y window), but never extends past ±1000 — so the COVID payroll
                // bar (-20,469) and MA spikes run off-edge in the 'All' view rather than
                // crushing the breakeven lines. Bars/MA keep true values (tooltips too).
                // Canada (~±30K) has no cap and stays fully auto-scaled.
                yLabel: 'Thousands of jobs per month',
                yMin: undefined, yMax: undefined,
                yCapMin: isCA ? undefined : -1000, yCapMax: isCA ? undefined : 1000,
                valueFmt: function (v) { return v.toFixed(0) + 'K'; },
                titleFmt: fmtShortMY,
                datasets: datasets
            };
        },
        source: function (country) {
            return country === 'CA'
                ? 'Source: Statistics Canada (LFS 14-10-0287; SEPH 14-10-0223) and author&rsquo;s calculations, following Petrosky-Nadeau and Stewart (2024). Reference unemployment rate 6.0 percent. Payroll bars are SEPH employment.'
                : 'Source: BLS via FRED and author&rsquo;s calculations. Breakeven payroll growth based on Petrosky-Nadeau and Stewart (2024). Reference unemployment rate 4.4 percent (CBO longer-run natural rate). Payroll bars are total nonfarm payrolls; the 12-month average is shown by default (use the smoothing control to change it). The dashed forward path (through 2028) splices a Census-based demographic labor-force projection onto the actual series so the current month is estimated as an interior point rather than a one-sided endpoint; the endpoint-drift toggle shows its sensitivity to how the trend is extrapolated.';
        }
    }],
    download: { href: 'assets/data/breakeven_payrolls_data.csv', label: 'Download data (CSV)', note: 'includes United States and Canada, with suggested citation in the file header.' },
    technical: [
        { label: 'Methodology', html: '<p>The breakeven formula is <em>dN<sub>be</sub> = (1 &minus; &#363;) &times; dLF<sub>trend</sub></em>, where <em>&#363;</em> is a reference unemployment rate (4.4 percent for the U.S.; 6.0 percent for Canada) and <em>dLF<sub>trend</sub></em> is the monthly change in trend labor force. Trend labor force is extracted with a Christiano-Fitzgerald asymmetric band-pass filter. The long-run filter passes 2&ndash;480 month cycles; the short-run filter passes 2&ndash;72 months and is applied separately pre- and post-COVID because the pandemic broke the series.</p><p><strong>Projection (U.S., dashed).</strong> Because the filter is one-sided at the end of the sample, the most recent ~24 months are sensitive to how the trend is assumed to continue. The dashed forward path (through 2028) addresses this by splicing a Census-based demographic labor-force projection onto the actual series&mdash;level-matched at the join so there is no discontinuity&mdash;and filtering the combined series, which turns the current month into an interior point. The <em>endpoint-drift</em> toggle makes the remaining sensitivity explicit: <em>full-sample</em> drift extrapolates the long-run average slope, while <em>36-month</em> drift uses the trailing three-year slope. On the spliced series the two nearly coincide for the short-run measure (the projection removes most of the sensitivity) and differ by a few thousand for the long-run measure.</p>' },
        { label: 'Sources', html: '<p>U.S.: civilian labor force (CLF16OV) for the trend and total nonfarm payrolls (PAYEMS) for the bars, both from BLS via FRED; the forward projection uses U.S. Census Bureau population projections via the author&rsquo;s demographic labor-force model. Canada: labour force (LFS 14-10-0287) for the trend and SEPH employment (14-10-0223) for the bars, from Statistics Canada (no projection). Estimates update after each monthly release; the U.S. chart shows January 2016 onward, with the projection extending to December 2028 (Canada shows January 2022 onward).</p>' }
    ]
},

/* --- 3. Labor force trends ------------------------------------------ */
{
    id: 'labor-force-trends',
    tab: 'Labor Force Trends',
    requires: ['LFT_DATES', 'LFT_LF_ACTUAL', 'LFT_LF_TREND', 'LFT_LF_PROJ', 'LFT_LFPR_ACTUAL', 'LFT_LFPR_TREND', 'LFT_LFPR_PROJ'],
    heading: 'Labor Force Trends and Projections',
    subtitle: 'The underlying growth of the labor force, through 2035',
    prose: [
        'How fast is the labor force really growing once the swings of the business cycle are stripped away? The answer shapes how many jobs the economy needs each month and how much the workforce will expand over the coming decade.',
        'The trend below is built from a demographic decomposition: the population is split into narrow sex-by-age cells, each cell&rsquo;s participation rate is smoothed to remove cyclical and seasonal variation, and the cells are recombined using population shares. This separates changes in <em>how much</em> each group participates from the shifting age composition of the population.',
        'The same framework projects forward. Holding each group&rsquo;s trend participation rate fixed at its latest value, official Census population projections drive the changing demographic mix to 2035 (dashed line). The two charts show the participation rate, in percent, and the labor force level, in millions.'
    ],
    reference: 'Reference: Petrosky-Nadeau, "Labor Market Trends and Projections" (methodology note, 2026).',
    hasCountry: false,
    chartToggle: true, // two charts (level + rate); show one at a time
    kpis: function () {
        var lfprA = lastNonNull(LFT_LFPR_ACTUAL);
        var lfprDate = lastNonNullDate(LFT_DATES, LFT_LFPR_ACTUAL);
        var lfprProj = lastNonNull(LFT_LFPR_PROJ);
        var lvlProj = lastNonNull(LFT_LF_PROJ);
        var projDate = lastNonNullDate(LFT_DATES, LFT_LF_PROJ);
        return [
            { value: pct1(lfprA), label: 'Participation rate', note: lfprDate ? fmtShortMY(lfprDate) : '', color: 'gray' },
            { value: pct1(lfprProj), label: 'Projected participation', note: projDate ? fmtShortMY(projDate).slice(0, 4) : '', color: 'navy' },
            { value: (lvlProj === null || isNaN(lvlProj)) ? '—' : (lvlProj / 1000).toFixed(1) + 'M', label: 'Projected labor force', note: projDate ? fmtShortMY(projDate).slice(0, 4) : '', color: 'teal' }
        ];
    },
    charts: [
        {
            id: 'lfpr',
            renderer: 'plotly',
            title: 'Labor Force Participation Rate',
            viewLabel: 'Participation rate',
            // Discrete range presets that filter the data (no axis clamp). 'Recent'
            // is a 25-year window off the 2035 projection end (~2010-2035); 'Full'
            // (years:null) shows all of 1976-2035 and is the default.
            rangeSlider: false,
            rangePresets: [
                { label: 'Recent', years: 25 },
                { label: 'Full', years: null }
            ],
            build: function () {
                return {
                    dates: LFT_DATES, recession: null,
                    histEnd: lastNonNullDate(LFT_DATES, LFT_LFPR_ACTUAL),
                    yLabel: 'Percent', yMin: undefined, yMax: undefined,
                    valueFmt: function (v) { return v.toFixed(2) + '%'; },
                    titleFmt: fmtShortMY,
                    datasets: [
                        { label: 'Participation rate (actual)', data: LFT_LFPR_ACTUAL, borderColor: COL.gray, borderWidth: 1.5, pointRadius: 0, tension: 0.1, spanGaps: false, order: 3, pointStyle: 'line' },
                        { label: 'Demographic trend', data: LFT_LFPR_TREND, borderColor: COL.teal, borderWidth: 2.5, pointRadius: 0, tension: 0.1, spanGaps: false, order: 2, pointStyle: 'line' },
                        { label: 'Projection (Census)', data: LFT_LFPR_PROJ, borderColor: COL.navy, borderWidth: 2, borderDash: [6, 4], pointRadius: 0, tension: 0.1, spanGaps: false, order: 1, pointStyle: 'line' }
                    ]
                };
            },
            source: function () { return 'Source: author&rsquo;s demographic-decomposition trend from BLS Current Population Survey microdata; Census Bureau population projections. The seasonally adjusted aggregate rate and the smoothed trend join the projection (dashed) at the latest trend observation.'; }
        },
        {
            id: 'lflvl',
            renderer: 'plotly',
            title: 'Labor Force Level',
            viewLabel: 'Level',
            rangeSlider: false,
            rangePresets: [
                { label: 'Recent', years: 25 },
                { label: 'Full', years: null }
            ],
            build: function () {
                var mm = function (a) { return a.map(function (v) { return v === null ? null : v / 1000; }); };
                return {
                    dates: LFT_DATES, recession: null,
                    histEnd: lastNonNullDate(LFT_DATES, LFT_LF_ACTUAL),
                    yLabel: 'Millions of workers', yMin: undefined, yMax: undefined,
                    valueFmt: function (v) { return v.toFixed(1) + 'M'; },
                    titleFmt: fmtShortMY,
                    datasets: [
                        { label: 'Labor force (actual)', data: mm(LFT_LF_ACTUAL), borderColor: COL.gray, borderWidth: 1.5, pointRadius: 0, tension: 0.1, spanGaps: false, order: 3, pointStyle: 'line' },
                        { label: 'Demographic trend', data: mm(LFT_LF_TREND), borderColor: COL.teal, borderWidth: 2.5, pointRadius: 0, tension: 0.1, spanGaps: false, order: 2, pointStyle: 'line' },
                        { label: 'Projection (Census)', data: mm(LFT_LF_PROJ), borderColor: COL.navy, borderWidth: 2, borderDash: [6, 4], pointRadius: 0, tension: 0.1, spanGaps: false, order: 1, pointStyle: 'line' }
                    ]
                };
            },
            source: function () { return 'Source: BLS civilian labor force (CLF16OV) via FRED and author&rsquo;s demographic-decomposition trend; Census Bureau population projections. The trend joins the projection (dashed) at the latest trend observation.'; }
        }
    ],
    download: { href: 'assets/data/labor_force_trends_data.csv', label: 'Download data (CSV)', note: 'labor force level and participation rate, with actual, demographic trend, and Census-based projection series.' },
    technical: [
        { label: 'LF Methodology', html: '<p>The population is partitioned into cells by sex and age (16&ndash;24, 25&ndash;34, 35&ndash;44, 45&ndash;54, 55+). Each cell&rsquo;s monthly participation rate (from CPS microdata back to 1976) is seasonally adjusted with X-13ARIMA-SEATS, the March&ndash;November 2020 pandemic months are interpolated as a transitory disruption, a centered 3-month moving average removes residual noise, and a Christiano-Fitzgerald band-pass filter extracts the low-frequency trend. Aggregate trends are population-share-weighted averages of the filtered cells. The projection holds each cell&rsquo;s trend rate fixed and applies Census population projections to 2035.</p>' },
        { label: 'LF Sources', html: '<p>Trend construction uses BLS Current Population Survey microdata (January 1976 onward) with composite weights. The actual labor-force level is the official civilian labor force (FRED CLF16OV). Forward population projections are from the U.S. Census Bureau. Estimates update after each monthly release and after population-projection revisions.</p>' }
    ]
},

/* --- 4. Demographic composition and participation (composition-constant
   counterfactual). Interactive companion to Sections 4-5 of the methodology note.
   Aggregate participation is the exact un-normalized share-weighted sum of group
   rates, LFPR_t = sum_j w_j(t)*L_j(t). Freezing the composition at a user-chosen
   base year t0 gives cf_t = sum_j w_j(t0)*L_j(t); actual - cf is the composition
   effect. A "breakdown" toggle chooses which composition dimension is frozen — age,
   sex, or the full age x sex cells. Everything is recomputed in the browser from the
   10 sex x age cells (CELL_SHARE_*, CELL_LFPR_*), so any base year AND any breakdown
   works with no server. See demoCompute()/groupsFor() at the top of this file.
   -------------------------------------------------------------------- */
{
    id: 'aging-participation',
    tab: 'Demographic Composition',
    requires: ['CELL_DATES',
        'CELL_SHARE_M_16_24', 'CELL_SHARE_M_25_34', 'CELL_SHARE_M_35_44', 'CELL_SHARE_M_45_54', 'CELL_SHARE_M_55_pl',
        'CELL_SHARE_F_16_24', 'CELL_SHARE_F_25_34', 'CELL_SHARE_F_35_44', 'CELL_SHARE_F_45_54', 'CELL_SHARE_F_55_pl',
        'CELL_LFPR_M_16_24', 'CELL_LFPR_M_25_34', 'CELL_LFPR_M_35_44', 'CELL_LFPR_M_45_54', 'CELL_LFPR_M_55_pl',
        'CELL_LFPR_F_16_24', 'CELL_LFPR_F_25_34', 'CELL_LFPR_F_35_44', 'CELL_LFPR_F_45_54', 'CELL_LFPR_F_55_pl'],
    heading: 'Demographic Composition and Labor Force Participation',
    subtitle: 'How much of the shift in participation is a changing demographic mix?',
    prose: [
        'The overall participation rate is a weighted average of the participation rates of different demographic groups, some higher and some lower, with weights equal to each group&rsquo;s share of the population. As the population&rsquo;s composition shifts, those weights move toward groups that participate more or less, changing the overall rate even if no group changes its own behavior.',
        'This tool separates two forces behind the overall rate: the shifting demographic mix and groups&rsquo; own participation behavior. The main exercise holds the demographic mix fixed at a chosen <em>base year</em>, building a <strong>counterfactual</strong> that lets only the group participation rates evolve as observed. The gap between the actual rate and this counterfactual is the <strong>composition effect</strong>. Use the <em>Breakdown</em> control to hold the <em>age</em> mix fixed (sexes combined), the <em>sex</em> mix (ages combined), or the full <em>age &times; sex</em> mix. Change the base year to see how much the result depends on the reference point.',
        'The <em>What&rsquo;s driving it</em> view breaks the full change in participation since the base year down group by group, into the part from the shifting demographic mix and the part from groups&rsquo; own changing participation rates. The <em>Decomposition</em> control sets how the mix part is measured: <em>Relative to average</em> (the default) weighs each group&rsquo;s change in population share against the overall rate, so a growing share of a group that participates below average registers as a drag &mdash; a group whose own rate has risen can still lower the total this way; <em>Own rate</em> instead weighs the share change by the group&rsquo;s own rate. The remaining views show the underlying group participation rates and population shares separately.'
    ],
    reference: 'Reference: Petrosky-Nadeau, 2026, "Labor Market Trends and Projections" (methodology note).',
    hasCountry: false,
    anchorPresets: [1980, 1990, 2000, 2007, 2019],
    anchorDefault: 2000,
    breakdownPresets: [{ v: 'age', label: 'Age' }, { v: 'sex', label: 'Sex' }, { v: 'agesex', label: 'Age × Sex' }],
    breakdownDefault: 'age',
    // Framing of the "What's driving it" view: both decompose the full change since
    // the base into a composition (population-share) part + a behavioral (rate) part;
    // they differ only in how the composition part is measured — 'relative' re-centers
    // it on the base-period aggregate rate (so a below-average group that gains share
    // reads as a drag), 'total' uses each group's own rate. Only the 'drivers' view
    // reads state.framing; the other views hide this control.
    framingPresets: [{ v: 'relative', label: 'Relative to average' }, { v: 'total', label: 'Own rate' }],
    framingDefault: 'relative',
    chartToggle: true,
    kpis: function (country, drift, anchor) {
        var st = state['aging-participation'];
        var yr = anchor || st.anchor || 2000;
        var bd = st.breakdown || 'age';
        var r = demoCompute(bd, yr);
        var i = r.n - 1;
        function sgn(v) { return (v < 0 ? '' : '+') + v.toFixed(1) + ' pp'; }
        // KPIs follow the active chart view. The "What's driving it" (drivers) view is
        // the change decomposition, so its KPI trio reports the total change since the
        // base and its two channels; every other view (counterfactual / rates / shares)
        // is about the composition-constant level, so it shows the actual rate,
        // counterfactual, and composition effect.
        if (st.activeView === 'drivers') {
            var tot = 0, comp = 0, beh = 0;
            for (var gi = 0; gi < r.groups.length; gi++) {
                var k = r.groups[gi].key;
                tot += r.gtot[k][i]; comp += r.contrib[k][i]; beh += r.rate[k][i];
            }
            return [
                { value: sgn(tot), label: 'Total change since ' + yr, note: fmtShortMY(CELL_DATES[i]), color: 'teal' },
                { value: sgn(comp), label: 'Composition (' + BREAKDOWN_NOUN[bd] + ' mix)', color: 'salmon' },
                { value: sgn(beh), label: 'Behavioral (group rates)', color: 'gray' }
            ];
        }
        var eff = r.effect[i];
        // effect = actual - cf. eff < 0 => actual sits BELOW the counterfactual line,
        // i.e. actual is LOWER than it would be at the old composition.
        var dir = eff < 0 ? 'lower' : 'higher';
        var effLabel = bd === 'age' ? 'Aging effect' : 'Composition effect';
        return [
            { value: pct1(r.actual[i]), label: 'Participation rate', note: fmtShortMY(CELL_DATES[i]), color: 'teal' },
            { value: pct1(r.cf[i]), label: 'Holding ' + BREAKDOWN_NOUN[bd] + ' mix fixed at ' + yr, color: 'salmon' },
            { value: (eff < 0 ? '' : '+') + eff.toFixed(1) + ' pp', label: effLabel, note: 'actual is ' + Math.abs(eff).toFixed(1) + ' pp ' + dir, color: 'gray' }
        ];
    },
    charts: [
        {
            id: 'counterfactual',
            renderer: 'plotly',
            title: 'Actual vs. Counterfactual Participation',
            viewLabel: 'Actual vs. counterfactual',
            rangeSlider: false,
            defaultYears: DEMO_RANGE_DEFAULT,
            rangePresets: DEMO_RANGE_PRESETS,
            hideControls: ['framing'],  // framing applies only to the "drivers" view
            advanced: ['breakdown', 'anchor', 'range'],  // keep the top rail uncluttered on mobile
            build: function () {
                var st = state['aging-participation'];
                var yr = st.anchor || 2000, bd = st.breakdown || 'age';
                var r = demoCompute(bd, yr);
                return {
                    dates: CELL_DATES, recession: RECESSIONS.US,
                    histEnd: CELL_DATES[CELL_DATES.length - 1],
                    yLabel: 'Percent', yMin: undefined, yMax: undefined,
                    valueFmt: function (v) { return v.toFixed(2) + '%'; },
                    titleFmt: fmtShortMY,
                    datasets: [
                        { label: 'Participation rate (actual)', data: r.actual, borderColor: COL.teal, borderWidth: 2.5, pointRadius: 0, tension: 0.1, spanGaps: false, order: 2, pointStyle: 'line' },
                        // Solid salmon counterfactual, drawn on top; fill to the actual line
                        // (previous dataset) shades the gap = the composition effect, so the
                        // takeaway reads without eyeballing. Salmon is distinct from the teal
                        // actual and, unlike gold, is not a standalone gender mapping elsewhere.
                        { label: 'Holding ' + BREAKDOWN_NOUN[bd] + ' mix fixed at ' + yr, data: r.cf, borderColor: COL.salmon, borderWidth: 2.5, pointRadius: 0, tension: 0.1, spanGaps: false, order: 1, pointStyle: 'line', fill: '-1', backgroundColor: 'rgba(218,107,92,0.10)' }
                    ]
                };
            },
            source: function () {
                var st = state['aging-participation'];
                var yr = st.anchor || 2000, bd = st.breakdown || 'age';
                return 'Source: author&rsquo;s calculations from Bureau of Labor Statistics (BLS) Current Population Survey (CPS) microdata. The counterfactual holds the ' + BREAKDOWN_NOUN[bd] + ' composition fixed at its ' + yr + ' value and lets the group participation rates evolve as observed; the gap is the composition effect. The data are seasonally adjusted and smoothed with a three month moving average.';
            }
        },
        {
            id: 'drivers',
            renderer: 'plotly',
            title: 'What’s Driving the Change in Participation',
            viewLabel: 'What’s driving it',
            rangeSlider: false,
            advanced: ['breakdown', 'anchor'],  // Decomposition stays on top; demote the rest
            // Two aligned panels shown side by side: the OUTCOME (each group's
            // contribution to the total change since the base) next to the INPUTS (its
            // change in population share and in its own rate). Both share the canonical
            // demographic row order (youngest to oldest age group), so reading a row
            // across both panels shows WHY a group contributed what it did. Both bars are
            // stacked composition (navy) + behavioral (gold), summing to the group total;
            // the FRAMING toggle (state.framing) sets how the composition part is measured:
            // 'relative' re-centers it on the base-period aggregate rate (a below-average
            // group that gains share reads as a drag), 'total' uses each group's own rate.
            // demadjRankedLatest(bd, yr, framing) returns the rows in that shared order.
            panels: [
                {
                    id: 'contrib',
                    caption: 'Contribution to the change',
                    xTitle: function (spec) { return 'Contribution to total change since ' + spec.baseYear + ' (pp)'; },
                    build: function () {
                        var st = state['aging-participation'];
                        var yr = st.anchor || 2000, bd = st.breakdown || 'age', fr = st.framing || 'relative';
                        var ranked = demadjRankedLatest(bd, yr, fr);
                        var labels = ranked.map(function (x) { return x.label; });
                        // Stacked composition (navy) + behavioral (gold), summing to the group
                        // total change since the base. Under 'relative' the composition part is
                        // the re-centered relShare; under 'total' it is each group's own-rate share.
                        var comp = ranked.map(function (x) { return fr === 'relative' ? x.relShare : x.share; });
                        var rate = ranked.map(function (x) { return x.rate; });
                        var compLabel = fr === 'relative' ? 'Composition (relative to ' + yr + ' average)' : 'Composition (population share)';
                        return {
                            chartType: 'bar', labels: labels, baseYear: yr, framing: fr,
                            datasets: [
                                { label: compLabel, data: comp, backgroundColor: COL.navy, borderWidth: 0, stack: 'g' },
                                { label: 'Behavioral (participation rate)', data: rate, backgroundColor: COL.gold, borderWidth: 0, stack: 'g' }
                            ]
                        };
                    },
                    optionsFor: function (spec) {
                        var axisText = 'Contribution to total change since ' + spec.baseYear + ' (pp)';
                        return {
                            responsive: true, maintainAspectRatio: !isMobile(), aspectRatio: 1.1,
                            indexAxis: 'y',
                            interaction: { mode: 'index', intersect: false, axis: 'y' },
                            plugins: {
                                legend: { position: 'top', labels: { usePointStyle: true, pointStyle: 'rect', boxWidth: isMobile() ? 12 : 18, padding: isMobile() ? 8 : 10, color: COL.text, font: { family: FONT, size: isMobile() ? 10 : 11 } } },
                                tooltip: { callbacks: {
                                    title: function (c) { return c[0].label; },
                                    label: function (c) {
                                        var v = c.parsed.x, sign = v >= 0 ? '+' : '';
                                        return c.dataset.label.replace(/ \(.*\)$/, '') + ': ' + sign + v.toFixed(2) + ' pp';
                                    },
                                    footer: function (items) {
                                        var tot = items.reduce(function (s, it) { return s + it.parsed.x; }, 0);
                                        return 'Total: ' + (tot >= 0 ? '+' : '') + tot.toFixed(2) + ' pp';
                                    }
                                } }
                            },
                            scales: {
                                y: { stacked: true, ticks: { color: COL.text, font: { size: isMobile() ? 11 : 13, family: FONT } }, grid: { display: false } },
                                x: { stacked: true, title: { display: true, text: axisText, color: COL.text, font: { size: isMobile() ? 11 : 12, family: FONT } }, ticks: { color: COL.text, font: { size: isMobile() ? 11 : 12, family: FONT } }, grid: { color: 'rgba(0,0,0,0.06)' } }
                            }
                        };
                    }
                },
                {
                    id: 'change',
                    caption: 'What changed',
                    xTitle: function (spec) { return 'Change since ' + spec.baseYear + ' (pp)'; },
                    build: function () {
                        var st = state['aging-participation'];
                        var yr = st.anchor || 2000, bd = st.breakdown || 'age', fr = st.framing || 'relative';
                        var ranked = demadjRankedLatest(bd, yr, fr);
                        return {
                            chartType: 'bar', labels: ranked.map(function (x) { return x.label; }),
                            baseYear: yr,
                            datasets: [
                                // navy = share change (the driver of the contribution),
                                // gray = own-rate change (a companion diagnostic).
                                { label: 'Population share (pp of 16+ population)', data: ranked.map(function (x) { return x.dShare; }), backgroundColor: COL.navy, borderWidth: 0, order: 2 },
                                { label: 'Own participation rate (pp)', data: ranked.map(function (x) { return x.dRate; }), backgroundColor: COL.gray, borderWidth: 0, order: 1 }
                            ]
                        };
                    },
                    optionsFor: function (spec) {
                        return {
                            responsive: true, maintainAspectRatio: !isMobile(), aspectRatio: 1.1,
                            indexAxis: 'y',
                            interaction: { mode: 'index', intersect: false, axis: 'y' },
                            plugins: {
                                legend: { position: 'top', labels: { usePointStyle: true, pointStyle: 'rect', boxWidth: isMobile() ? 12 : 18, padding: isMobile() ? 8 : 10, color: COL.text, font: { family: FONT, size: isMobile() ? 10 : 11 } } },
                                tooltip: { callbacks: {
                                    title: function (c) { return c[0].label + '  (change since ' + spec.baseYear + ')'; },
                                    label: function (c) {
                                        var sign = c.parsed.x >= 0 ? '+' : '';
                                        var unit = c.datasetIndex === 0 ? ' pp of population' : ' pp';
                                        return c.dataset.label.replace(/ \(.*\)$/, '') + ': ' + sign + c.parsed.x.toFixed(2) + unit;
                                    }
                                } }
                            },
                            scales: {
                                // y-axis labels hidden here: the left panel carries the group
                                // names and both panels share the same (youngest-to-oldest) row order.
                                y: { ticks: { display: false }, grid: { display: false } },
                                x: { title: { display: true, text: 'Change since ' + spec.baseYear + ' (pp)', color: COL.text, font: { size: isMobile() ? 11 : 12, family: FONT } }, ticks: { color: COL.text, font: { size: isMobile() ? 11 : 12, family: FONT } }, grid: { color: 'rgba(0,0,0,0.06)' } }
                            }
                        };
                    }
                }
            ],
            source: function () {
                var st = state['aging-participation'];
                var yr = st.anchor || 2000, bd = st.breakdown || 'age', fr = st.framing || 'relative';
                var noun = BREAKDOWN_NOUN[bd];
                var left;
                if (fr === 'total') {
                    left = 'each ' + noun + ' group&rsquo;s contribution to the <em>total</em> change in participation since ' + yr + ', split into a composition part (w<sub>j</sub>(t) &minus; w<sub>j</sub>(' + yr + '))&nbsp;&middot;&nbsp;L<sub>j</sub>(t) (navy) and a behavioral part w<sub>j</sub>(' + yr + ')&nbsp;&middot;&nbsp;(L<sub>j</sub>(t) &minus; L<sub>j</sub>(' + yr + ')) (gold); the two sum to the group total and the groups sum to the aggregate change';
                } else {
                    left = 'each ' + noun + ' group&rsquo;s contribution to the total change since ' + yr + ', with the composition part measured <em>relative to the ' + yr + ' aggregate rate</em>, (w<sub>j</sub>(t) &minus; w<sub>j</sub>(' + yr + '))&nbsp;&middot;&nbsp;(L<sub>j</sub>(t) &minus; LFPR(' + yr + ')) (navy), plus the behavioral part (gold). Re-centering leaves the aggregate change unchanged but re-attributes it, so a below-average group that gains share reads as a drag';
                }
                return 'Source: author&rsquo;s calculations from BLS Current Population Survey microdata. <strong>Left:</strong> ' + left + '. <strong>Right:</strong> the change since ' + yr + ' in that group&rsquo;s share of the 16+ population (navy) and in its own participation rate (gray). Both panels share the same order, from youngest to oldest ' + noun + ' group, so a row reads across.';
            }
        },
        {
            id: 'rates',
            renderer: 'plotly',
            title: 'Group Participation Rates',
            viewLabel: 'Group rates',
            rangeSlider: false,
            defaultYears: DEMO_RANGE_DEFAULT,
            rangePresets: DEMO_RANGE_PRESETS,
            hideControls: ['anchor', 'framing'],  // base-year-independent; framing is drivers-only
            advanced: ['breakdown', 'range'],  // keep the top rail uncluttered on mobile
            build: function () {
                var st = state['aging-participation'];
                var yr = st.anchor || 2000, bd = st.breakdown || 'age';
                var r = demoCompute(bd, yr);
                var ds = r.groups.map(function (grp) {
                    return { label: grp.label, data: r.L[grp.key], borderColor: grp.color, borderWidth: 2, pointRadius: 0, tension: 0.1, spanGaps: false, pointStyle: 'line' };
                });
                return {
                    dates: CELL_DATES, recession: RECESSIONS.US,
                    histEnd: CELL_DATES[CELL_DATES.length - 1],
                    yLabel: 'Percent', valueFmt: function (v) { return v.toFixed(1) + '%'; }, titleFmt: fmtShortMY,
                    endLabels: true,
                    datasets: ds
                };
            },
            source: function () {
                var bd = state['aging-participation'].breakdown || 'age';
                return 'Source: author&rsquo;s calculations from BLS Current Population Survey microdata. Labor force participation rate of each ' + BREAKDOWN_NOUN[bd] + ' group, seasonally adjusted. These group rates are the behavioral component held to their observed path in the counterfactual. The data are seasonally adjusted and smoothed with a three month moving average.';
            }
        },
        {
            id: 'shares',
            renderer: 'plotly',
            title: 'Group Population Shares',
            viewLabel: 'Group shares',
            rangeSlider: false,
            defaultYears: DEMO_RANGE_DEFAULT,
            rangePresets: DEMO_RANGE_PRESETS,
            hideControls: ['anchor', 'framing'],  // base-year-independent; framing is drivers-only
            advanced: ['breakdown', 'range'],  // keep the top rail uncluttered on mobile
            build: function () {
                var st = state['aging-participation'];
                var yr = st.anchor || 2000, bd = st.breakdown || 'age';
                var r = demoCompute(bd, yr);
                var ds = r.groups.map(function (grp) {
                    var pct = r.w[grp.key].map(function (v) { return v * 100; });
                    return { label: grp.label, data: pct, borderColor: grp.color, borderWidth: 2, pointRadius: 0, tension: 0.1, spanGaps: false, pointStyle: 'line' };
                });
                return {
                    dates: CELL_DATES, recession: RECESSIONS.US,
                    histEnd: CELL_DATES[CELL_DATES.length - 1],
                    yLabel: 'Percent of 16+ population', valueFmt: function (v) { return v.toFixed(1) + '%'; }, titleFmt: fmtShortMY,
                    endLabels: true,
                    datasets: ds
                };
            },
            source: function () {
                var bd = state['aging-participation'].breakdown || 'age';
                return 'Source: author&rsquo;s calculations from BLS Current Population Survey microdata. Each ' + BREAKDOWN_NOUN[bd] + ' group&rsquo;s share of the population aged 16+.';
            }
        }
    ],
    download: { href: 'assets/data/demographic_cells_data.csv', label: 'Download data (CSV)', note: 'sex &times; age cell population shares and participation rates, monthly since 1976.' },
    technical: [
        { label: 'Method', html: '<p>The aggregate participation rate is a population-share-weighted sum of the group-specific participation rates, <em>LFPR<sub>t</sub></em> = &sum;<sub>j</sub> <em>&omega;<sup>p</sup><sub>j</sub></em>(t) &middot; <em>lf<sub>j</sub></em>(t), where <em>&omega;<sup>p</sup><sub>j</sub></em> is group <em>j</em>&rsquo;s share of the 16+ population and <em>lf<sub>j</sub></em> its participation rate. The composition-constant counterfactual fixes the population shares at a chosen base date <em>t</em><sub>0</sub> while letting the group rates evolve as observed, <em>LFPR<sup>cf</sup><sub>t</sub></em> = &sum;<sub>j</sub> <em>&omega;<sup>p</sup><sub>j</sub></em>(<em>t</em><sub>0</sub>) &middot; <em>lf<sub>j</sub></em>(t); the <strong>composition effect</strong> is the difference. Because the effect is additive, it splits into per-group <strong>contributions</strong> (<em>&omega;<sup>p</sup><sub>j</sub></em>(t) &minus; <em>&omega;<sup>p</sup><sub>j</sub></em>(<em>t</em><sub>0</sub>)) &middot; <em>lf<sub>j</sub></em>(t). The <em>What&rsquo;s driving it</em> view instead decomposes the full change in participation since <em>t</em><sub>0</sub> into each group&rsquo;s composition part and a behavioral part <em>&omega;<sup>p</sup><sub>j</sub></em>(<em>t</em><sub>0</sub>) &middot; (<em>lf<sub>j</sub></em>(t) &minus; <em>lf<sub>j</sub></em>(<em>t</em><sub>0</sub>)); its <em>Decomposition</em> control measures the composition part against either the base-period aggregate rate (<em>relative to average</em>) or the group&rsquo;s own rate. The <em>Breakdown</em> control chooses the grouping <em>j</em>: the five age groups (sexes combined), the two sexes (ages combined), or ten age &times; sex cells.</p>' },
        { label: 'Sources', html: '<p>BLS Current Population Survey microdata (January 1976 onward), seasonally adjusted with X-13ARIMA-SEATS and smoothed with a centered 3-month moving average.</p>' }
    ]
},

/* --- 5. Unemployment flows (CPS) ------------------------------------- */
/* Replaces the former `labor-market-flows` "Coming soon" stub. Series are exported by
   NPNs Data Tools/Labor Turnover/Urate_accounting/export_website_flows.py.
   Text is maintained in NPN Website/Claude support files/export_uflows_page_text.py
   (the .docx it writes is NPN's review copy); keep the two in step.
   No KPI strip here by NPN's call -- this tab opens straight into the chart. */
{
    id: 'unemployment-flows',
    tab: 'Unemployment Flows',
    requires: ['UF_DATES', 'UF_URATE', 'UF_USS', 'UF_INFLOW', 'UF_OUTFLOW',
               'UF_DELTA_EU', 'UF_DELTA_NEU', 'UF_F_UE', 'UF_F_UNE'],
    heading: 'Unemployment Rate Flow Accounting',
    subtitle: 'How do the flows into and out of unemployment move the rate?',
    prose: [
        'The unemployment rate changes from month to month through two flows. Some workers who were employed or outside the labor force become unemployed, and some workers who were unemployed either find work or stop looking for it. The number of unemployed rises when the first flow exceeds the second and falls when it does not, so the change in unemployment can be accounted for by the two flows that produce it.',
        'This tool measures both flows as monthly rates. The inflow rate counts everyone who becomes unemployed this month, whether they were employed or outside the labor force, and it is measured (approximately) relative to the number employed in the previous month. The outflow rate is (approximately) the share of the previous month&rsquo;s unemployed who are no longer unemployed, either because they found a job or left the labor force. Both are measured directly from Bureau of Labor Statistics (BLS) Current Population Survey (CPS) labor force status flows, following Petrosky-Nadeau and Valletta (2020).',
        'Together the two rates imply a steady state rate of unemployment: the rate that would eventually prevail if both rates held at their current values indefinitely. It equals the inflow rate divided by the sum of the two rates. This ratio also provides a very good approximation of the actual unemployment rate when the inflow and outflow rates for the same month are used, and the approximation (teal) is plotted against the actual rate (red).',
        'Use the <em>View</em> control to switch between the unemployment rate and the flow rates, the <em>Rate</em> control to choose the inflow or the outflow rate, and the <em>Detail</em> control to show a rate on its own or with its two components.'
    ],
    reference: 'Reference: Petrosky-Nadeau and Valletta, "<a href="https://www.frbsf.org/wp-content/uploads/wp2020-18.pdf" target="_blank">Unemployment Paths in a Pandemic Economy</a>," Federal Reserve Bank of San Francisco Working Paper 2020-18, 2020.',
    hasCountry: false,
    kpis: null,
    chartToggle: true,
    // Rate/Detail drive the flow-rate view only; the unemployment-rate view suppresses
    // them via hideControls so no inert toggle is shown.
    ratePresets: [{ v: 'out', label: 'Outflow f' }, { v: 'in', label: 'Inflow &delta;' }],
    detailPresets: [{ v: 'total', label: 'Total' }, { v: 'comp', label: 'Components' }],
    rateDefault: 'out', detailDefault: 'total',
    charts: [{
        id: 'urate',
        renderer: 'plotly',
        viewLabel: 'Unemployment rate',
        title: 'Unemployment Rate and Its Flows Steady State Approximation',
        rangeSlider: true,
        sliderInAdvanced: true,
        presets: [{ label: '10Y', years: 10 }, { label: '20Y', years: 20 }, { label: 'Max', years: null }],
        hideControls: ['rate', 'detail'],
        build: function () {
            return {
                dates: UF_DATES,
                recession: RECESSIONS.US,
                yLabel: 'Percent',
                // Hard window, following the Unemployment Benchmarks chart's treatment of this
                // same series. Without it the April-2020 steady state (19.03%) stretches the
                // axis to 20 and squashes 1990-2019 into the lower half of the panel.
                // NOTE the ceiling is 16, not the Benchmarks chart's 14: that chart plots
                // QUARTERLY data peaking at 13.00, so its cap clips nothing, whereas monthly
                // unemployment peaks at 14.77. A 14 cap here would truncate the headline
                // series itself. At 16 the actual rate is fully visible and only the
                // steady-state overshoot (one month) runs off-edge.
                yMin: 2, yMax: 16,
                valueFmt: function (v) { return v.toFixed(2) + '%'; },
                titleFmt: fmtShortMY,   // matches every other monthly chart on this page
                datasets: [
                    // The actual rate is the subject and is drawn in the same red the
                    // Unemployment Benchmarks tab uses for this same series; order:-1
                    // keeps it above the approximation where they cross.
                    { label: 'Unemployment rate', data: UF_URATE, borderColor: COL.red, borderWidth: 2.5, pointRadius: 0, tension: 0.1, pointStyle: 'line', spanGaps: false, order: -1 },
                    // Teal, at NPN's call: against the white background teal is 4.6:1 where
                    // gold was only 3.1:1, so the line simply reads better. Teal vs red is
                    // 1.24:1 luminance contrast (lower than gold's 1.86:1) but the hues are
                    // opposed rather than both warm, which is what actually separates two
                    // overlapping lines. Because the two are close in LIGHTNESS, the dash is
                    // load-bearing here -- it is what survives greyscale printing and keeps
                    // the pair legible where they overlap. baseOptions copies borderDash onto
                    // the legend marker, so the key shows a dashed swatch too.
                    { label: 'Steady state approximation implied by the flow rates', data: UF_USS, borderColor: COL.teal, borderWidth: 2, borderDash: [6, 4], pointRadius: 0, tension: 0.1, pointStyle: 'line', spanGaps: false }
                ]
            };
        },
        source: function () {
            return 'Source: Bureau of Labor Statistics (BLS) Current Population Survey, monthly and seasonally adjusted, individuals aged 16 and over. The steady state approximation is the author&rsquo;s calculation following Petrosky-Nadeau and Valletta, &ldquo;Unemployment Paths in a Pandemic Economy&rdquo; (2020).';
        }
    }, {
        id: 'flows',
        renderer: 'plotly',
        viewLabel: 'Flow rates',
        title: 'Flows Into and Out of Unemployment',
        rangeSlider: true,
        sliderInAdvanced: true,
        presets: [{ label: '10Y', years: 10 }, { label: '20Y', years: 20 }, { label: 'Max', years: null }],
        build: function () {
            // Reads the category-wide rate/detail state directly (build() never receives
            // them as arguments), with defensive defaults for the bare build('US') call
            // that chartCardHtml makes while laying out the slider.
            var st = state['unemployment-flows'];
            var isIn = (st && st.rate ? st.rate : 'out') === 'in';
            var comp = (st && st.detail ? st.detail : 'total') === 'comp';
            var total = {
                label: isIn ? 'Inflow rate' : 'Outflow rate',
                data: isIn ? UF_INFLOW : UF_OUTFLOW,
                borderColor: isIn ? COL.salmon : COL.teal,
                borderWidth: 2.5, pointRadius: 0, tension: 0.1, pointStyle: 'line', spanGaps: false, order: -1
            };
            var datasets = [total];
            if (comp) {
                datasets.push({
                    label: isIn ? 'Job separation (employment to unemployment)' : 'Job finding (unemployment to employment)',
                    data: isIn ? UF_DELTA_EU : UF_F_UE,
                    borderColor: COL.dark, borderWidth: 2, pointRadius: 0, tension: 0.1, pointStyle: 'line', spanGaps: false
                });
                datasets.push({
                    label: isIn ? 'Entry and rescaling, combined' : 'Exit and rescaling, combined',
                    data: isIn ? UF_DELTA_NEU : UF_F_UNE,
                    // Navy in the inflow view, gold in the outflow view. Gold against the
                    // salmon inflow total is 1.09:1 contrast (dE00 10.0 deuteranopia), the
                    // weakest pair on the page; gold against the teal outflow total is fine.
                    borderColor: isIn ? COL.navy : COL.gold,
                    borderWidth: 2, pointRadius: 0, tension: 0.1, pointStyle: 'line', spanGaps: false
                });
            }
            return {
                dates: UF_DATES,
                recession: RECESSIONS.US,
                yLabel: 'Percent',
                valueFmt: function (v) { return v.toFixed(2) + '%'; },
                titleFmt: fmtShortMY,   // matches every other monthly chart on this page
                datasets: datasets
            };
        },
        source: function () {
            var st = state['unemployment-flows'];
            var base = 'Source: Bureau of Labor Statistics (BLS) Current Population Survey (CPS) labor force status flows, monthly and seasonally adjusted, individuals aged 16 and over. Rates are the author&rsquo;s calculation following Petrosky-Nadeau and Valletta (2020)';
            if ((st && st.detail ? st.detail : 'total') === 'comp') {
                return base + '. Each component is measured against the previous month&rsquo;s employment or unemployment level.';
            }
            return base + ': the inflow rate divides entries into unemployment by those not unemployed a month earlier, and the outflow rate divides exits from unemployment by those unemployed a month earlier.';
        }
    }],
    download: { href: 'assets/data/urate_flows_data.csv', label: 'Download data (CSV)', note: 'monthly unemployment rate, steady state, inflow and outflow rates and their components, since 1990, with suggested citation in the file header.' },
    technical: [
        { label: 'Definitions', html: '<p>Let u be the unemployment rate, &delta; the inflow rate, and f the outflow rate. The flows are measured between labor force statuses in consecutive months: EU and NU count workers moving into unemployment from employment and from outside the labor force, and UE and UN count workers moving out of unemployment to employment and to outside the labor force. With LF the labor force,</p><p style="text-align:center;">&delta;<sub>t</sub> = (NU<sub>t</sub> + EU<sub>t</sub>) / (LF<sub>t</sub> &middot; (1 &minus; u<sub>t&minus;1</sub>)),&nbsp;&nbsp;&nbsp; f<sub>t</sub> = (UE<sub>t</sub> + UN<sub>t</sub>) / (LF<sub>t</sub> &middot; u<sub>t&minus;1</sub>).</p><p>The two rates account for the change in the unemployment rate:</p><p style="text-align:center;">u<sub>t</sub> = u<sub>t&minus;1</sub> + &delta;<sub>t</sub>(1 &minus; u<sub>t&minus;1</sub>) &minus; f<sub>t</sub> &middot; u<sub>t&minus;1</sub> + &otilde;<sub>t</sub>.</p><p>The residual &otilde; collects transitions not captured by the four flow series and the effect of a labor force that changes size from month to month. Over the sample it averages about 0.01 percentage point in absolute value. Setting u<sub>t</sub> = u<sub>t&minus;1</sub> and dropping the residual gives the steady state approximation plotted on the first view,</p><p style="text-align:center;">u<sub>t</sub> &asymp; &delta;<sub>t</sub> / (&delta;<sub>t</sub> + f<sub>t</sub>).</p>' },
        { label: 'Components', html: '<p>Each aggregate rate is the sum of an employment-side component and a combined term involving non-participation flows (appendix B of Petrosky-Nadeau and Valletta 2020). The employment-side components use the previous month&rsquo;s level as their base,</p><p style="text-align:center;">&delta;<sup>eu</sup><sub>t</sub> = EU<sub>t</sub> / E<sub>t&minus;1</sub>,&nbsp;&nbsp;&nbsp; f<sup>ue</sup><sub>t</sub> = UE<sub>t</sub> / U<sub>t&minus;1</sub>,</p><p>where E is employment and U is unemployment. The combined terms are the difference between each aggregate rate and its employment-side component. They gather the flows between unemployment and outside the labor force together with the factor that rescales the previous month&rsquo;s labor force to the current month&rsquo;s.</p>' },
        { label: 'Data', html: '<p>Monthly, seasonally adjusted BLS series for individuals aged 16 and over: the labor force status flows LNS17400000 (employment to unemployment), LNS17600000 (not in the labor force to unemployment), LNS17100000 (unemployment to employment) and LNS17900000 (unemployment to not in the labor force), together with the employment and unemployment levels LNS12000000 and LNS13000000. The labor force is the sum of the two levels.</p><p>The sample begins in January 1990. BLS publishes the labor force status flows from February 1990 onward.</p><p>The Current Population Survey was not collected in October 2025, so no series is available for that month. Because the flow rates compare consecutive months, they are also undefined for November 2025. The lines break across the missing months rather than interpolating them.</p>' }
    ]
}
,

/* --- 6. Beveridge curve (NPN 2026-12-07; data: beveridge_data.js) --------- */
/* Ported from Macro Labor Lecture 2, "The model Beveridge curve against the data"
   (Course toolkit charts.html, modelBeveridge()). The figure, sliders and readout
   are drawn by the bev*() module (cat.bev), not by the generic chart path. */
{
    id: 'beveridge-curve',
    tab: 'Beveridge Curve',
    requires: ['BEV_DATES', 'BEV_U', 'BEV_V', 'BEV_CALIB'],
    heading: 'The Beveridge Curve: Job Openings and Unemployment',
    prose: [
        'The Beveridge curve plots job openings against unemployment, each as a share of the labor force. When employers step up hiring, openings rise and unemployment falls, tracing out a downward-sloping curve. A move <em>along</em> the curve reflects a change in the demand for workers relative to the pool of job seekers. A <em>shift</em> of the curve reflects a change in how often jobs end or in how readily job seekers and openings come together, called matching efficiency.',
        'The curve comes from a simple model of worker flows. Workers lose their jobs at the separation rate &delta;, and unemployed workers find jobs at a rate that rises with the number of openings per unemployed person, a measure called labor market tightness. Unemployment holds steady when the two flows balance. The readout applies this logic to any selected month: given that month&rsquo;s openings per unemployed person, it reports the unemployment rate the model would settle at in the long run.',
        'Since the curve is a steady-state, or long-run, relationship, months off the curve do not necessarily signal a shift. In the short run, unemployment adjusts slowly: in a recession openings fall first and unemployment catches up later, and in a recovery the reverse. As such, the data loop around the curve rather than slide along it.',
        'We use the curve of Bok and others (2022), built on the matching function of den Haan, Ramey and Watson (2000). Because no more than all job seekers can find a job in a month, the curve is steep at low unemployment and flat at high unemployment. In other words, pushing unemployment down from low levels takes ever more openings, while openings can fall a long way with little rise in unemployment. That shape was the basis for arguing in 2022 that a soft landing was possible. The coral and gold dots since March 2022 show what followed.',
        '<strong>Try this.</strong> Step back to July 2009. With about 0.15 openings per unemployed person, the curve puts unemployment at 11 percent, yet the actual rate was 9.5 percent and still rising. Then raise the separation rate or lower matching efficiency to shift the curve out, or change the curvature to see the steep end bend.'
    ],
    reference: 'References: den Haan, Ramey and Watson, 2000, &ldquo;Job Destruction and Propagation of Shocks,&rdquo; <em>American Economic Review</em> 90(3); Crust, Lansing and Petrosky-Nadeau, &ldquo;Reducing Inflation along a Nonlinear Phillips Curve,&rdquo; FRBSF Economic Letter 2023-17; Bok, Petrosky-Nadeau, Valletta and Yilma, &ldquo;<a href="https://www.frbsf.org/research-and-insights/publications/economic-letter/2022/08/finding-soft-landing-along-beveridge-curve/" target="_blank">Finding a Soft Landing along the Beveridge Curve</a>,&rdquo; FRBSF Economic Letter 2022-24; Bi, Traum, Woodward and Petrosky-Nadeau, 2025, &ldquo;Firm Search in the Labor Market: Evidence from Help-Wanted Advertisements,&rdquo; FRBSF Working Paper 2025-13.',
    hasCountry: false,
    bev: true,
    kpis: function () {
        var i = BEV_DATES.length - 1, th = BEV_V[i] / BEV_U[i];
        var m = fmtMonthYear(BEV_DATES[i] + '-01');
        return [
            { value: BEV_V[i].toFixed(1) + '%', label: 'Vacancy rate', note: m, color: 'navy' },
            { value: BEV_U[i].toFixed(1) + '%', label: 'Unemployment rate', note: m, color: 'teal' },
            { value: th.toFixed(2), label: 'Openings per unemployed person', note: 'Dec. 2000&ndash;Feb. 2020 average ' + BEV_CALIB.thetabar.toFixed(2), color: 'gray' }
        ];
    },
    charts: [],
    download: { href: 'assets/data/beveridge_tool_data.csv', label: 'Download the data (CSV)', note: 'monthly vacancy and unemployment rates since 1948, and the calibration' },
    technical: [
        { label: 'Model', html: '<p>Steady-state unemployment equates inflows, &delta;(1 &minus; <em>u</em>), with outflows, <em>f</em>(&theta;) <em>u</em>, so <em>u</em> = &delta; / (&delta; + <em>f</em>(&theta;)), where &theta; = <em>v</em>/<em>u</em> is openings per unemployed person and <em>f</em> the monthly job-finding rate. The den Haan&ndash;Ramey&ndash;Watson job-finding rate is <em>f</em>(&theta;) = (1 + (&chi;&theta;)<sup>&minus;&nu;</sup>)<sup>&minus;1/&nu;</sup>. A higher matching efficiency &chi; raises job finding at every &theta;; the curvature &nu; sets how sharply job finding levels off toward one. As <em>f</em> approaches one, the curve turns vertical at <em>u</em> = &delta; / (&delta; + 1).</p>' },
        { label: 'Parameters', html: '<p>The defaults are those of Bok and others (2022): &delta; = 2.9 percent a month, &chi; = 1.96 and &nu; = 1.00. They come from fitting the model by nonlinear least squares, choosing &chi; and &nu; to minimize the squared gaps between each month&rsquo;s unemployment rate and the curve&rsquo;s rate at that month&rsquo;s tightness. The separation rate &delta; is held fixed because the data cannot pin it down jointly with the other two (Crust, Lansing and Petrosky-Nadeau 2023). Over December 2000 to February 2020 (231 months), the curve accounts for 92 percent of the variation in the unemployment rate. The parameters stay fixed in this tool as new months of data arrive.</p>' },
        { label: 'Data', html: '<p>Unemployment rate: Bureau of Labor Statistics (BLS) Current Population Survey (CPS). Vacancy rate: Job Openings and Labor Turnover Survey (JOLTS) openings divided by the civilian labor force from December 2000; earlier months use the help-wanted index of Bi and others (2025), scaled to the same definition. This differs from the BLS <em>job openings rate</em>, which divides openings by employment plus openings. Both series are seasonally adjusted. The CPS was not collected in October 2025, so that month is missing.</p>' }
    ]
},

/* --- 7. Phillips curve (2026-12-09; data: phillips_data.js; plan: PHILLIPS_TOOL_PLAN.md) --------- */
/* Built like the Beveridge tab: the figure, sliders and readout are drawn by the pc*() module (cat.pc).
   hideUntilData: until the tab is released, the production data.html loads no phillips_data.js, so the
   tab is left out entirely (not shown as "soon"); mockups/phillips-tool/index.html loads it for review. */
{
    id: 'phillips-curve',
    tab: 'Phillips Curve',
    requires: ['PC_DATES', 'PC_UV', 'PC_PI', 'PC_EST'],
    hideUntilData: true,
    heading: 'The Phillips Curve: Inflation and Labor Market Tightness',
    prose: [
        'The Phillips curve relates inflation to how tight the labor market is. When job openings are plentiful relative to the number of people looking for work, employers compete harder for workers, wages rise faster, and higher labor costs pass into prices. Here, tightness is measured by the number of unemployed people per job opening, and inflation by core PCE prices, which leave out food and energy, over the previous 12 months.',
        'The curve&rsquo;s shape comes from hiring. Firms fill job openings through a frictional matching process, and the rate at which an opening is filled falls as openings multiply relative to the pool of job seekers. Each hire then takes longer and costs more, and firms pass part of that cost into prices. The cost of a hire climbs as openings multiply, so plotted against unemployed people per opening the curve is steep when there are few and flattens toward a floor of about 0.9 percent when there are many. How sharply it bends is set by the curvature of the matching function, &nu;, the same kind of function that shapes the Beveridge curve.',
        'A move <em>along</em> the curve reflects a change in labor market tightness. A <em>shift</em> of the curve reflects other forces that move inflation at a given tightness, such as expected inflation, &pi;*, or supply shocks to energy, goods or housing costs. The months do not sit on the curve. Inflation is measured over 12 months while tightness is a single month, so measured inflation trails changes in tightness, and other forces push it above or below the curve. A typical month misses the curve by about 0.6 percentage point.',
        'The curve follows Crust, Lansing and Petrosky-Nadeau (2023), with &gamma; and the constant estimated on the months from December 2000 to May 2026. In early 2022, unemployment was low and job openings were at a record high, which placed the economy on the steep part of the curve. The coral dots show inflation coming down quickly as openings fell, with little rise in unemployment. Since late 2025, the gold dots have moved back up and to the left; the thin line traces the months since November 2025.',
        '<strong>Try this.</strong> Step back to December 2019. There were 0.87 unemployed people per job opening, a slightly tighter labor market than in October 2026, yet core PCE inflation was 1.5 percent, about 1.4 points below the curve. In October 2026 it was 3.3 percent, 0.5 point above. Now lower the matching curvature &nu; to 0.70. The curve bends more sharply and comes within about 0.3 point of both March 2022 and October 2026, but it puts December 2019 at 3.3 percent, far above what that month delivered. No single curve fits every episode.'
    ],
    reference: 'References: den Haan, Ramey and Watson, 2000, &ldquo;Job Destruction and Propagation of Shocks,&rdquo; <em>American Economic Review</em> 90(3); Bok, Petrosky-Nadeau, Valletta and Yilma, 2022, &ldquo;Finding a Soft Landing along the Beveridge Curve,&rdquo; FRBSF Economic Letter 2022-24; Crust, Lansing and Petrosky-Nadeau, 2023, &ldquo;<a href="https://www.frbsf.org/research-and-insights/publications/economic-letter/2023/07/reducing-inflation-along-nonlinear-phillips-curve/" target="_blank">Reducing Inflation along a Nonlinear Phillips Curve</a>,&rdquo; FRBSF Economic Letter 2023-17.',
    hasCountry: false,
    pc: true,
    kpis: function () {
        var i = PC_DATES.length - 1, m = fmtMonthYear(PC_DATES[i] + '-01');
        var pR = Math.round(PC_PI[i] * 10) / 10, cR = Math.round(pcCurve(1 / PC_UV[i], PC_DEF) * 10) / 10, gap = Math.round((pR - cR) * 10) / 10;
        return [
            { value: PC_PI[i].toFixed(1) + '%', label: 'Core PCE inflation', note: m, color: 'navy' },
            { value: PC_UV[i].toFixed(2), label: 'Unemployed people per job opening', note: m, color: 'teal' },
            { value: Math.abs(gap).toFixed(1) + '&nbsp;pt', label: gap === 0 ? 'from the curve' : (gap > 0 ? 'above' : 'below') + ' the curve', note: 'typical gap ' + PC_EST.rmse_pt.toFixed(1) + ' pt', color: 'gray' }
        ];
    },
    charts: [],
    download: { href: 'assets/data/phillips_tool_data.csv', label: 'Download the data (CSV)', note: 'monthly core PCE inflation and unemployed per job opening since December 2000, and the curve' },
    technical: [
        { label: 'Model', html: '<p>Following Crust, Lansing and Petrosky-Nadeau (2023), inflation is &pi; = &pi;* + &gamma;/<em>q</em>(&theta;) &minus; <span style="text-decoration:overline">mc</span>, where &theta; = <em>V</em>/<em>U</em> is job openings per unemployed person and <em>q</em>(&theta;) = (&chi;<sup>&minus;&nu;</sup> + &theta;<sup>&nu;</sup>)<sup>&minus;1/&nu;</sup> is the rate at which an opening is filled under the den Haan&ndash;Ramey&ndash;Watson matching function. The hiring cost 1/<em>q</em>(&theta;) rises with tightness, and the matching parameters &chi; and &nu; set its curvature, which the Phillips curve inherits. &gamma; sets how strongly that cost, and so tightness, passes into inflation: it is the slope of the curve with respect to 1/<em>q</em>(&theta;), and with &nu; = 1 the slope of a linear Phillips curve in job openings per unemployed person. &pi;* is expected inflation and <span style="text-decoration:overline">mc</span> a constant. When &gamma; or &nu; changes, the tool resets <span style="text-decoration:overline">mc</span> so the curve keeps its value at the December 2000 to February 2020 average tightness (0.57 openings per unemployed person, or 1.77 unemployed per opening, where the default curve gives 1.82 percent): those two sliders change the curve&rsquo;s shape, and &pi;* moves its level.</p>' },
        { label: 'Parameters', html: '<p>Expected inflation is fixed at &pi;* = 2 percent. The matching parameters, &chi; = 2.33 and &nu; = 1.15, come from fitting the Beveridge curve over 2007 to 2020 with a monthly separation rate of 3.57 percent. The sensitivity of inflation to tightness, &gamma; = 2.01, and the constant, <span style="text-decoration:overline">mc</span> = 2.01, are then estimated by nonlinear least squares on core PCE inflation from December 2000 to May 2026, where the curve accounts for about 65 percent of the variation. The parameters stay fixed as new months of data arrive. The typical miss (root mean squared error) since December 2000 is 0.6 percentage point. The Beveridge Curve tab uses a different matching function, that of Bok and others (2022), and an earlier version of this curve, fitted in 2023, appears in the December 2026 Economic Post.</p>' },
        { label: 'Data', html: '<p>Unemployed people per job opening: Current Population Survey (CPS) unemployed divided by Job Openings and Labor Turnover Survey (JOLTS) openings, both from the Bureau of Labor Statistics, from December 2000, when JOLTS begins. Core PCE inflation: the price index for personal consumption expenditures excluding food and energy, Bureau of Economic Analysis, percent change from 12 months earlier. All series are seasonally adjusted. The Federal Reserve&rsquo;s 2 percent goal applies to headline PCE inflation; the line is drawn for reference. The CPS was not collected in October 2025, so that month is missing.</p>' }
    ]
}

]; /* end CATEGORIES */
/* a tab marked hideUntilData is left out (not shown as "soon") while its data file is not loaded:
   used to hold a built tab back from the live page (Phillips Curve, 2026-12-09) */
CATEGORIES = CATEGORIES.filter(function (c) { return !c.hideUntilData || hasData(c); });

/* =====================================================================
   RENDERING
   ===================================================================== */
/* ---------- Plotly renderer (stage 1: Breakeven Payrolls, NPN 2026-11-10) ----------
   A chart opts in with renderer:'plotly' and a plotly(spec, ctx) -> {data, layout}
   function. It receives the same buildSpec() output the Chart.js path draws (range
   window, smoothing, drift and projection already applied), so the shell's state,
   controls, deep links and analytics are shared. Layout after the LAMP data pages
   (Oct 27): figure on the page, units label above the plot, a legend fitted so it
   never covers that label, direct end labels, one hover readout per month. */
var PL = { ink: '#333333', muted: '#666666', axis: '#b5b5b5', grid: '#ececec' };
function usesPlotly(chartSpec) { return chartSpec.renderer === 'plotly' && typeof window.Plotly !== 'undefined'; }
function plNarrow() { return window.matchMedia('(max-width: 640px)').matches; }
function plOk(v) { return v !== null && v !== undefined && !isNaN(v); }

/* Legend rows on wide screens, measured in the page font against the plot width:
   entries a fixed width apart when they fit on one row, packed to their text when
   they do not. Plotly does not grow the top margin when a legend wraps, so the
   caller adds a row's height per extra row (LAMP's legendFit, Oct 27). */
var PL_ENTRY = 190, PL_SWATCH = 48, PL_ROW = 22, plMeasure = null;
function plTextWidth(t) {
    if (!plMeasure) plMeasure = document.createElement('canvas').getContext('2d');
    plMeasure.font = '13px ' + FONT;
    return plMeasure.measureText(t).width;
}
function plLegendFit(names, plotW) {
    var fitsEntry = names.every(function (nm) { return plTextWidth(nm) <= PL_ENTRY - 12; });
    if (fitsEntry && names.length * (PL_ENTRY + PL_SWATCH) <= plotW) return { rows: 1, entrywidth: PL_ENTRY };
    var rows = 1, used = 0;
    names.forEach(function (n) {
        var w = plTextWidth(n) + PL_SWATCH;
        if (used && used + w > plotW) { rows++; used = 0; }
        used += w;
    });
    return { rows: rows, entrywidth: 0 };
}
function plDash(d) { return (!d || !d.length) ? 'solid' : (d[0] <= 3 ? 'dot' : 'dash'); }
function plDateShift(iso, days) { return new Date(new Date(iso).getTime() + days * 864e5).toISOString().slice(0, 10); }

/* Breakeven figure. Series are recognised by the flags build() sets on its datasets
   (isPayroll, isPrior, isMA, isProjection, isDriftOverlay); colors are build()'s own. */
function breakevenLegendName(ds, isCA) {
    if (ds.isPayroll) return isCA ? 'SEPH employment, monthly' : 'Payrolls, monthly';
    if (ds.isPrior) return 'Prior estimate';
    if (ds.isMA) return ds.maWindow + '-month average';
    var lr = ds.label.indexOf('Long-run') === 0;
    return ds.isDriftOverlay ? (lr ? 'Long-run, 36-month drift' : 'Short-run, 36-month drift')
                             : (lr ? 'Long-run breakeven' : 'Short-run breakeven');
}
function plotlyBreakeven(spec, ctx) {
    var narrow = ctx.narrow, isCA = ctx.country === 'CA';
    var X = spec.dates, n = X.length;
    var nowIdx = spec.histEnd ? X.indexOf(spec.histEnd) : n - 1;
    var ds = spec.datasets;
    var find = function (f) { return ds.filter(f)[0] || null; };
    var pay = find(function (d) { return d.isPayroll; });
    var prior = find(function (d) { return d.isPrior; });
    var ma = find(function (d) { return d.isMA; });
    var lrH = find(function (d) { return d.label === 'Long-run breakeven'; });
    var srH = find(function (d) { return d.label === 'Short-run breakeven'; });
    var lrP = find(function (d) { return d.label === 'Long-run breakeven (projected)'; });
    var srP = find(function (d) { return d.label === 'Short-run breakeven (projected)'; });
    var hasProj = !!(lrP && lrP.data.some(plOk));
    var drift = ds.filter(function (d) { return d.isDriftOverlay; });

    /* traces: bars first, then lines drawn back to front (Chart.js `order`: lower = on top) */
    var data = [];
    /* bars colored per point (blue, red when negative); the legend swatch is a separate
       legend-only trace, since Plotly would otherwise take the first bar's color */
    var payName = breakevenLegendName(pay, isCA);
    data.push({ type: 'bar', name: payName, x: X, y: pay.data, hoverinfo: 'skip', showlegend: false, legendgroup: 'pay',
                marker: { color: pay.backgroundColor, line: { color: pay.borderColor, width: 1 } } });
    data.push({ type: 'bar', name: payName, x: [X[0]], y: [null], hoverinfo: 'skip', legendgroup: 'pay', legendrank: 1,
                marker: { color: 'rgba(44,90,160,' + (ma ? 0.18 : 0.3) + ')', line: { color: 'rgba(44,90,160,0.45)', width: 1 } } });
    if (prior) {
        data.push({ type: 'bar', name: 'Prior estimate', x: X, y: prior.data, hoverinfo: 'skip', legendrank: 2,
                    marker: { color: 'rgba(0,0,0,0)', line: { color: 'rgba(120,120,120,0.9)', width: 1.25 } } });
    }
    var lines = ds.filter(function (d) { return d.type === 'line'; }).slice()
        .sort(function (a, b) { return (b.order || 0) - (a.order || 0); });
    lines.forEach(function (d) {
        var name = breakevenLegendName(d, isCA);
        var projected = d.isProjection || /projected/.test(d.label);
        var rank = d.isMA ? 3 : d.isDriftOverlay ? (d.label.indexOf('Long-run') === 0 ? 7 : 6) : (d.label.indexOf('Long-run') === 0 ? 5 : 4);
        data.push({ type: 'scatter', mode: 'lines', name: name, x: X, y: d.data, legendgroup: name, legendrank: rank,
                    showlegend: !projected, hoverinfo: 'skip', connectgaps: false,
                    line: { color: d.borderColor, width: d.borderWidth || 2, dash: plDash(d.borderDash), shape: 'spline', smoothing: 0.3 } });
    });

    /* one hover readout per month: a colored square for identity, values in ink */
    var fmt = spec.valueFmt;
    var sq = function (c) { return '<span style="color:' + c + '">&#9632;</span> '; };
    var row = function (c, name, v, tag) { return plOk(v) ? '<br>' + sq(c) + name + ': ' + fmt(v) + (tag || '') : ''; };
    var barKey = 'rgba(44,90,160,0.55)';
    var text = X.map(function (d, i) {
        var after = i > nowIdx, tag = after ? ' (projected)' : '';
        var s = '<b>' + fmtMonthYear(d) + '</b>';
        if (!after) {
            var pv = pay.data[i];
            s += row(barKey, isCA ? 'SEPH employment' : 'Payrolls', pv);
            if (prior && plOk(prior.data[i]) && plOk(pv)) {
                var dlt = pv - prior.data[i];
                s += '<br><span style="color:' + PL.muted + '">&nbsp;&nbsp;&nbsp;revised from ' + fmt(prior.data[i]) +
                     ' (' + (dlt >= 0 ? '+' : '') + fmt(dlt) + ')</span>';
            }
            if (ma) s += row(ma.borderColor, ma.maWindow + '-month average', ma.data[i]);
        }
        s += row(COL.gold, 'Short-run breakeven', (after && srP ? srP : srH).data[i], tag);
        s += row(COL.navy, 'Long-run breakeven', (after && lrP ? lrP : lrH).data[i], tag);
        drift.forEach(function (dd) {
            var proj = /projected/.test(dd.label);
            if (proj === after && plOk(dd.data[i])) s += row(dd.borderColor, breakevenLegendName(dd, isCA), dd.data[i], tag);
        });
        return s;
    });
    var anchorY = X.map(function (d, i) {
        var v = (i > nowIdx && lrP) ? lrP.data[i] : lrH.data[i];
        return plOk(v) ? v : 0;
    });
    data.push({ type: 'scatter', mode: 'markers', x: X, y: anchorY, text: text, showlegend: false,
                hovertemplate: '%{text}<extra></extra>', marker: { opacity: 0, size: 1 } });

    /* y range: the visible data, padded; the US never extends past +/-1,000 (2020 runs off in All) */
    var vis = [];
    data.forEach(function (t) { if (t.type !== 'scatter' || t.mode === 'lines') t.y.forEach(function (v) { if (plOk(v)) vis.push(v); }); });   // skips the hover-anchor markers
    var capLo = spec.yCapMin != null ? spec.yCapMin : -Infinity, capHi = spec.yCapMax != null ? spec.yCapMax : Infinity;
    var lo = Math.max(capLo, Math.min(0, Math.min.apply(null, vis))), hi = Math.min(capHi, Math.max.apply(null, vis));
    var span = hi - lo, pad = span * 0.08;
    var mag = Math.pow(10, Math.floor(Math.log10(span / 5 || 1)));
    var step = [1, 2, 2.5, 5, 10].map(function (m) { return m * mag; }).filter(function (s) { return span / s <= 8; })[0] || 10 * mag;
    var yr = [Math.max(capLo, lo - pad), Math.min(capHi, hi + pad)];

    var names = data.filter(function (t) { return t.showlegend !== false && t.name; }).map(function (t) { return t.name; })
        .filter(function (v, i, a) { return a.indexOf(v) === i; });
    var fit = plLegendFit(names, (ctx.width || 1100) - 56 - 84);
    var extra = narrow ? 0 : (fit.rows - 1) * PL_ROW;
    var xr = [plDateShift(X[0], -15.5), plDateShift(X[n - 1], 15.5)];
    var years = (new Date(xr[1]) - new Date(xr[0])) / 3.156e10;

    var shapes = [], ann = [{ text: spec.yLabel, xref: 'paper', yref: 'paper', x: 0, y: 1, xanchor: 'left', yanchor: 'bottom',
                             yshift: narrow ? 8 : 34 + extra, showarrow: false, font: { color: PL.muted, size: narrow ? 12 : 13 } }];
    if (ctx.calcSel && X.indexOf(ctx.calcSel) >= 0) {   /* the month loaded in the calculator below */
        shapes.push({ type: 'rect', xref: 'x', yref: 'paper', x0: plDateShift(ctx.calcSel, -15), x1: plDateShift(ctx.calcSel, 15),
                      y0: 0, y1: 1, fillcolor: 'rgba(0,131,126,0.13)', line: { width: 0 }, layer: 'below' });
    }
    if (hasProj) {
        shapes.push({ type: 'line', xref: 'x', yref: 'paper', x0: spec.histEnd, x1: spec.histEnd, y0: 0, y1: 1,
                      line: { color: PL.axis, width: 1, dash: 'dot' }, layer: 'below' });
        ann.push({ text: 'Projection', xref: 'x', yref: 'paper', x: spec.histEnd, y: 0, xanchor: 'left', yanchor: 'bottom',
                   xshift: 6, yshift: 4, showarrow: false, font: { color: PL.muted, size: narrow ? 11 : 12 } });
    }
    /* direct labels at the line ends (wide screens), nudged apart when the lines meet */
    if (!narrow) {
        var last = function (d) { if (!d) return null; for (var i = n - 1; i >= 0; i--) if (plOk(d.data[i])) return { i: i, v: d.data[i] }; return null; };
        var srE = last(hasProj ? srP : srH), lrE = last(hasProj ? lrP : lrH);
        if (srE && lrE) {
            var gap = (yr[1] - yr[0]) * 0.05, nudge = Math.abs(srE.v - lrE.v) < gap ? 8 : 0;
            ann.push({ text: 'Short-run', x: X[srE.i], y: srE.v, xanchor: 'left', xshift: 8, yshift: srE.v < lrE.v ? -nudge : nudge,
                       showarrow: false, font: { color: COL.gold, size: 12 } },
                     { text: 'Long-run', x: X[lrE.i], y: lrE.v, xanchor: 'left', xshift: 8, yshift: lrE.v <= srE.v ? -nudge : nudge,
                       showarrow: false, font: { color: COL.navy, size: 12 } });
        }
    }

    var layout = {
        font: { family: FONT, size: narrow ? 12 : 13, color: PL.ink },
        paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: 'rgba(0,0,0,0)',
        height: narrow ? 340 + 24 * names.length : 460 + extra,
        margin: narrow ? { l: 44, r: 10, t: 34, b: 40 + 24 * names.length } : { l: 56, r: 84, t: 64 + extra, b: 36 },
        hovermode: 'x', dragmode: false, bargap: 0.25, barmode: 'overlay',
        hoverlabel: { bgcolor: 'white', bordercolor: PL.axis, align: 'left', font: { family: FONT, size: 13, color: PL.ink } },
        showlegend: true,
        legend: narrow
            ? { orientation: 'v', x: 0, y: -0.08, yanchor: 'top', font: { size: 12, color: PL.ink }, tracegroupgap: 2,
                itemclick: false, itemdoubleclick: false }
            : { orientation: 'h', x: 0, y: 1, yanchor: 'bottom', entrywidth: fit.entrywidth, entrywidthmode: 'pixels', font: { color: PL.ink },
                itemclick: false, itemdoubleclick: false },
        xaxis: { type: 'date', range: xr, fixedrange: true, showgrid: false, linecolor: PL.axis, ticks: 'outside', tickcolor: PL.axis,
                 tickfont: { color: PL.muted }, tickformat: '%Y', dtick: years > 8 ? 'M24' : 'M12', ticklabelmode: 'period',
                 showspikes: true, spikemode: 'across', spikesnap: 'cursor', spikecolor: PL.axis, spikethickness: 1, spikedash: 'solid',
                 hoverformat: '%B %Y' },
        yaxis: { range: yr, dtick: step, fixedrange: true, gridcolor: PL.grid, gridwidth: 1, zeroline: true, zerolinecolor: PL.axis,
                 zerolinewidth: 1, showline: false, tickfont: { color: PL.muted } },
        shapes: shapes, annotations: ann
    };
    return { data: data, layout: layout, legendRows: narrow ? 0 : fit.rows };
}

/* ---------- Generic Plotly figures (stage 2, NPN 2026-11-10) ----------
   plotlyLines(): any time-series line chart from its buildSpec() output.
   plotlyBars():  the categorical horizontal-bar panels. Colors, labels and data are the
   chart's own; only the drawing changes. */
var PL_CFG = { responsive: true, displayModeBar: false, scrollZoom: false };
function plNiceStep(span) {
    var mag = Math.pow(10, Math.floor(Math.log10(span / 5 || 1)));
    return [1, 2, 2.5, 5, 10].map(function (m) { return m * mag; }).filter(function (s) { return span / s <= 9; })[0] || 10 * mag;
}
function plYearTicks(years) { return years > 45 ? 'M120' : years > 22 ? 'M60' : years > 9 ? 'M24' : 'M12'; }
function plRow(color, name, txt) { return '<br><span style="color:' + color + '">&#9632;</span> ' + name + ': ' + txt; }

function plotlyLines(spec, ctx, chartSpec) {
    var narrow = ctx.narrow, X = spec.dates, n = X.length;
    var ds = spec.datasets.filter(function (d) { return d && d.data; });
    var useEnd = !!spec.endLabels && !narrow;
    var fmt = spec.valueFmt || function (v) { return String(v); };
    var titleFmt = spec.titleFmt || fmtMonthYear;

    /* x window: the slider's, else the data's, padded half a period each side */
    var halfDays = n > 1 ? (new Date(X[1]) - new Date(X[0])) / 864e5 / 2 : 15;
    var xr = ctx.xRange ? [ctx.xRange[0], ctx.xRange[1]] : [plDateShift(X[0], -halfDays), plDateShift(X[n - 1], halfDays)];
    var t0 = new Date(xr[0]).getTime(), t1 = new Date(xr[1]).getTime();
    var inWin = X.map(function (d) { var t = new Date(d).getTime(); return t >= t0 && t <= t1; });

    /* traces: drawn back to front by Chart.js `order` (lower = on top), stable */
    var idx = ds.map(function (d, i) { return i; }).sort(function (a, b) { return ((ds[b].order || 0) - (ds[a].order || 0)) || (a - b); });
    var data = [], srcOf = [];
    idx.forEach(function (i) {
        var d = ds[i];
        var t = { type: 'scatter', mode: 'lines', name: d.label, x: X, y: d.data, hoverinfo: 'skip', legendrank: i + 1,
                  connectgaps: !!d.spanGaps, showlegend: !useEnd,
                  line: { color: d.borderColor, width: d.borderWidth || 2, dash: plDash(d.borderDash) } };
        if (d.fill === '-1' && srcOf.length && srcOf[srcOf.length - 1] === i - 1) {
            t.fill = 'tonexty'; t.fillcolor = d.backgroundColor || 'rgba(0,0,0,0.06)';
        }
        data.push(t); srcOf.push(i);
    });

    /* y range: fixed when the chart sets both bounds, else the visible window, padded */
    var yr;
    if (spec.yMin != null && spec.yMax != null) {
        yr = [spec.yMin, spec.yMax];
    } else {
        var vis = [];
        ds.forEach(function (d) { d.data.forEach(function (v, k) { if (inWin[k] && plOk(v)) vis.push(v); }); });
        if (!vis.length) vis = [0, 1];
        var lo = Math.min.apply(null, vis), hi = Math.max.apply(null, vis), pad = (hi - lo || 1) * 0.07;
        var lo2 = (lo >= 0 && lo - pad < 0) ? 0 : lo - pad;   /* a non-negative series never dips below 0 */
        yr = [spec.yMin != null ? spec.yMin : lo2, spec.yMax != null ? spec.yMax : hi + pad];
    }
    var step = plNiceStep(yr[1] - yr[0]);

    /* one hover readout per period, in legend order */
    var text = X.map(function (d, k) {
        var s = '<b>' + titleFmt(d) + '</b>';
        ds.forEach(function (dd) { if (plOk(dd.data[k])) s += plRow(dd.borderColor, dd.label, fmt(dd.data[k])); });
        return s;
    });
    var anchorY = X.map(function (d, k) {
        for (var q = 0; q < ds.length; q++) if (plOk(ds[q].data[k])) return Math.min(yr[1], Math.max(yr[0], ds[q].data[k]));
        return (yr[0] + yr[1]) / 2;
    });
    data.push({ type: 'scatter', mode: 'markers', x: X, y: anchorY, text: text, showlegend: false,
                hovertemplate: '%{text}<extra></extra>', marker: { opacity: 0, size: 1 } });

    var names = data.filter(function (t) { return t.showlegend !== false && t.name; }).map(function (t) { return t.name; });
    var legendOn = names.length > 0;
    var right = useEnd ? 118 : 24;
    var fit = plLegendFit(names, (ctx.width || 1100) - 56 - right);
    var extra = (narrow || !legendOn) ? 0 : (fit.rows - 1) * PL_ROW;
    var top = narrow ? 34 : (legendOn ? 64 + extra : 34);
    var height = narrow ? 340 + 24 * names.length : 460 + extra;
    var bottom = narrow ? 40 + 24 * names.length : 36;

    var shapes = [], ann = [{ text: spec.yLabel || '', xref: 'paper', yref: 'paper', x: 0, y: 1, xanchor: 'left', yanchor: 'bottom',
                             yshift: (narrow || !legendOn) ? 8 : 34 + extra, showarrow: false, font: { color: PL.muted, size: narrow ? 12 : 13 } }];
    (spec.recession || []).forEach(function (b) {
        if (new Date(b[1]).getTime() < t0 || new Date(b[0]).getTime() > t1) return;
        shapes.push({ type: 'rect', xref: 'x', yref: 'paper', x0: b[0], x1: b[1], y0: 0, y1: 1,
                      fillcolor: 'rgba(90,90,90,0.10)', line: { width: 0 }, layer: 'below' });
    });
    /* a dashed series named "Projection..." starts a projection: mark it once, as on breakeven */
    ds.forEach(function (d) {
        if (!/^Projection/.test(d.label) || !d.borderDash) return;
        for (var k = 0; k < n; k++) if (plOk(d.data[k])) {
            if (!inWin[k]) break;
            shapes.push({ type: 'line', xref: 'x', yref: 'paper', x0: X[k], x1: X[k], y0: 0, y1: 1, line: { color: PL.axis, width: 1, dash: 'dot' }, layer: 'below' });
            var late = (new Date(X[k]).getTime() - t0) / (t1 - t0) > 0.75 && narrow;   /* keep the label inside a phone-width plot */
            ann.push({ text: 'Projection', xref: 'x', yref: 'paper', x: X[k], y: 0, xanchor: late ? 'right' : 'left', yanchor: 'bottom',
                       xshift: late ? -6 : 6, yshift: 4, showarrow: false, font: { color: PL.muted, size: narrow ? 11 : 12 } });
            break;
        }
    });
    /* direct end labels (dense views, desktop): each series' last visible point, pushed apart */
    if (useEnd) {
        var plotH = height - top - bottom, gap = 14, pts = [];
        ds.forEach(function (d) {
            for (var k = n - 1; k >= 0; k--) if (inWin[k] && plOk(d.data[k])) {
                pts.push({ py: (1 - (d.data[k] - yr[0]) / (yr[1] - yr[0])) * plotH, text: d.label, color: d.borderColor }); break;
            }
        });
        pts.sort(function (a, b) { return a.py - b.py; });
        for (var q = 1; q < pts.length; q++) if (pts[q].py - pts[q - 1].py < gap) pts[q].py = pts[q - 1].py + gap;
        var over = pts.length ? pts[pts.length - 1].py - plotH : 0;
        if (over > 0) pts.forEach(function (p) { p.py -= over; });
        pts.forEach(function (p) {
            ann.push({ text: p.text, xref: 'paper', yref: 'paper', x: 1, y: 1 - p.py / plotH, xanchor: 'left', yanchor: 'middle', xshift: 6,
                       showarrow: false, font: { color: p.color, size: 12 } });
        });
    }

    var years = (t1 - t0) / 3.156e10;
    var layout = {
        font: { family: FONT, size: narrow ? 12 : 13, color: PL.ink },
        paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: 'rgba(0,0,0,0)',
        height: height, margin: narrow ? { l: 44, r: 10, t: top, b: bottom } : { l: 56, r: right, t: top, b: bottom },
        hovermode: 'x', dragmode: false,
        hoverlabel: { bgcolor: 'white', bordercolor: PL.axis, align: 'left', font: { family: FONT, size: 13, color: PL.ink } },
        showlegend: legendOn,
        legend: narrow
            ? { orientation: 'v', x: 0, y: -0.08, yanchor: 'top', font: { size: 12, color: PL.ink }, tracegroupgap: 2, itemclick: false, itemdoubleclick: false, traceorder: 'normal' }
            : { orientation: 'h', x: 0, y: 1, yanchor: 'bottom', entrywidth: fit.entrywidth, entrywidthmode: 'pixels', font: { color: PL.ink },
                itemclick: false, itemdoubleclick: false, traceorder: 'normal' },
        xaxis: { type: 'date', range: xr, fixedrange: true, showgrid: false, linecolor: PL.axis, ticks: 'outside', tickcolor: PL.axis,
                 tickfont: { color: PL.muted }, tickformat: '%Y', dtick: plYearTicks(years), tick0: '2000-01-01',
                 showspikes: true, spikemode: 'across', spikesnap: 'cursor', spikecolor: PL.axis, spikethickness: 1, spikedash: 'solid' },
        yaxis: { range: yr, dtick: step, fixedrange: true, gridcolor: PL.grid, gridwidth: 1, zeroline: yr[0] < 0 && yr[1] > 0,
                 zerolinecolor: PL.axis, zerolinewidth: 1, showline: false, tickfont: { color: PL.muted } },
        shapes: shapes, annotations: ann
    };
    return { data: data, layout: layout, legendRows: (narrow || !legendOn) ? 0 : fit.rows };
}

/* Horizontal bar panel (categories top to bottom in the spec's order). Stacked when the
   datasets carry a `stack`, grouped otherwise. One readout per group. */
function plotlyBars(spec, ctx, panel, panelIndex) {
    var narrow = ctx.narrow, stacked = spec.datasets.some(function (d) { return d.stack; });
    /* Chart.js `order` sets the legend, readout and bar order (lower first); match it */
    var cats = spec.labels, ds = spec.datasets.slice().sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
    var sgn = function (v) { return (v >= 0 ? '+' : '') + v.toFixed(2) + ' pp'; };
    var data = ds.map(function (d, i) {
        return { type: 'bar', orientation: 'h', name: d.label, y: cats, x: d.data, hoverinfo: 'skip', legendrank: i + 1,
                 marker: { color: d.backgroundColor } };
    });
    var text = cats.map(function (c, k) {
        var s = '<b>' + c + '</b>', tot = 0;
        ds.forEach(function (d) { s += plRow(d.backgroundColor, d.label.replace(/ \(.*\)$/, ''), sgn(d.data[k])); tot += d.data[k]; });
        if (stacked) s += '<br>Total: ' + sgn(tot);
        return s;
    });
    data.push({ type: 'scatter', mode: 'markers', y: cats, x: cats.map(function () { return 0; }), text: text,
                showlegend: false, hovertemplate: '%{text}<extra></extra>', marker: { opacity: 0, size: 1 } });
    var vals = [];
    if (stacked) {
        cats.forEach(function (c, k) {
            var pos = 0, neg = 0;
            ds.forEach(function (d) { var v = d.data[k] || 0; if (v >= 0) pos += v; else neg += v; });
            vals.push(pos, neg);
        });
    } else ds.forEach(function (d) { d.data.forEach(function (v) { if (plOk(v)) vals.push(v); }); });
    var lo = Math.min(0, Math.min.apply(null, vals)), hi = Math.max(0, Math.max.apply(null, vals)), pad = (hi - lo || 1) * 0.08;
    var xr = [lo - pad, hi + pad];
    var names = ds.map(function (d) { return d.label; });
    var showCats = panelIndex === 0 || ctx.stacked;
    var fit = plLegendFit(names, (ctx.width || 520) - 16);
    var legendH = narrow ? 24 * names.length : 22 * fit.rows;
    var rowsH = Math.max(150, cats.length * (cats.length > 6 ? 30 : 40));
    return {
        data: data, legendRows: fit.rows,
        layout: {
            font: { family: FONT, size: narrow ? 12 : 13, color: PL.ink },
            paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: 'rgba(0,0,0,0)',
            height: rowsH + legendH + 80,
            margin: { l: showCats ? 96 : 16, r: 16, t: legendH + 14, b: 56 },
            barmode: stacked ? 'relative' : 'group', bargap: 0.3, bargroupgap: 0.08,
            hovermode: 'y', dragmode: false,
            hoverlabel: { bgcolor: 'white', bordercolor: PL.axis, align: 'left', font: { family: FONT, size: 13, color: PL.ink } },
            showlegend: true,
            legend: { orientation: 'h', x: 0, y: 1, yanchor: 'bottom', entrywidth: narrow ? 0 : fit.entrywidth, entrywidthmode: 'pixels',
                      font: { size: 12, color: PL.ink }, itemclick: false, itemdoubleclick: false, traceorder: 'normal' },
            xaxis: { range: xr, fixedrange: true, dtick: plNiceStep(xr[1] - xr[0]), gridcolor: PL.grid, zeroline: true, zerolinecolor: PL.axis,
                     zerolinewidth: 1, tickfont: { color: PL.muted }, ticksuffix: '',
                     title: { text: panel.xTitle ? panel.xTitle(spec) : '', font: { size: 12, color: PL.muted }, standoff: 8 } },
            yaxis: { type: 'category', autorange: 'reversed', fixedrange: true, showgrid: false, showticklabels: showCats,
                     tickfont: { color: PL.ink }, ticks: '' }
        }
    };
}

/* Adapter: the dual-handle range slider sets chart.options.scales.x.min/max and calls
   chart.update(); for a Plotly entry that becomes a redraw at the new x window. */
function plotlySliderShim(cat, chartSpec, entry) {
    return {
        options: { scales: { x: {} } },
        update: function () {
            var x = this.options.scales.x;
            entry.xRange = (x.min && x.max) ? [x.min, x.max] : null;
            renderPlotlyEntry(cat, chartSpec, entry);
        }
    };
}
function plotlySetupSlider(cat, chartSpec, entry) {
    var sp = buildSpec(cat, chartSpec);
    entry.histEnd = sp.histEnd;
    entry.applyPreset = setupRangeSlider(entry.prefix, plotlySliderShim(cat, chartSpec, entry), sp.dates, sp.histEnd, entry);
}

/* Create a Plotly entry: panels, slider charts (the slider and its preset buttons are wired
   as on the Chart.js path), or a plain chart. */
function buildPlotlyChart(cat, chartSpec, prefix) {
    var pEntry = { plotly: true, spec: chartSpec, prefix: prefix, applyPreset: null };
    if (chartSpec.panels) pEntry.panelIds = chartSpec.panels.map(function (p) { return p.id; });
    state[cat.id].charts[chartSpec.id] = pEntry;
    if (!chartSpec.rangeSlider) { renderPlotlyEntry(cat, chartSpec, pEntry); return; }
    var pCard = document.querySelector('#panel-' + cat.id + ' .dashboard-chart-card[data-chart="' + chartSpec.id + '"]');
    pEntry.clearPresets = function () {
        pCard.querySelectorAll('.dash-preset').forEach(function (b) { b.classList.remove('active'); b.setAttribute('aria-pressed', 'false'); });
    };
    plotlySetupSlider(cat, chartSpec, pEntry);   /* draws */
    pCard.querySelectorAll('.dash-preset').forEach(function (btn) {
        btn.addEventListener('click', function () {
            var y = btn.dataset.years;
            if (y === 'null') pEntry.applyPreset(null);
            else if (y === 'HIST') pEntry.applyPreset('HIST');
            else pEntry.applyPreset(parseInt(y, 10));
            pCard.querySelectorAll('.dash-preset').forEach(function (b) {
                b.classList.toggle('active', b === btn);
                b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
            });
        });
    });
}

/* Note line under the breakeven figure (the Source line stays chartSpec.source). */
function breakevenNote(country, st, spec) {
    var isCA = country === 'CA';
    var avg = st.smoothing ? '; the line is their ' + st.smoothing + '-month average' : '';
    var has2020 = spec.dates.some(function (d) { return d.slice(0, 4) === '2020'; });
    if (isCA) {
        var revised = spec.datasets.some(function (d) { return d.isPrior; });
        return 'Note: Bars are monthly changes in SEPH employment, Statistics Canada&rsquo;s establishment survey and the closest analogue to U.S. nonfarm payrolls' + avg +
            '. Breakeven holds the unemployment rate at 6.0 percent. There is no projection for Canada.' +
            (revised ? ' Outlined bars show the prior estimate for revised months.' : '');
    }
    var proj = spec.datasets.some(function (d) { return d.isProjection && d.data.some(plOk); });
    return 'Note: ' + (proj ? 'Dashed lines are projections through 2028. ' : '') +
        'Bars are monthly changes in total nonfarm payrolls' + avg +
        '. Breakeven holds the unemployment rate at 4.4 percent (CBO longer-run natural rate).' +
        (has2020 ? ' In 2020, payroll changes run beyond the chart&rsquo;s range of &plusmn;1,000 thousand jobs.' : '');
}

/* ---------- Breakeven calculator (NPN 2026-12-03) ----------
   "What it means for unemployment", under the breakeven figure. Ported from the
   Macro Labor course, Lecture 1 ("Try it: break-even job growth",
   Course toolkit/web/ml_widgets.js, breakEven()), redrawn in Plotly and linked to
   the figure: a click on a month (or the Month stepper) loads that month's
   breakeven and the 12-month average of payroll growth into the sliders.
     breakeven  dN* = (1 - ubar) x dLF   (dLF, dN, dN*: thousands of jobs a month)
     change in unemployment ~ 12 x (dN* - dN) / LF   percentage points a year
   Labor force growth is in thousands a month, the same units as payrolls (NPN,
   2026-12-03; the lecture widget used percent a year). LF only enters the readout.
   Inputs come from the page's own data, so the calculator follows each refresh:
   BE_SPL_* (full-sample drift; the KPIs use the same baseline) and LFT_LF_ACTUAL
   (labor force level, thousands; a missing month, e.g. October 2025, takes the
   nearest reading). Canada (since 2026-12-03): BE_SR_CA / BE_LR_CA, PAYROLL_MA12_CA
   (12-month SEPH average) and LF_LEVEL_CA, exported by compute_breakeven_CA.py;
   u-bar 6.0; its latest month is SEPH's last. GA4: calc_select_month, calc_adjust. */
var BEC = { ready: false, country: 'US', sel: null, selBy: {}, mode: 'sr', own: false, u: 4.4, g: 1, j: 0, lf: null, lfDate: null, scrolled: false, cat: null };
function becAvailable() {
    return typeof BE_SPL_DATES !== 'undefined' && typeof BE_SPL_NOW !== 'undefined' && typeof BE_SPL_SR_FULL !== 'undefined' &&
        typeof BE_SPL_LR_FULL !== 'undefined' && typeof BE_SPL_PAY_MA12 !== 'undefined' &&
        typeof LFT_DATES !== 'undefined' && typeof LFT_LF_ACTUAL !== 'undefined';
}
/* Canada needs the two arrays compute_breakeven_CA.py has exported since 2026-12-03 */
function becAvailableCA() {
    return typeof BE_DATES_CA !== 'undefined' && typeof BE_SR_CA !== 'undefined' && typeof BE_LR_CA !== 'undefined' &&
        typeof LF_LEVEL_CA !== 'undefined' && typeof PAYROLL_MA12_CA !== 'undefined';
}
/* Per-country inputs. `now` is the last month with breakeven, the 12-month average and the
   labor force all present (Canada: SEPH ends before the LFS, so its latest month is earlier).
   Ranges are the sliders' and the calculator chart's usual spans; they widen to fit a month. */
var BEC_SRC = {};
function becSrc(country) {
    if (BEC_SRC[country]) return BEC_SRC[country];
    var s;
    if (country === 'CA') {
        if (!becAvailableCA()) return null;
        s = { dates: BE_DATES_CA, sr: BE_SR_CA, lr: BE_LR_CA, ma: PAYROLL_MA12_CA, ubar: 6.0,
              lf: function (i) { return plOk(LF_LEVEL_CA[i]) ? { v: LF_LEVEL_CA[i], date: BE_DATES_CA[i] } : null; },
              payName: 'SEPH payroll employment', gRange: [-20, 120], jRange: [-50, 150], xRange: [-20, 100], yRange: [-40, 120] };
    } else {
        if (!becAvailable()) return null;
        s = { dates: BE_SPL_DATES, sr: BE_SPL_SR_FULL, lr: BE_SPL_LR_FULL, ma: BE_SPL_PAY_MA12, ubar: 4.4,
              lf: function (i) { return becLF(BE_SPL_DATES[i]); },
              payName: 'total nonfarm payrolls', gRange: [-50, 300], jRange: [-200, 500], xRange: [-50, 250], yRange: [-100, 300] };
    }
    var ok = function (i) { return plOk(s.sr[i]) && plOk(s.lr[i]) && plOk(s.ma[i]) && !!s.lf(i); };
    s.first = 0; while (s.first < s.dates.length && !ok(s.first)) s.first++;
    s.now = s.dates.length - 1; while (s.now > s.first && !ok(s.now)) s.now--;
    if (country === 'US') s.now = Math.min(s.now, BE_SPL_DATES.indexOf(BE_SPL_NOW));
    BEC_SRC[country] = s;
    return s;
}
/* U.S. labor force (thousands) at a month, or the nearest month that has a reading */
function becLF(iso) {
    var k = LFT_DATES.indexOf(iso);
    if (k < 0) return null;
    for (var d = 0; d < 24; d++) {
        if (plOk(LFT_LF_ACTUAL[k - d])) return { v: LFT_LF_ACTUAL[k - d], date: LFT_DATES[k - d] };
        if (plOk(LFT_LF_ACTUAL[k + d])) return { v: LFT_LF_ACTUAL[k + d], date: LFT_DATES[k + d] };
    }
    return null;
}
/* g: labor force growth, thousands a month */
function becBe(g, u) { return (1 - u / 100) * g; }
function becG(be, u) { return be / (1 - u / 100); }
function becK(v) { return Math.round(v).toLocaleString('en-US') + 'K'; }

function becHtml(cat) {
    if (!becAvailable()) return '';
    var slider = function (id, label) {
        return '<div class="be-slider"><label for="becalc-' + id + '"><span>' + label + '</span>' +
            '<output id="becalc-' + id + '-out" for="becalc-' + id + '"></output></label>' +
            '<input type="range" id="becalc-' + id + '" data-k="' + id + '"></div>';
    };
    return '<section class="be-calc" id="becalc" aria-labelledby="becalc-h">' +
        '<h3 id="becalc-h">What it means for unemployment</h3>' +
        '<div class="be-calc-us">' +
        '<p class="be-calc-hint">Select a month on the chart, step through the months, or set your own numbers. ' +
        'Breakeven equals (1 &minus; &#363;) times the monthly growth of the labor force.</p>' +
        '<div class="chart-controls be-calc-controls">' +
        '<div class="chart-control-group" role="group" aria-label="Month">' +
        '<span class="chart-control-label">Month</span>' +
        '<button class="dash-toggle be-step" data-step="-1" aria-label="Previous month">&lsaquo;</button>' +
        '<span class="be-month" id="becalc-month"></span>' +
        '<button class="dash-toggle be-step" data-step="1" aria-label="Next month">&rsaquo;</button></div>' +
        '<div class="chart-control-group" role="group" aria-label="Breakeven horizon">' +
        '<span class="chart-control-label">Breakeven</span>' +
        '<button class="dash-toggle be-mode" data-mode="sr" aria-pressed="true">Short run</button>' +
        '<button class="dash-toggle be-mode" data-mode="lr" aria-pressed="false">Long run</button></div>' +
        '</div>' +
        '<p class="be-calc-read" id="becalc-read" aria-live="polite"></p>' +
        '<div class="be-calc-grid"><div class="be-calc-sliders">' +
        slider('u', 'Benchmark unemployment rate, &#363;') +
        slider('g', 'Labor force growth, a month') +
        slider('j', 'Payroll growth, a month') +
        '<p class="dashboard-source" id="becalc-meta"></p></div>' +
        '<div class="be-calc-plot" id="becalc-plot" role="img"></div></div>' +
        '</div>' +
        /* shown only if this country's calculator inputs failed to load */
        '<p class="be-calc-ca" hidden>The calculator data for this country could not be loaded.</p>' +
        '</section>';
}

/* set a slider's bounds so the value fits (2020 months run far outside the usual range) */
function becBounds(input, lo, hi, step, v) {
    var pad = (hi - lo) * 0.1;
    if (v < lo) lo = Math.floor((v - pad) / step) * step;
    if (v > hi) hi = Math.ceil((v + pad) / step) * step;
    input.min = lo; input.max = hi; input.step = step; input.value = v;
}
function becSyncInputs() {
    var u = document.getElementById('becalc-u'), g = document.getElementById('becalc-g'), j = document.getElementById('becalc-j');
    var s = becSrc(BEC.country);
    if (!u || !s) return;
    becBounds(u, 3, 8, 0.1, BEC.u);
    becBounds(g, s.gRange[0], s.gRange[1], 1, BEC.g);
    becBounds(j, s.jRange[0], s.jRange[1], s.jRange[1] - s.jRange[0] > 300 ? 5 : 1, BEC.j);
}

function becLoad(idx, mode, source) {
    var s = becSrc(BEC.country);
    if (!s) return;
    idx = Math.max(s.first, Math.min(s.now, idx));
    var iso = s.dates[idx];
    var lf = s.lf(idx);
    var be = (mode === 'lr' ? s.lr : s.sr)[idx];
    var j = s.ma[idx];
    if (!lf || !plOk(be) || !plOk(j)) return;
    BEC.sel = iso; BEC.selBy[BEC.country] = iso; BEC.mode = mode; BEC.own = false;
    BEC.u = s.ubar; BEC.lf = lf.v; BEC.lfDate = lf.date;
    BEC.g = becG(be, BEC.u);   /* exact, so the readout matches the chart; the slider shows it to its step */
    BEC.j = j;
    becSyncInputs();
    becRender();
    becRedrawMain();
    if (source) ga('calc_select_month', { month: iso.slice(0, 7), horizon: mode, source: source, country: BEC.country, page: 'data', category: BEC.cat.id });
}
function becRedrawMain() {
    var cat = BEC.cat, cs = cat.charts[0], entry = state[cat.id].charts[cs.id];
    if (entry && entry.plotly) renderPlotlyEntry(cat, cs, entry);
}

function becRender() {
    var s = becSrc(BEC.country);
    var lf = BEC.lf, be = becBe(BEC.g, BEC.u), j = BEC.j;
    var du = 12 * (be - j) / lf * 100, gap = Math.abs(j - be);
    var horizon = BEC.mode === 'lr' ? 'long-run' : 'short-run';
    var lead = BEC.own ? 'Your numbers' : fmtMonthYear(BEC.sel);
    var pay = BEC.own ? 'payroll growth of <b>' + becK(j) + '</b> a month'
                      : 'payroll growth of <b>' + becK(j) + '</b> a month (12-month average)';
    var beTxt = (BEC.own ? 'a breakeven' : 'the ' + horizon + ' breakeven') + ' of <b>' + becK(be) + '</b>';
    var rel = gap < 0.5 ? 'is at ' + beTxt : 'is <b>' + becK(gap) + '</b> ' + (j > be ? 'above ' : 'below ') + beTxt;
    var eff = Math.abs(du) < 0.005 ? 'unemployment holds steady'
        : 'unemployment ' + (du > 0 ? 'rises' : 'falls') + ' about <b>' + Math.abs(du).toFixed(2) + ' percentage points</b> a year';
    document.getElementById('becalc-read').innerHTML = lead + ': ' + pay + ' ' + rel + ', so ' + eff + '.';
    document.getElementById('becalc-u-out').textContent = BEC.u.toFixed(1) + '%';
    document.getElementById('becalc-g-out').textContent = becK(BEC.g);
    document.getElementById('becalc-j-out').textContent = becK(j);
    ['u', 'g', 'j'].forEach(function (k) {
        document.getElementById('becalc-' + k).setAttribute('aria-valuetext', document.getElementById('becalc-' + k + '-out').textContent);
    });
    document.getElementById('becalc-month').textContent = fmtMonthYear(BEC.sel);
    var i = s.dates.indexOf(BEC.sel);
    document.querySelectorAll('#becalc .be-step').forEach(function (b) {
        var step = parseInt(b.dataset.step, 10);
        b.disabled = (step < 0 && i <= s.first) || (step > 0 && i >= s.now);
    });
    document.querySelectorAll('#becalc .be-mode').forEach(function (b) {
        var on = !BEC.own && b.dataset.mode === BEC.mode;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    var meta = 'Labor force ' + (lf / 1000).toFixed(1) + ' million (' + fmtMonthYear(BEC.lfDate) + '). ' +
        'Payroll growth is the 12-month average of monthly changes in ' + s.payName;
    if (BEC.country === 'CA') meta += ', which runs through ' + fmtMonthYear(s.dates[s.now]) + '. ū starts at 6.0 percent';
    document.getElementById('becalc-meta').innerHTML = meta + '. ' +
        'The change in unemployment is approximate: 12 &times; (breakeven &minus; payroll growth) &divide; labor force.';
    becPlot(be);
}

function becPlot(be) {
    var el = document.getElementById('becalc-plot');
    var s = becSrc(BEC.country);
    if (!el || !s || el.offsetParent === null || typeof Plotly === 'undefined') return;
    var narrow = plNarrow(), u = BEC.u, g = BEC.g, j = BEC.j;
    var xr = s.xRange, edge = (xr[1] - xr[0]) / 12;
    var x0 = Math.min(xr[0], g - edge), x1 = Math.max(xr[1], g + edge);
    var xs = [], dx = (x1 - x0) / 60;
    for (var x = x0; x <= x1 + 1e-9; x += dx) xs.push(x);
    if (xs[xs.length - 1] < x1) xs.push(x1);
    var ys = xs.map(function (v) { return becBe(v, u); });
    var lo = Math.min(s.yRange[0], j, be), hi = Math.max(s.yRange[1], j, be, ys[ys.length - 1]);
    var pad = (hi - lo) * 0.08, yr = [lo - pad, hi + pad];
    var falls = j >= be;
    var data = [
        { x: xs, y: xs.map(function () { return yr[0]; }), mode: 'lines', line: { width: 0 }, hoverinfo: 'skip', showlegend: false },
        { x: xs, y: ys, mode: 'lines', fill: 'tonexty', fillcolor: 'rgba(182,59,54,0.07)', line: { color: COL.navy, width: 3 }, hoverinfo: 'skip', showlegend: false },
        { x: xs, y: xs.map(function () { return yr[1]; }), mode: 'lines', fill: 'tonexty', fillcolor: 'rgba(0,131,126,0.07)', line: { width: 0 }, hoverinfo: 'skip', showlegend: false },
        { x: [g], y: [j], mode: 'markers', marker: { color: COL.teal, size: 9, line: { color: '#fff', width: 1.5 } }, hoverinfo: 'skip', showlegend: false },
        { x: [g], y: [be], mode: 'markers', marker: { color: COL.navy, size: 13, line: { color: '#fff', width: 2 } }, hoverinfo: 'skip', showlegend: false }
    ];
    var shapes = [
        { type: 'line', xref: 'paper', x0: 0, x1: 1, y0: j, y1: j, line: { color: COL.teal, width: 2, dash: 'dash' } },
        { type: 'line', x0: g, x1: g, y0: Math.min(be, j), y1: Math.max(be, j), line: { color: falls ? COL.teal : COL.red, width: 3 } }
    ];
    var fs = narrow ? 11 : 12;
    var ann = [
        { text: 'Thousands of jobs a month', xref: 'paper', yref: 'paper', x: 0, y: 1, xanchor: 'left', yanchor: 'bottom', yshift: 6,
          showarrow: false, font: { color: PL.muted, size: fs } },
        { text: 'Above the line: unemployment falls', xref: 'paper', yref: 'paper', x: 0.02, y: 0.97, xanchor: 'left', yanchor: 'top',
          showarrow: false, font: { color: '#00635f', size: fs } },
        { text: 'Below the line: unemployment rises', xref: 'paper', yref: 'paper', x: 0.98, y: 0.03, xanchor: 'right', yanchor: 'bottom',
          showarrow: false, font: { color: '#9a3430', size: fs } },
        { text: 'Breakeven', x: xs[xs.length - 1], y: ys[ys.length - 1], xanchor: 'right', yanchor: 'bottom', yshift: 4,
          showarrow: false, font: { color: COL.navy, size: fs } },
        { text: 'Payroll growth', xref: 'paper', x: 1, y: j, xanchor: 'right', yanchor: j > ys[ys.length - 1] - (yr[1] - yr[0]) * 0.1 && j < ys[ys.length - 1] + (yr[1] - yr[0]) * 0.1 ? 'top' : 'bottom',
          yshift: 0, showarrow: false, font: { color: '#00635f', size: fs } }
    ];
    var layout = {
        font: { family: FONT, size: fs, color: PL.ink },
        paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: 'rgba(0,0,0,0)',
        height: narrow ? 300 : 340,
        margin: { l: narrow ? 44 : 52, r: 12, t: 28, b: 46 },
        showlegend: false, dragmode: false, hovermode: false,
        xaxis: { range: [x0, x1], fixedrange: true, dtick: plNiceStep(x1 - x0), zeroline: false, showgrid: false,
                 linecolor: PL.axis, ticks: 'outside', tickcolor: PL.axis, tickfont: { color: PL.muted },
                 title: { text: 'Labor force growth, thousands a month', font: { color: PL.muted, size: fs }, standoff: 8 } },
        yaxis: { range: yr, fixedrange: true, gridcolor: PL.grid, zeroline: true, zerolinecolor: PL.axis, tickfont: { color: PL.muted },
                 dtick: plNiceStep(yr[1] - yr[0]) },
        shapes: shapes, annotations: ann
    };
    el.setAttribute('aria-label', 'Breakeven payroll growth against labor force growth at a benchmark unemployment rate of ' + u.toFixed(1) +
        ' percent. With the labor force growing by ' + becK(g) + ' a month, breakeven is ' + becK(be) + ' jobs a month, against payroll growth of ' + becK(j) + '.');
    Plotly.react(el, data, layout, { responsive: true, displayModeBar: false, staticPlot: true });
}

/* Bind the calculator once the tab is built (the plot needs a visible element). */
function becInit(cat) {
    if (BEC.ready || !document.getElementById('becalc')) return;
    BEC.ready = true; BEC.cat = cat;
    var box = document.getElementById('becalc');
    box.addEventListener('click', function (e) {
        var s = becSrc(BEC.country);
        var st = e.target.closest('.be-step');
        if (st && !st.disabled && s) {
            becLoad(s.dates.indexOf(BEC.sel) + parseInt(st.dataset.step, 10), BEC.mode, 'stepper');
            return;
        }
        var md = e.target.closest('.be-mode');
        if (md && s) becLoad(s.dates.indexOf(BEC.sel), md.dataset.mode, 'horizon');
    });
    ['u', 'g', 'j'].forEach(function (k) {
        var input = document.getElementById('becalc-' + k);
        input.addEventListener('input', function () {
            var wasOwn = BEC.own;
            BEC[k] = parseFloat(input.value);
            BEC.own = true;
            becRender();
            if (!wasOwn) becRedrawMain();   /* clear the month band on the figure */
        });
        input.addEventListener('change', function () {
            ga('calc_adjust', { input: { u: 'benchmark_rate', g: 'labor_force_growth', j: 'payroll_growth' }[k], country: BEC.country, page: 'data', category: cat.id });
        });
    });
    becCountry(state[cat.id].country);
}
/* Country switch: load that country's month (its last selected, else its latest). */
function becCountry(country) {
    var box = document.getElementById('becalc');
    if (!box || !BEC.ready) return;
    var s = becSrc(country);
    box.querySelector('.be-calc-us').hidden = !s;
    box.querySelector('.be-calc-ca').hidden = !!s;
    if (!s) { BEC.country = country; BEC.sel = null; return; }
    if (BEC.country !== country || !BEC.sel) {
        BEC.country = country;
        var keep = BEC.selBy[country] ? s.dates.indexOf(BEC.selBy[country]) : -1;
        becLoad(keep >= 0 ? keep : s.now, BEC.mode, null);
    } else {
        becRender();   /* redraw now that it is visible */
    }
}
/* the figure's month band: only while a month (not the reader's own numbers) is loaded */
function becSelected(cat) {
    return (cat.calculator && BEC.ready && !BEC.own && BEC.sel && state[cat.id].country === BEC.country) ? BEC.sel : null;
}
/* the latest month the calculator can load for the current country (for deep links) */
function becLatest() { var s = becSrc(BEC.country); return s ? s.dates[s.now] : null; }
/* a click on the breakeven figure loads that month (actual months only) */
function becBindClick(cat, el) {
    if (!cat.calculator || el._becBound || typeof el.on !== 'function') return;
    el._becBound = true;
    el.classList.add('be-clickable');
    el.on('plotly_click', function (ev) {
        var s = becSrc(state[cat.id].country);
        if (!BEC.ready || !s || BEC.country !== state[cat.id].country || !ev || !ev.points || !ev.points.length) return;
        var iso = String(ev.points[0].x).slice(0, 7) + '-01';
        var idx = s.dates.indexOf(iso);
        if (idx < s.first || idx > s.now) return;
        becLoad(idx, BEC.mode, 'chart');
        /* first click only: bring the readout into view if it is below the fold */
        var read = document.getElementById('becalc-read');
        if (!BEC.scrolled && read && read.getBoundingClientRect().top > window.innerHeight) {
            BEC.scrolled = true;
            var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            read.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
        }
    });
}

/* Draw (or redraw) a Plotly entry from the current state. A chart whose view is hidden
   (behind the View switch) is marked dirty and drawn when shown, so it sizes correctly. */
function renderPlotlyEntry(cat, chartSpec, entry) {
    var st = state[cat.id];
    var src = document.getElementById('source_' + entry.prefix);
    if (entry.panelIds) {
        if (src) src.innerHTML = chartSpec.source(st.country);
        var stackedRow = window.matchMedia('(max-width: 700px)').matches;   /* .dash-panel-row stacks here */
        var figs = [];
        chartSpec.panels.forEach(function (p, i) {
            var pel = document.getElementById('plot_' + entry.prefix + '__' + p.id);
            if (!pel) return;
            if (pel.offsetParent === null) { entry.dirty = true; return; }
            figs.push({ el: pel, f: plotlyBars(p.build(), { narrow: plNarrow(), width: pel.clientWidth || 520, stacked: stackedRow }, p, i) });
        });
        if (!stackedRow && figs.length > 1) {   /* side by side: align the rows across panels */
            var tMax = Math.max.apply(null, figs.map(function (g) { return g.f.layout.margin.t; }));
            figs.forEach(function (g) { g.f.layout.height += tMax - g.f.layout.margin.t; g.f.layout.margin.t = tMax; });
        }
        figs.forEach(function (g) { Plotly.react(g.el, g.f.data, g.f.layout, PL_CFG); });
        entry.narrow = plNarrow(); entry.stackedRow = stackedRow;
        return;
    }
    var spec = buildSpec(cat, chartSpec);
    entry.histEnd = spec.histEnd;
    if (src) src.innerHTML = (chartSpec.plotlySource || chartSpec.source)(st.country);
    var note = document.getElementById('note_' + entry.prefix);
    if (note && chartSpec.note) note.innerHTML = chartSpec.note(st.country, st, spec);
    var el = document.getElementById('plot_' + entry.prefix);
    if (!el) return;
    el.setAttribute('aria-label', ariaFor(chartSpec, spec));
    if (el.offsetParent === null) { entry.dirty = true; return; }
    entry.dirty = false;
    var ctx = { country: st.country, narrow: plNarrow(), width: el.clientWidth || 1100, xRange: entry.xRange || null,
                calcSel: becSelected(cat) };
    var f = (chartSpec.plotly || plotlyLines)(spec, ctx, chartSpec);
    entry.legendRows = f.legendRows; entry.narrow = ctx.narrow;
    Plotly.react(el, f.data, f.layout, PL_CFG);
    becBindClick(cat, el);
}

/* Redraw a Plotly entry on resize only when the layout would change: the phone
   breakpoint flips, or the wide-screen legend needs a different number of rows. */
function maybeRelayoutPlotly(cat, chartSpec, entry) {
    if (entry.panelIds) {
        if (plNarrow() !== entry.narrow || window.matchMedia('(max-width: 700px)').matches !== entry.stackedRow) renderPlotlyEntry(cat, chartSpec, entry);
        return;
    }
    var el = document.getElementById('plot_' + entry.prefix);
    if (!el || el.offsetParent === null) return;
    var narrow = plNarrow();
    if (narrow !== entry.narrow) { renderPlotlyEntry(cat, chartSpec, entry); return; }
    if (!narrow) {
        var names = Array.prototype.map.call(el.querySelectorAll('.legend .traces .legendtext'), function (t) { return t.textContent; });
        if (names.length && plLegendFit(names, el.clientWidth - 56 - 84).rows !== entry.legendRows) renderPlotlyEntry(cat, chartSpec, entry);
    }
}

/* The figure markup for a Plotly chart: on the page rather than in a card, the title
   and the everyday controls on one row, then the chart, Note, Source, Chart options,
   and the share row. */
function plotlyFigureHtml(cat, chartSpec, hidden) {
    var prefix = chartPrefix(cat, chartSpec);
    var plot, recNote = '', slider = '', advSlider = '';
    if (chartSpec.panels) {
        plot = '<div class="dash-panel-row">' + chartSpec.panels.map(function (p) {
            return '<div class="dash-panel">' + (p.caption ? '<p class="dash-panel-caption">' + p.caption + '</p>' : '') +
                '<div class="dashboard-plot dashboard-plot-panel" id="plot_' + prefix + '__' + p.id + '" role="img" aria-label="' +
                (chartSpec.title + ' — ' + (p.caption || p.id)).replace(/"/g, '&quot;') + '"></div></div>';
        }).join('') + '</div>';
    } else {
        var spec0 = chartSpec.build('US');
        var dates = spec0.dates || [];
        plot = '<div class="dashboard-plot" id="plot_' + prefix + '" role="img" aria-label="' + ariaFor(chartSpec, spec0).replace(/"/g, '&quot;') + '"></div>';
        if (chartSpec.rangeSlider && dates.length) {
            var sm = rangeSliderHtml(prefix, fmtShortMY(dates[0]), fmtShortMY(dates[dates.length - 1]));
            if (chartSpec.sliderInAdvanced) advSlider = sm; else slider = sm;
        }
        if (spec0.recession && spec0.recession.length) {
            recNote = '<p class="dashboard-source dashboard-rec-note">Shaded vertical bands mark ' +
                (cat.hasCountry ? 'recessions (NBER for the United States; standard dating for Canada)' : 'recessions (NBER)') + '.</p>';
        }
    }
    var share = '<div class="dash-share-row">' +
        (chartSpec.panels ? '' :
        '<button class="dash-share dash-share-link" data-cat="' + cat.id + '" data-chart="' + chartSpec.id + '" ' +
        'title="Copy a link that reopens this chart with the same country, range, and view">' +
        '<span class="dash-share-text">Copy link to this view</span></button>') +
        '<button class="dash-share dash-share-png" data-cat="' + cat.id + '" data-chart="' + chartSpec.id + '" ' +
        'title="Download this chart as a PNG image">Download PNG</button>' +
        '</div>';
    return '<figure class="dashboard-chart-card dashboard-figure" data-chart="' + chartSpec.id + '"' + (hidden ? ' hidden' : '') + '>' +
        '<div class="dashboard-figure-head"><h3>' + chartSpec.title + '</h3>' + controlsHtml(cat, chartSpec) + '</div>' +
        plot + slider +
        (chartSpec.note ? '<p class="dashboard-source dashboard-note" id="note_' + prefix + '"></p>' : '') +
        recNote +
        '<p class="dashboard-source" id="source_' + prefix + '"></p>' +
        advancedControlsHtml(cat, chartSpec, prefix, advSlider) +
        share +
        '</figure>';
}

var state = {}; // per-category: { country, charts: {id: {chart, spec, applyPreset}} }

// Tooltip label for the payroll/revision datasets. On a "prior estimate" bar
// it appends the revision from the prior vintage to the revised value; on a
// revised payroll bar it notes the prior figure. Falls back to a plain label.
function revisionLabel(c, valueFmt) {
    var ds = c.dataset, v = c.parsed.y;
    if (ds.isPrior) {
        var revised = ds.revisedData ? ds.revisedData[c.dataIndex] : null;
        var base = ds.label + ': ' + valueFmt(v);
        if (revised === null || revised === undefined) return base;
        var delta = revised - v;
        return [base, 'Revised to ' + valueFmt(revised) + ' (' + (delta >= 0 ? '+' : '') + valueFmt(delta) + ')'];
    }
    return ds.label + ': ' + valueFmt(v);
}

function kpiHtml(kpis) {
    if (!kpis || !kpis.length) return '';
    // Rendered as a quiet inline stat-line (figure readout), not boxed cards,
    // to keep the academic tone: no fill, no accent bar, muted values.
    var stats = kpis.map(function (k) {
        // Note is folded into the label in parentheses to keep each stat compact.
        var label = k.label + (k.note ? ' <span class="kpi-note">(' + k.note + ')</span>' : '');
        return '<span class="kpi-stat kpi-' + (k.color || 'navy') + '">' +
            '<span class="kpi-value">' + k.value + '</span>' +
            '<span class="kpi-label">' + label + '</span>' +
            '</span>';
    }).join('');
    return '<div class="kpi-strip">' + stats + '</div>';
}

/* Build every control group for a chart, keyed by name, so the everyday rail
   (controlsHtml, above the chart) and the gated "Chart options" disclosure
   (advancedControlsHtml, below the chart) draw from ONE source of truth. Which
   groups are gated is declared per-chart via chartSpec.advanced (a list of these
   keys); everything else stays on the everyday tier. Two-tier progressive
   disclosure per the UI research (FRED model): keep the primary rail to the few
   most-important controls, gate the rest. */
function buildControlGroups(cat, chartSpec) {
    var g = {};
    // Anchor-year toggle (category-wide): pick the base year at which the age
    // composition is frozen for the counterfactual. Active = the current
    // state.anchor. Rendered on every chart card in the category so both views
    // carry the control; updateAnchor syncs button state across the whole panel.
    if (cat.anchorPresets) {
        var curAnchor = state[cat.id].anchor;
        var abtns = cat.anchorPresets.map(function (yr) {
            var on = yr === curAnchor;
            return '<button class="dash-toggle dash-anchor' + (on ? ' active' : '') + '" ' +
                'data-anchor="' + yr + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + yr + '</button>';
        }).join('');
        g.anchor = '<div class="chart-control-group dash-anchor-group" role="group" aria-label="Base year">' +
            '<span class="chart-control-label">Base year</span>' + abtns + '</div>';
    }
    // Breakdown toggle (category-wide): which composition dimension the counterfactual
    // freezes — age marginal, sex marginal, or the full age x sex cells. Active = the
    // current state.breakdown. Like anchor, rendered on every chart card; updateBreakdown
    // syncs button state across the whole panel.
    if (cat.breakdownPresets) {
        var curBd = state[cat.id].breakdown;
        var bbtns = cat.breakdownPresets.map(function (o) {
            var on = o.v === curBd;
            return '<button class="dash-toggle dash-breakdown' + (on ? ' active' : '') + '" ' +
                'data-breakdown="' + o.v + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + o.label + '</button>';
        }).join('');
        g.breakdown = '<div class="chart-control-group dash-breakdown-group" role="group" aria-label="Breakdown">' +
            '<span class="chart-control-label">Breakdown</span>' + bbtns + '</div>';
    }
    // Framing toggle (category-wide): whether the "What's driving it" views show the
    // composition-constant effect (share channel only) or the full change since the
    // base (share + rate), and — for the latter — whether the composition part is
    // read relative to the base-period aggregate rate. Active = state.framing.
    if (cat.framingPresets) {
        var curFr = state[cat.id].framing;
        var fbtns = cat.framingPresets.map(function (o) {
            var on = o.v === curFr;
            return '<button class="dash-toggle dash-framing' + (on ? ' active' : '') + '" ' +
                'data-framing="' + o.v + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + o.label + '</button>';
        }).join('');
        g.framing = '<div class="chart-control-group dash-framing-group" role="group" aria-label="Decomposition">' +
            '<span class="chart-control-label">Decomposition</span>' + fbtns + '</div>';
    }
    // Rate toggle (category-wide): which of two same-units-but-different-scale series a
    // chart shows -- used by Unemployment Flows to pick the outflow or the inflow hazard.
    // Same shape as breakdown/framing; updateRate syncs button state across the panel.
    if (cat.ratePresets) {
        var curRt = state[cat.id].rate;
        var rtbtns = cat.ratePresets.map(function (o) {
            var on = o.v === curRt;
            return '<button class="dash-toggle dash-rate' + (on ? ' active' : '') + '" ' +
                'data-rate="' + o.v + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + o.label + '</button>';
        }).join('');
        g.rate = '<div class="chart-control-group dash-rate-group" role="group" aria-label="Flow rate">' +
            '<span class="chart-control-label">Rate</span>' + rtbtns + '</div>';
    }
    // Detail toggle (category-wide): show a series on its own, or broken into the
    // components that sum to it. Companion to the rate toggle above.
    if (cat.detailPresets) {
        var curDt = state[cat.id].detail;
        var dtbtns = cat.detailPresets.map(function (o) {
            var on = o.v === curDt;
            return '<button class="dash-toggle dash-detail' + (on ? ' active' : '') + '" ' +
                'data-detail="' + o.v + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + o.label + '</button>';
        }).join('');
        g.detail = '<div class="chart-control-group dash-detail-group" role="group" aria-label="Detail">' +
            '<span class="chart-control-label">Detail</span>' + dtbtns + '</div>';
    }
    // Country toggle
    if (cat.hasCountry) {
        g.country = '<div class="chart-control-group" role="group" aria-label="Country">' +
            '<span class="chart-control-label">Country</span>' +
            '<button class="dash-toggle" data-country="US" aria-pressed="true">United States</button>' +
            '<button class="dash-toggle" data-country="CA" aria-pressed="false">Canada</button>' +
            '</div>';
    }
    // Smoothing toggle (Monthly / N-mo avg). First option is the default/on state.
    if (chartSpec.smoothing) {
        var sbtns = chartSpec.smoothing.map(function (s, i) {
            return '<button class="dash-toggle dash-smooth' + (i === 0 ? ' active' : '') + '" ' +
                'data-window="' + s.window + '" aria-pressed="' + (i === 0 ? 'true' : 'false') + '">' + s.label + '</button>';
        }).join('');
        g.smoothing = '<div class="chart-control-group" role="group" aria-label="Smoothing">' +
            '<span class="chart-control-label">Smoothing</span>' + sbtns + '</div>';
    }
    // Endpoint-drift toggle (first option is default/on). Hidden for Canada via
    // JS since the spliced series is US-only; shown otherwise.
    if (chartSpec.driftOptions) {
        var initCA = state[cat.id].country === 'CA';
        var dbtns = chartSpec.driftOptions.map(function (o, i) {
            return '<button class="dash-toggle dash-drift' + (i === 0 ? ' active' : '') + '" ' +
                'data-drift="' + o.drift + '" aria-pressed="' + (i === 0 ? 'true' : 'false') + '">' + o.label + '</button>';
        }).join('');
        g.drift = '<div class="chart-control-group dash-drift-group" role="group" aria-label="Endpoint drift"' +
            (initCA ? ' style="display:none"' : '') + '>' +
            '<span class="chart-control-label">Endpoint drift</span>' + dbtns + '</div>';
    }
    // Projection show/hide toggle (US only; hidden for Canada). First option
    // (Show) is the default/on state.
    if (chartSpec.projectionToggle) {
        var initCAp = state[cat.id].country === 'CA';
        var pbtns = chartSpec.projectionToggle.map(function (o, i) {
            return '<button class="dash-toggle dash-proj' + (i === 0 ? ' active' : '') + '" ' +
                'data-proj="' + o.showProj + '" aria-pressed="' + (i === 0 ? 'true' : 'false') + '">' + o.label + '</button>';
        }).join('');
        g.projection = '<div class="chart-control-group dash-proj-group" role="group" aria-label="Projection"' +
            (initCAp ? ' style="display:none"' : '') + '>' +
            '<span class="chart-control-label">Projection</span>' + pbtns + '</div>';
    }
    // Range presets (button variant that only sets a preset window, no filter).
    if (chartSpec.presets) {
        var btns = chartSpec.presets.map(function (p) {
            return '<button class="dash-toggle dash-preset" data-years="' + p.years + '">' + p.label + '</button>';
        }).join('');
        g.range = '<div class="chart-control-group" role="group" aria-label="Time range">' +
            '<span class="chart-control-label">Range</span>' + btns + '</div>';
    }
    // Range presets that FILTER the data (discrete windows; replaces the slider).
    // Default active = the option whose years is null ('All'), else the first.
    if (chartSpec.rangePresets) {
        var cur = rangeKey(state[cat.id].rangeYears[chartSpec.id]);
        var rbtns = chartSpec.rangePresets.map(function (p) {
            var on = rangeKey(p.years) === cur;
            var tok = (p.years === null || p.years === undefined) ? 'null'
                : (typeof p.years === 'object' && p.years.since ? 'since:' + p.years.since : p.years);
            return '<button class="dash-toggle dash-range-preset' + (on ? ' active' : '') + '" ' +
                'data-years="' + tok + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + p.label + '</button>';
        }).join('');
        g.range = '<div class="chart-control-group" role="group" aria-label="Time range">' +
            '<span class="chart-control-label">Range</span>' + rbtns + '</div>';
    }
    // Per-chart control suppression: some views don't respond to a category-wide
    // control (e.g. the group-rate / group-share views are base-year-independent),
    // so drop those groups on that chart rather than showing an inert toggle.
    (chartSpec.hideControls || []).forEach(function (k) { delete g[k]; });
    return g;
}

// Canonical left-to-right order of control groups on either tier.
var CONTROL_ORDER = ['breakdown', 'framing', 'rate', 'detail', 'anchor', 'country', 'smoothing', 'drift', 'projection', 'range'];

// Everyday control rail (above the chart): every group NOT gated by chartSpec.advanced.
function controlsHtml(cat, chartSpec) {
    var g = buildControlGroups(cat, chartSpec);
    var adv = chartSpec.advanced || [];
    var parts = CONTROL_ORDER.filter(function (k) { return g[k] && adv.indexOf(k) === -1; })
        .map(function (k) { return g[k]; });
    if (!parts.length) return '';
    return '<div class="chart-controls">' + parts.join('') + '</div>';
}

/* Gated "Chart options" disclosure (below the chart): the button-groups listed
   in chartSpec.advanced, plus (optionally) the fine-grained range slider when
   chartSpec.sliderInAdvanced is set. Collapsed by default. Advanced/power-user
   controls belong at the bottom (UI research finding #6) behind a single click
   (progressive disclosure, FRED "Edit Graph" model). `sliderHtml` is the
   pre-rendered slider markup (passed in so its ids match what buildChart wires
   up). Returns '' when there's nothing to gate. */
function advancedControlsHtml(cat, chartSpec, prefix, sliderHtml) {
    var adv = chartSpec.advanced || [];
    var g = buildControlGroups(cat, chartSpec);
    var parts = CONTROL_ORDER.filter(function (k) { return g[k] && adv.indexOf(k) !== -1; })
        .map(function (k) { return g[k]; });
    var slider = (chartSpec.sliderInAdvanced && sliderHtml)
        ? '<div class="dash-advanced-slider"><span class="chart-control-label">Custom range</span>' + sliderHtml + '</div>'
        : '';
    if (!parts.length && !slider) return '';
    var bodyId = 'advctl_' + prefix;
    // Button-groups sit in a .chart-controls rail; the slider (full-width) follows
    // it as a separate block. Wrap both in the disclosure body.
    var body = (parts.length ? '<div class="chart-controls dash-advanced-rail">' + parts.join('') + '</div>' : '') + slider;
    return '<div class="dash-advanced">' +
        '<button class="dash-advanced-toggle" aria-expanded="false" data-target="' + bodyId + '">' +
        '<span class="dash-advanced-gear" aria-hidden="true">⚙</span>' +
        '<span class="dash-advanced-label">Chart options</span>' +
        '<span class="dash-advanced-caret" aria-hidden="true">▾</span></button>' +
        '<div class="dash-advanced-body" id="' + bodyId + '" hidden>' + body + '</div>' +
        '</div>';
}

function rangeSliderHtml(prefix, startLabel, endLabel) {
    return '<div class="dash-range-wrapper">' +
        '<div class="dash-range-container">' +
        '<span class="dash-range-label" id="' + prefix + 'RangeStart">' + startLabel + '</span>' +
        '<div class="dash-range-track">' +
        '<div class="dash-range-fill" id="' + prefix + 'TrackFill"></div>' +
        '<input type="range" min="0" max="100" value="0" class="dash-range-input" id="' + prefix + 'RangeMin" aria-label="Range start">' +
        '<input type="range" min="0" max="100" value="100" class="dash-range-input" id="' + prefix + 'RangeMax" aria-label="Range end">' +
        '</div>' +
        '<span class="dash-range-label" id="' + prefix + 'RangeEnd">' + endLabel + '</span>' +
        '</div></div>';
}

/* Screen-reader summary for a chart canvas. Factored out of chartCardHtml so that
   rebuildChartEntry can refresh it: the label is built from the CURRENT series list, and
   controls that change which series are plotted (e.g. the Rate / Detail toggles) would
   otherwise leave an assistive-technology user reading the default series forever. */
function ariaFor(chartSpec, spec) {
    var srLabels = spec.datasets.map(function (d) { return d.label; }).join(', ');
    return chartSpec.title + '. Line and bar chart showing: ' + srLabels +
        '. Full data available via the download link below.';
}

function chartCardHtml(cat, chartSpec, hidden) {
    if (usesPlotly(chartSpec)) return plotlyFigureHtml(cat, chartSpec, hidden);
    var prefix = chartPrefix(cat, chartSpec);
    // Two-panel view (chartSpec.panels): render side-by-side canvases (stacking on
    // mobile via CSS) instead of a single canvas. Controls + source + share row are
    // shared for the card. No range slider on panel views.
    if (chartSpec.panels) {
        var panelsHtml = chartSpec.panels.map(function (p) {
            var cap = p.caption ? '<p class="dash-panel-caption">' + p.caption + '</p>' : '';
            return '<div class="dash-panel">' + cap +
                '<div class="chart-canvas-wrap"><canvas id="canvas_' + prefix + '__' + p.id + '" role="img" ' +
                'aria-label="' + (chartSpec.title + ' — ' + (p.caption || p.id)).replace(/"/g, '&quot;') + '"></canvas></div>' +
                '</div>';
        }).join('');
        var recNoteP = '';
        var shareP = '<div class="dash-share-row">' +
            '<button class="dash-share dash-share-png" data-cat="' + cat.id + '" data-chart="' + chartSpec.id + '" ' +
            'title="Download this chart as a PNG image">Download PNG</button>' +
            '</div>';
        return '<div class="dashboard-chart-card" data-chart="' + chartSpec.id + '"' + (hidden ? ' hidden' : '') + '>' +
            '<div class="dashboard-chart-head"><h3>' + chartSpec.title + '</h3></div>' +
            controlsHtml(cat, chartSpec) +
            '<div class="dash-panel-row">' + panelsHtml + '</div>' +
            advancedControlsHtml(cat, chartSpec, prefix, '') +   // panel views have no range slider
            recNoteP +
            '<p class="dashboard-source" id="source_' + prefix + '"></p>' +
            shareP +
            '</div>';
    }
    var spec0 = chartSpec.build('US');
    var dates = spec0.dates || [];
    var sliderMarkup = (chartSpec.rangeSlider && dates.length)
        ? rangeSliderHtml(prefix, fmtShortMY(dates[0]), fmtShortMY(dates[dates.length - 1])) : '';
    // The slider renders inline below the chart UNLESS it's gated into the "Chart
    // options" disclosure (sliderInAdvanced) — then advancedControlsHtml carries it.
    var slider = (chartSpec.rangeSlider && !chartSpec.sliderInAdvanced) ? sliderMarkup : '';
    var advSlider = (chartSpec.rangeSlider && chartSpec.sliderInAdvanced) ? sliderMarkup : '';
    // Screen-reader summary of the chart (canvas is otherwise opaque to AT).
    var aria = ariaFor(chartSpec, spec0);
    var recNote = spec0.recession && spec0.recession.length
        ? '<p class="dashboard-source dashboard-rec-note">Shaded vertical bands mark ' + (cat.hasCountry ? 'recessions (NBER for the United States; standard dating for Canada)' : 'recessions (NBER)') + '.</p>'
        : '';
    // Quiet share row: copy a deep link to this exact view, or export a PNG.
    var share = '<div class="dash-share-row">' +
        '<button class="dash-share dash-share-link" data-cat="' + cat.id + '" data-chart="' + chartSpec.id + '" ' +
        'title="Copy a link that reopens this chart with the same country, range, and view">' +
        '<span class="dash-share-text">Copy link to this view</span></button>' +
        '<button class="dash-share dash-share-png" data-cat="' + cat.id + '" data-chart="' + chartSpec.id + '" ' +
        'title="Download this chart as a PNG image">Download PNG</button>' +
        '</div>';
    return '<div class="dashboard-chart-card" data-chart="' + chartSpec.id + '"' + (hidden ? ' hidden' : '') + '>' +
        '<div class="dashboard-chart-head"><h3>' + chartSpec.title + '</h3></div>' +
        controlsHtml(cat, chartSpec) +
        '<div class="chart-canvas-wrap"><canvas id="canvas_' + prefix + '" role="img" aria-label="' + aria.replace(/"/g, '&quot;') + '"></canvas></div>' +
        slider +
        advancedControlsHtml(cat, chartSpec, prefix, advSlider) +
        recNote +
        '<p class="dashboard-source" id="source_' + prefix + '"></p>' +
        share +
        '</div>';
}

/* Segmented "which chart" switch for categories that carry >1 chart and set
   chartToggle:true — shows one chart at a time to keep the panel from scrolling
   twice as long. Uses each chart's viewLabel (falls back to title). */
function chartSwitchHtml(cat) {
    if (!cat.chartToggle || cat.charts.length < 2) return '';
    var segs = cat.charts.map(function (c, i) {
        return '<button class="dash-toggle dash-chart-view' + (i === 0 ? ' active' : '') + '" ' +
            'data-chart-view="' + c.id + '" aria-pressed="' + (i === 0 ? 'true' : 'false') + '">' +
            (c.viewLabel || c.title) + '</button>';
    }).join('');
    // The breakdown / base year now live in the "Chart options" disclosure under each
    // chart; signpost that so they are discoverable, and note they apply across views.
    var hint = (cat.breakdownPresets || cat.anchorPresets)
        ? '<p class="chart-view-hint">Change the demographic breakdown and base year under <strong>Chart options</strong>, below each chart; they apply across every view.</p>'
        : '';
    return '<div class="chart-view-switch" role="group" aria-label="Chart view">' +
        '<span class="chart-control-label">View</span>' + segs + '</div>' + hint;
}

/* "About this measure" box — the explanatory prose + reference, rendered
   BELOW the chart (dashboard-first ordering) and open by default. */
function aboutHtml(cat) {
    // No prose (e.g. a bare "coming soon" category) -> omit the whole box.
    if (!cat.prose || !cat.prose.length) return '';
    var prose = cat.prose.map(function (p) { return '<p>' + p + '</p>'; }).join('');
    var ref = cat.reference ? '<p class="dashboard-reference">' + cat.reference + '</p>' : '';
    return '<div class="dashboard-about">' +
        '<div class="dashboard-about-head">' +
        '<span class="dashboard-about-label">About this measure</span>' +
        '<button class="dashboard-about-toggle" aria-expanded="true" data-target="about_' + cat.id + '">Hide</button>' +
        '</div>' +
        '<div class="dashboard-prose dashboard-about-body" id="about_' + cat.id + '">' + prose + ref + '</div>' +
        '</div>';
}

function technicalHtml(cat) {
    if (!cat.technical || !cat.technical.length) return '';
    var btns = cat.technical.map(function (t) {
        return '<button class="abstract-toggle dash-detail-toggle" aria-expanded="false" data-target="detail_' + slug(cat.id) + '_' + slug(t.label) + '">' + t.label + '</button>';
    }).join('');
    var boxes = cat.technical.map(function (t) {
        return '<div class="dashboard-detail-box" id="detail_' + slug(cat.id) + '_' + slug(t.label) + '" hidden>' + t.html + '</div>';
    }).join('');
    return '<div class="dashboard-technical-row"><span class="dashboard-technical-label">Technical Details</span>' + btns + '</div>' + boxes;
}


/* ---------- Beveridge curve tool (NPN 2026-12-07) ----------
   den Haan-Ramey-Watson matching with an efficiency parameter chi that scales tightness, as in
   Crust, Lansing and Petrosky-Nadeau (2023):
   f(th) = (1 + (chi th)^-nu)^(-1/nu), below one for any chi; steady state u = delta / (delta + f(th)).
   Defaults (BEV_EST): the parameters of the curve in the B&P chart (delta 0.029, chi 1.964, nu 0.998),
   recovered from its stored points (Data/fitted_models/BC_fitted.mat). Data and constants come from
   assets/data/beveridge_data.js, written by export_website_beveridge.py (NPNs Data Tools). */
var BEV = null;
var BEV_OK = typeof BEV_EST !== 'undefined';   /* a missing data file must not stop the other tabs */
var BEV_DEF = { d: BEV_OK ? 100 * BEV_EST.delta : 2.9, chi: BEV_OK ? BEV_EST.chi : 1.96, nu: BEV_OK ? BEV_EST.nu : 1.00, ax: 'zoom' };
function bevMon(i) { var d = new Date(BEV_DATES[i] + '-01T00:00:00Z'); return d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }) + ' ' + d.getUTCFullYear(); }
function bevF(th, s) { return Math.pow(1 + Math.pow(s.chi * th, -s.nu), -1 / s.nu); }
function bevSteadyU(th, s) { var d = s.d / 100; return 100 * d / (d + bevF(th, s)); }
function bevCurve(s) {   /* tightness from 0.01 to 12 on a log grid */
    var out = [];
    for (var lt = Math.log(0.01); lt <= Math.log(12); lt += 0.01) {
        var th = Math.exp(lt), u = bevSteadyU(th, s);
        if (th * u <= 14) out.push([u, th * u]);
    }
    return out;
}

function bevHtml(cat) {
    var sl = function (id, label) {
        return '<div class="be-slider bev-slider" id="bev-row-' + id + '"><label for="bev-' + id + '"><span id="bev-lab-' + id + '">' + label + '</span>' +
            '<output id="bev-' + id + '-out" for="bev-' + id + '"></output></label>' +
            '<input type="range" id="bev-' + id + '" data-k="' + id + '" aria-labelledby="bev-lab-' + id + '"></div>';
    };
    return '<figure class="dashboard-chart-card dashboard-figure bev-figure" data-chart="bev">' +
        '<div class="dashboard-figure-head">' +   /* no h3 (NPN 2026-12-07): it repeated the tab title */
        '<div class="chart-controls">' +
        '<div class="chart-control-group" role="group" aria-label="Month">' +
        '<span class="chart-control-label">Month</span>' +
        '<button class="dash-toggle be-step bev-step" data-step="-1" aria-label="Previous month">&lsaquo;</button>' +
        '<span class="be-month" id="bev-month"></span>' +
        '<button class="dash-toggle be-step bev-step" data-step="1" aria-label="Next month">&rsaquo;</button></div>' +
        '</div></div>' +
        '<div class="bev-grid">' +
        '<p class="be-calc-read bev-read" id="bev-read" aria-live="polite"></p>' +
        '<div class="bev-panel"><p class="bev-panel-h">Move the curve</p>' +
        sl('d', 'Separation rate &delta;, a month') +
        sl('a', 'Matching efficiency &chi;') +
        sl('c', 'Curvature &nu;') +
        '<button class="dash-toggle bev-reset" type="button">Reset to default</button>' +
        '<p class="dashboard-source bev-meta">Defaults: the curve in Bok and others (2022), with &delta; = 2.9 percent, &chi; = 1.96 and &nu; = 1.00.</p>' +
        '</div>' +
        '<div class="dashboard-plot bev-plot" id="bev-plot" role="img"></div>' +
        '</div>' +
        '<p class="dashboard-source dashboard-note">Note: Each dot is one month. Teal marks normal times (2001&ndash;2017), coral the steep tradeoff (March 2022 to December 2024) and gold the months since; grey dots are the other months, fainter for 1948&ndash;2000. The blue line is the model Beveridge curve of Bok and others (2022). The ringed dot is the selected month: the dotted line through it holds openings per unemployed person fixed, and the hollow blue ring is where that line meets the Beveridge curve. Months with unemployment below 3 percent (1951&ndash;53) or above 10 percent (1982&ndash;83 and April to July 2020) lie beyond the default axes; choose Full range under Chart options to see them, drawn there in darker grey. Select a month on the chart or step through the months.</p>' +
        '<p class="dashboard-source">Source: Bureau of Labor Statistics via FRED (JOLTS, Current Population Survey); help-wanted index from Bi and others (2025); author&rsquo;s calculations.</p>' +
        '<div class="dash-advanced"><button class="dash-advanced-toggle" aria-expanded="false" data-target="advctl_bev">' +
        '<span class="dash-advanced-gear" aria-hidden="true">⚙</span><span class="dash-advanced-label">Chart options</span>' +
        '<span class="dash-advanced-caret" aria-hidden="true">▾</span></button>' +
        '<div class="dash-advanced-body" id="advctl_bev" hidden><div class="chart-controls dash-advanced-rail">' +
        '<div class="chart-control-group" role="group" aria-label="Axes"><span class="chart-control-label">Axes</span>' +
        '<button class="dash-toggle bev-ax active" data-ax="zoom" aria-pressed="true">3&ndash;10% unemployment</button>' +
        '<button class="dash-toggle bev-ax" data-ax="full" aria-pressed="false">Full range</button></div>' +
        '</div></div></div>' +
        '<div class="dash-share-row">' +
        '<button class="dash-share bev-link" title="Copy a link that reopens this view"><span class="dash-share-text">Copy link to this view</span></button>' +
        '<button class="dash-share bev-png" title="Download this chart as a PNG image">Download PNG</button>' +
        '</div></figure>';
}

function bevSetSliders() {
    var s = BEV, d = document.getElementById('bev-d'), a = document.getElementById('bev-a'), c = document.getElementById('bev-c');
    d.min = 1; d.max = 5; d.step = 0.05; d.value = s.d;
    a.min = 0.8; a.max = 3.5; a.step = 0.02; a.value = s.chi;
    c.min = 0.3; c.max = 3; c.step = 0.02; c.value = s.nu;
    bevOutputs();
}
function bevOutputs() {
    var s = BEV;
    var set = function (id, t) { var o = document.getElementById('bev-' + id + '-out'), i = document.getElementById('bev-' + id); o.textContent = t; i.setAttribute('aria-valuetext', t); };
    set('d', s.d.toFixed(2) + '%');
    set('a', s.chi.toFixed(2));
    set('c', s.nu.toFixed(2));
}
function bevIsDefault() {
    var s = BEV;
    return Math.abs(s.d - BEV_DEF.d) < 1e-9 && Math.abs(s.chi - BEV_DEF.chi) < 1e-9 && Math.abs(s.nu - BEV_DEF.nu) < 1e-9;
}
var bevReadTimer = null;
function bevReadout() {
    var s = BEV, i = s.idx, u = BEV_U[i], v = BEV_V[i], th = v / u;
    /* the gap is taken from the two rounded rates the sentence prints, so the arithmetic adds up */
    var usR = Math.round(bevSteadyU(th, s) * 10) / 10, uR = Math.round(u * 10) / 10, gap = Math.round((uR - usR) * 10) / 10;
    var who = bevIsDefault() ? 'the Beveridge curve' : 'your curve';
    var html = 'In <b>' + fmtMonthYear(BEV_DATES[i] + '-01') + '</b> there were <b>' + th.toFixed(2) + '</b> job openings per unemployed person. ' +
        'At that tightness, ' + who + ' puts unemployment at <b>' + usR.toFixed(1) + '%</b>; the actual rate was <b>' + uR.toFixed(1) + '%</b>' +
        (gap === 0 ? ', on the curve.' : ', <b>' + Math.abs(gap).toFixed(1) + ' points ' + (gap < 0 ? 'below' : 'above') + '</b> it.');
    /* debounce so a screen reader is not read every slider tick */
    clearTimeout(bevReadTimer);
    bevReadTimer = setTimeout(function () { document.getElementById('bev-read').innerHTML = html; }, 120);
    document.getElementById('bev-month').textContent = bevMon(i);
}

/* Styled after NPN's B&P curves chart (NPNs Data Tools/Updates to B and P Curves, Config/config.m and
   Functions/generateCharts.m, BC_steep_tradeoff_March2022_<month>.png), with the same settings: colours,
   opacities, episode dates, marker areas, curve width, the 3-10 x 1-8 frame and a borderless legend at the
   upper right. MATLAB marker sizes are areas in points squared on a 7 x 5 inch figure whose axes are about
   390 points wide, so a diameter of sqrt(area) points is scaled by plot width / 390 to get pixels. */
var BEV_EP = [   /* draw order; the grey months are not in the legend (as in B&P) and are explained in the note.
       B&P starts in December 2000; the earlier months are fainter and smaller so they stay background. */
    { key: 'early', name: '1948–2000', hover: 'Before December 2000', from: '0000-00', to: '2000-11', color: '#B2B2B2', op: 0.12, area: 10, legend: false },
    { key: 'other', name: '2018–Feb 2022', hover: '2018 to February 2022', from: '2018-01', to: '2022-02', color: '#B2B2B2', op: 0.25, area: 15, legend: false },
    /* thin darker outlines bring teal and gold up to about 3:1 against white (B&P has none) */
    { key: 'normal', name: 'Normal times', hover: 'Normal times (Dec 2000 to Dec 2017)', from: '2000-12', to: '2017-12', color: '#00837E', op: 0.6, area: 35, edge: '#005F5B' },
    { key: 'steep', name: 'Steep tradeoff times', hover: 'Steep tradeoff (Mar 2022 to Dec 2024)', from: '2022-03', to: '2024-12', color: '#DA6B5C', op: 0.9, area: 35 },
    { key: 'recent', name: 'Recent (since Jan. 2025)', hover: 'Recent (since Jan 2025)', from: '2025-01', to: '9999-12', color: '#F0B921', op: 0.9, area: 35, edge: '#9A7600' }];
var BEV_CURVE = '#2E5E8B', BEV_RING = '#2C3143';
/* chart type: Figtree, the open-licence web font nearest Greycliff CF (B&P's font), with the site's stack behind it.
   Plotly measures text when it draws, so the chart is redrawn once the font has loaded. */
var BEV_FONT = "Figtree, " + FONT;
if (document.fonts && document.fonts.load) document.fonts.load('16px Figtree').then(function () { if (typeof bevDraw === 'function') bevDraw(); }).catch(function () {});
function bevEp(k) {
    var d = BEV_DATES[k];
    for (var e = 0; e < BEV_EP.length; e++) if (d >= BEV_EP[e].from && d <= BEV_EP[e].to) return BEV_EP[e];
    return BEV_EP[0];
}
function bevFigure(el) {
    var s = BEV, narrow = plNarrow(), n = BEV_DATES.length, i = s.idx;
    var zoom = s.ax === 'zoom', xr = zoom ? [3, 10] : [0, 16], yr = zoom ? [1, 8] : [0, 8];
    /* plot area: the guide's axes are about 5.4 x 4.1 inches (1.33:1), beside the sliders on wide screens */
    var grid = el.parentNode, stacked = window.matchMedia('(max-width: 900px)').matches;
    var avail = stacked ? (grid.clientWidth || 700) : (grid.clientWidth - 280 - 32), ml = 48, mr = 18, ratio = zoom ? 1.33 : 2.0;
    var plotW, plotH;
    /* phones: close to square, so the plot is not a thin strip */
    if (narrow) { plotW = avail - ml - mr; plotH = Math.round(plotW / (zoom ? 0.95 : 1.6)); }
    else {
        /* fill the column beside the sliders, so the chart ends at the shared right edge */
        plotW = avail - ml - mr; plotH = Math.round(plotW / ratio);
        if (plotH > 560) { plotH = 560; plotW = Math.round(ratio * plotH); }
    }
    /* points to pixels, from the zoomed plot's width (full range keeps the same dot sizes) */
    var k = Math.max(1.0, Math.min(1.7, (zoom ? plotW : plotW * 1.33 / 2) / 390));
    var dia = function (area) { return Math.sqrt(area) * k; };
    /* type: B&P sets 14 pt on axes about 390 pt wide; full size from a 600-px plot, scaled down to 72% on phones */
    var fsc = Math.max(0.72, Math.min(1, plotW / 638)), fs = function (px) { return Math.round(px * fsc); };
    var ht = '<b>%{customdata[1]}</b><br>Unemployment %{x:.2f}%<br>Vacancies %{y:.2f}%<br>Openings per unemployed %{customdata[2]}<extra></extra>';
    var cd = function (j) { return [j, fmtMonthYear(BEV_DATES[j] + '-01'), (BEV_V[j] / BEV_U[j]).toFixed(2)]; };
    /* months outside the zoomed frame (all grey ones): in Full range they get their own, darker trace so the
       view shows what the default hides; in the zoomed view they are off the axes anyway */
    var offFrame = function (j) { return BEV_U[j] < 3 || BEV_U[j] > 10 || BEV_V[j] < 1 || BEV_V[j] > 8; };
    var hid = [];
    if (!zoom) for (var h = 0; h < n; h++) if (offFrame(h) && bevEp(h).legend === false) hid.push(h);
    var eps = BEV_EP.map(function (e, r) {
        var ix = [];
        for (var j = 0; j < n; j++) if (bevEp(j) === e && hid.indexOf(j) < 0) ix.push(j);
        return { type: 'scatter', mode: 'markers', name: e.name, legendrank: 1 + r, showlegend: e.legend !== false,
            x: ix.map(function (j) { return BEV_U[j]; }), y: ix.map(function (j) { return BEV_V[j]; }), customdata: ix.map(cd),
            marker: { size: dia(e.area), color: e.color, opacity: e.op, line: e.edge ? { color: e.edge, width: 0.75 } : { width: 0 } },
            /* the hover names the episode, so colour is not the only cue */
            hovertemplate: ht.replace('<extra>', '<br><i>' + e.hover + '</i><extra>') };
    });
    var c = bevCurve(s);
    var u = BEV_U[i], v = BEV_V[i], th = v / u, us = bevSteadyU(th, s);
    /* the dotted ray stops 0.6 points past the farther of the month and the model point, and below 7.2 (the legend) */
    var rayX = Math.min(xr[1], Math.max(u, us) + 0.6), yCap = yr[1] - 0.8;
    var rayEnd = th * rayX > yCap ? [yCap / th, yCap] : [rayX, th * rayX];
    var m22 = BEV_DATES.indexOf('2022-03'), ep = bevEp(i);
    /* the guide's draw order: grey, normal times, curve, steep tradeoff, recent, highlighted months on top */
    var hidTrace = { type: 'scatter', mode: 'markers', name: 'Outside the 3–10% view', legendrank: 9, showlegend: hid.length > 0,
        x: hid.map(function (j) { return BEV_U[j]; }), y: hid.map(function (j) { return BEV_V[j]; }), customdata: hid.map(cd),
        marker: { size: dia(35), color: '#6E6E6E', opacity: 0.75, line: { color: '#3A3A3A', width: 0.75 } },
        hovertemplate: ht.replace('<extra>', '<br><i>Outside the 3–10% view</i><extra>') };
    var data = [eps[0], eps[1], hidTrace, eps[2],
        { type: 'scatter', mode: 'lines', name: bevIsDefault() ? 'Beveridge curve' : 'Your Beveridge curve', legendrank: 1,
          x: c.map(function (p) { return p[0]; }), y: c.map(function (p) { return p[1]; }),
          line: { color: BEV_CURVE, width: 4 * k }, hovertemplate: (bevIsDefault() ? 'Beveridge curve' : 'Your Beveridge curve') + '<br>Unemployment %{x:.1f}%<br>Vacancies %{y:.1f}%<extra></extra>' },
        eps[3], eps[4],
        { type: 'scatter', mode: 'lines', name: 'Same openings per unemployed', showlegend: false, x: [0, rayEnd[0]], y: [0, rayEnd[1]],
          line: { color: '#5b5b5b', width: 1.4, dash: 'dot' }, hoverinfo: 'skip' },
        { type: 'scatter', mode: 'markers', showlegend: false, x: [BEV_U[m22]], y: [BEV_V[m22]], hoverinfo: 'skip',
          marker: { size: dia(175), color: '#DA6B5C', line: { width: 0 } } },
        { type: 'scatter', mode: 'markers', showlegend: false, x: [u], y: [v], hoverinfo: 'skip',
          marker: { size: dia(200), color: ep.color, line: { color: BEV_RING, width: 2.5 * k } } },
        { type: 'scatter', mode: 'markers', name: 'Curve at same openings', showlegend: false, x: [us], y: [th * us], hoverinfo: 'skip',
          marker: { size: dia(80), color: 'rgba(0,0,0,0)', line: { color: BEV_CURVE, width: 2.5 * k } } }
    ];
    /* legend: curve first, then the three episodes, as in B&P */
    data[4].legendrank = 0;
    /* arrow labels in the guide's style: "<- October 2026" to the right of the point, flipped near the right edge */
    var lab = function (k, halo) {
        var right = BEV_U[k] > xr[0] + 0.6 * (xr[1] - xr[0]), name = fmtMonthYear(BEV_DATES[k] + '-01');
        return { x: BEV_U[k], y: BEV_V[k], text: right ? name + ' →' : '← ' + name, showarrow: false,
            xanchor: right ? 'right' : 'left', xshift: (right ? -1 : 1) * (dia(200) / 2 + 5), yanchor: 'middle',
            font: { size: fs(16), color: PL.ink }, bgcolor: halo ? 'rgba(255,255,255,0.8)' : 'rgba(0,0,0,0)' };
    };
    var ann = [
        { xref: 'paper', yref: 'paper', x: 0, y: 1, xanchor: 'left', yanchor: 'bottom', xshift: -6, yshift: 8, showarrow: false,
          text: 'Job vacancy rate (%)', font: { size: fs(17), color: PL.ink } },
        lab(i, us > xr[1])
    ];
    if (i !== m22) ann.push(lab(m22, false));
    var a20 = BEV_DATES.indexOf('2020-04');   /* Full range: name the pandemic peak, the farthest hidden month */
    if (!zoom && a20 >= 0 && i !== a20) ann.push(lab(a20, true));   /* halo: the label crosses the curve on narrow plots */
    if (us > xr[1]) {   /* the curve point lies further along the curve, past the right edge: label the curve's end */
        var cEnd = c.filter(function (p) { return p[0] <= xr[1] && p[1] != null; }).pop();
        if (cEnd) ann.push({ x: xr[1], y: cEnd[1], text: 'Curve: ' + us.toFixed(1) + '% (off chart) →', showarrow: false,
            xanchor: 'right', yanchor: 'bottom', yshift: 3 * k + 8, font: { size: fs(15), color: BEV_CURVE } });
    }
    var nLeg = data.filter(function (t) { return t.showlegend !== false; }).length;
    var leg, mt = 44, mb = 66;
    if (narrow) {
        mb = 56 + nLeg * 22;   /* trimmed 2026-12-07: less white space between the legend and the sliders */
        leg = { orientation: 'v', x: 0, y: -70 / plotH, xanchor: 'left', yanchor: 'top', font: { size: fs(17) }, traceorder: 'normal', itemsizing: 'constant' };
    } else {
        /* the guide's "northeast" legend with the box off: inside the empty upper-right corner, no frame or fill */
        leg = { orientation: 'v', x: 0.99, y: 0.99, xanchor: 'right', yanchor: 'top', bgcolor: 'rgba(0,0,0,0)', borderwidth: 0,
                font: { size: fs(17) }, traceorder: 'normal', itemwidth: 40, itemsizing: 'constant' };
    }
    var axis = { gridcolor: '#dcdcdc', zeroline: false, showline: true, linecolor: '#333', linewidth: 1.2,
                 ticks: 'outside', ticklen: 6, tickcolor: '#333', tickfont: { size: fs(18), color: PL.ink }, fixedrange: true };
    var layout = {
        autosize: false, width: plotW + ml + mr, height: plotH + mt + mb,
        font: { family: BEV_FONT, size: 14, color: PL.ink },
        margin: { l: ml, r: mr, t: mt, b: mb }, paper_bgcolor: '#fff', plot_bgcolor: '#fff',
        showlegend: true, hovermode: 'closest', legend: leg,
        xaxis: Object.assign({ range: xr, dtick: zoom ? 1 : 2, title: { text: 'Unemployment rate (%)', font: { size: fs(17), color: PL.ink }, standoff: 10 } }, axis),
        yaxis: Object.assign({ range: yr, dtick: 1 }, axis),
        annotations: ann,
        /* close the frame at the top and right in the grid colour, as B&P's grid does */
        shapes: [{ type: 'rect', xref: 'paper', yref: 'paper', x0: 0, y0: 0, x1: 1, y1: 1, line: { color: '#dcdcdc', width: 1 }, layer: 'below' }]
    };
    return { data: data, layout: layout, plotH: plotH, narrow: narrow };
}
function bevDraw() {
    var el = document.getElementById('bev-plot');
    if (!el || el.offsetParent === null) return;
    var f = bevFigure(el);
    BEV.narrow = plNarrow();
    Plotly.react(el, f.data, f.layout, PL_CFG);
    var s = BEV, i = s.idx;
    el.setAttribute('aria-label', 'Scatter of the monthly vacancy rate against the unemployment rate since 1948, with the Beveridge curve (' +
        (bevIsDefault() ? 'default, ' : 'moved, ') + 'separation rate ' + s.d.toFixed(2) + '% a month, efficiency ' + s.chi.toFixed(2) + ', curvature ' + s.nu.toFixed(2) + '). Selected month ' + fmtMonthYear(BEV_DATES[i] + '-01') + '. The readout above gives the result.');
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.on('plotly_click', function (ev) {
            var p = ev.points && ev.points[0];
            if (!p || !p.customdata || p.customdata[0] == null) return;
            bevSelect(p.customdata[0]);
            ga('bev_select_month', { month: BEV_DATES[BEV.idx], source: 'chart', category: 'beveridge-curve' });
        });
    }
    bevReadout();
}
function bevSelect(i) { BEV.idx = Math.max(0, Math.min(BEV_DATES.length - 1, i)); bevDraw(); }
function bevSetAx(ax) {
    BEV.ax = ax;
    document.querySelectorAll('.bev-ax').forEach(function (b) { var on = b.dataset.ax === ax; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
    bevDraw();
}
function bevHash() {
    var s = BEV, p = [];
    if (Math.abs(s.d - BEV_DEF.d) > 1e-9) p.push('d=' + s.d.toFixed(2));
    if (Math.abs(s.chi - BEV_DEF.chi) > 1e-9) p.push('chi=' + s.chi.toFixed(2));
    if (Math.abs(s.nu - BEV_DEF.nu) > 1e-9) p.push('nu=' + s.nu.toFixed(2));
    if (s.idx !== BEV_DATES.length - 1) p.push('m=' + BEV_DATES[s.idx]);
    if (s.ax !== 'zoom') p.push('ax=full');
    return '#beveridge-curve' + (p.length ? '?' + p.join('&') : '');
}
function bevInit(cat) {
    BEV = { d: BEV_DEF.d, chi: BEV_DEF.chi, nu: BEV_DEF.nu, ax: 'zoom', idx: BEV_DATES.length - 1 };
    var q = parseHash(location.hash).params, num = function (x, lo, hi, dflt) { var v = parseFloat(x); return isNaN(v) ? dflt : Math.max(lo, Math.min(hi, v)); };
    BEV.d = num(q.d, 1, 5, BEV.d); BEV.chi = num(q.chi, 0.8, 3.5, BEV.chi); BEV.nu = num(q.nu, 0.3, 3, BEV.nu);   /* earlier mockup keys (mf, eta, a) are ignored */
    if (q.m && BEV_DATES.indexOf(q.m) >= 0) BEV.idx = BEV_DATES.indexOf(q.m);
    if (q.ax === 'full') BEV.ax = 'full';
    var root = document.querySelector('#panel-' + cat.id + ' .bev-figure');
    root.querySelectorAll('.bev-ax').forEach(function (b) { b.addEventListener('click', function () { bevSetAx(b.dataset.ax); }); });
    root.querySelectorAll('.bev-step').forEach(function (b) { b.addEventListener('click', function () { bevSelect(BEV.idx + parseInt(b.dataset.step, 10)); ga('bev_select_month', { month: BEV_DATES[BEV.idx], source: 'stepper', category: 'beveridge-curve' }); }); });
    var adjT = null;
    ['d', 'a', 'c'].forEach(function (k) {
        document.getElementById('bev-' + k).addEventListener('input', function (e) {
            var x = parseFloat(e.target.value);
            if (k === 'd') BEV.d = x; else if (k === 'a') BEV.chi = x; else BEV.nu = x;
            bevOutputs(); bevDraw();
            clearTimeout(adjT); adjT = setTimeout(function () { ga('bev_adjust', { input: { d: 'separation_rate', a: 'matching_efficiency', c: 'curvature' }[k], category: 'beveridge-curve' }); }, 800);
        });
    });
    root.querySelector('.bev-reset').addEventListener('click', function () {
        BEV.d = BEV_DEF.d; BEV.chi = BEV_DEF.chi; BEV.nu = BEV_DEF.nu; bevSetSliders(); bevDraw(); ga('bev_reset', { category: 'beveridge-curve' });
    });
    root.querySelector('.bev-link').addEventListener('click', function (e) {
        var url = shareUrl(bevHash());
        history.replaceState(null, '', bevHash());
        if (navigator.clipboard) navigator.clipboard.writeText(url).catch(function () {});
        var t = e.currentTarget.querySelector('.dash-share-text'); t.textContent = 'Link copied'; setTimeout(function () { t.textContent = 'Copy link to this view'; }, 1800);
    });
    root.querySelector('.bev-png').addEventListener('click', function () {
        var L = document.getElementById('bev-plot').layout;
        Plotly.downloadImage(document.getElementById('bev-plot'), { format: 'png', filename: 'beveridge-curve', width: 1200, height: Math.round(1200 * L.height / L.width) });
    });
    bevSetSliders();
    if (BEV.ax === 'full') bevSetAx('full'); else bevDraw();
    window.addEventListener('resize', function () {
        clearTimeout(BEV.rt); BEV.rt = setTimeout(function () { if (BEV) bevDraw(); }, 150);
    });
}

/* ---------- Phillips curve tab (2026-12-09; plan: Claude support files/PHILLIPS_TOOL_PLAN.md) ----------
   Built like the Beveridge tab (bev*), sharing its layout classes, episodes, colours and font. Model (Crust,
   Lansing and Petrosky-Nadeau 2023; NLPC project estimate_nlpc.m): pi = pi* + gamma / q(theta) - mcbar,
   q(theta) = (chi^-nu + theta^nu)^(-1/nu), theta = V/U.
   mcbar is reset with gamma and nu so the curve keeps its value at mean tightness thetabar (the sliders change
   its shape, pi* its level): pi(theta) = pibar + (pi* - 2) + gamma (1/q(theta) - 1/q(thetabar)). Defaults: the NLPC
   project's estimate (chi 2.33, nu 1.15, gamma 2.01, mcbar 2.01; NPN 2026-12-09, plan section 14). Data: assets/data/phillips_data.js,
   written by export_website_phillips.py (NPNs Data Tools). */
var PC = null;
var PC_OK = typeof PC_EST !== 'undefined';
function pcInvQ(th, nu) { return Math.pow(Math.pow(PC_EST.chi, -nu) + Math.pow(th, nu), 1 / nu); }   /* 1 / q(theta), the hiring cost per unit of gamma */
var PC_DEF = PC_OK ? { g: PC_EST.gamma, nu: PC_EST.nu, ps: PC_EST.pi_star, tb: PC_EST.thetabar } : null;
if (PC_OK) PC_DEF.pb = PC_EST.pi_star + PC_EST.gamma * pcInvQ(PC_EST.thetabar, PC_EST.nu) - PC_EST.mc_bar;   /* default curve at thetabar */
function pcCurve(th, s) { return PC_DEF.pb + (s.ps - PC_DEF.ps) + s.g * (pcInvQ(th, s.nu) - pcInvQ(PC_DEF.tb, s.nu)); }
function pcMon(i) { var d = new Date(PC_DATES[i] + '-01T00:00:00Z'); return d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }) + ' ' + d.getUTCFullYear(); }
function pcIsDefault() { return Math.abs(PC.g - PC_DEF.g) < 1e-9 && Math.abs(PC.nu - PC_DEF.nu) < 1e-9 && Math.abs(PC.ps - PC_DEF.ps) < 1e-9; }

function pcHtml(cat) {
    var sl = function (id, label) {
        return '<div class="be-slider bev-slider" id="pc-row-' + id + '"><label for="pc-' + id + '"><span id="pc-lab-' + id + '">' + label + '</span>' +
            '<output id="pc-' + id + '-out" for="pc-' + id + '"></output></label>' +
            '<input type="range" id="pc-' + id + '" data-k="' + id + '" aria-labelledby="pc-lab-' + id + '"></div>';
    };
    return '<figure class="dashboard-chart-card dashboard-figure bev-figure pc-figure" data-chart="pc">' +
        '<div class="dashboard-figure-head">' +
        '<div class="chart-controls">' +
        '<div class="chart-control-group" role="group" aria-label="Month">' +
        '<span class="chart-control-label">Month</span>' +
        '<button class="dash-toggle be-step pc-step" data-step="-1" aria-label="Previous month">&lsaquo;</button>' +
        '<span class="be-month" id="pc-month"></span>' +
        '<button class="dash-toggle be-step pc-step" data-step="1" aria-label="Next month">&rsaquo;</button></div>' +
        '</div></div>' +
        '<div class="bev-grid pc-grid">' +
        '<p class="be-calc-read bev-read" id="pc-read" aria-live="polite"></p>' +
        '<div class="bev-panel pc-panel"><p class="bev-panel-h">Move the curve</p>' +
        sl('g', 'Inflation sensitivity to tightness &gamma;') +
        sl('n', 'Matching curvature &nu;') +
        sl('p', 'Expected inflation &pi;*, percent') +
        '<button class="dash-toggle bev-reset pc-reset" type="button">Reset to default</button>' +
        '<p class="dashboard-source bev-meta">Defaults: the estimated curve, with &gamma; = 2.01, &nu; = 1.15 (&chi; = 2.33) and &pi;* = 2 percent. &gamma; and &nu; change the curve&rsquo;s shape around average tightness; &pi;* moves it up or down.</p>' +
        '</div>' +
        '<div class="dashboard-plot bev-plot" id="pc-plot" role="img" aria-describedby="pc-read"></div>' +
        '</div>' +
        '<p class="dashboard-source dashboard-note" id="pc-note"></p>' +
        '<p class="dashboard-source">Source: Bureau of Labor Statistics and Bureau of Economic Analysis via FRED (JOLTS, Current Population Survey, PCE price index); author&rsquo;s calculations.</p>' +
        '<div class="dash-advanced"><button class="dash-advanced-toggle" aria-expanded="false" data-target="advctl_pc">' +
        '<span class="dash-advanced-gear" aria-hidden="true">⚙</span><span class="dash-advanced-label">Chart options</span>' +
        '<span class="dash-advanced-caret" aria-hidden="true">▾</span></button>' +
        '<div class="dash-advanced-body" id="advctl_pc" hidden><div class="chart-controls dash-advanced-rail">' +
        '<div class="chart-control-group" role="group" aria-label="Axes" id="pc-ax-group"><span class="chart-control-label">Axes</span>' +
        '<button class="dash-toggle pc-ax active" data-ax="full" aria-pressed="true">Full range</button>' +
        '<button class="dash-toggle pc-ax" data-ax="zoom" aria-pressed="false">Tight end (0.4&ndash;2.5)</button></div>' +
        '</div></div></div>' +
        '<div class="dash-share-row">' +
        '<button class="dash-share pc-link" title="Copy a link that reopens this view"><span class="dash-share-text">Copy link to this view</span></button>' +
        '<button class="dash-share pc-png" title="Download this chart as a PNG image">Download PNG</button>' +
        '</div></figure>';
}

function pcSetSliders() {
    var g = document.getElementById('pc-g'), n = document.getElementById('pc-n'), p = document.getElementById('pc-p');
    g.min = 0.2; g.max = 4; g.step = 0.01; g.value = PC.g;
    n.min = 0.3; n.max = 4; n.step = 0.02; n.value = PC.nu;
    p.min = 0; p.max = 5; p.step = 0.05; p.value = PC.ps;
    pcOutputs();
}
function pcOutputs() {
    var set = function (id, t, said) { var o = document.getElementById('pc-' + id + '-out'), i = document.getElementById('pc-' + id); o.textContent = t; i.setAttribute('aria-valuetext', said || t); };
    var rel = function (v, d, up, down) { return Math.abs(v - d) < 0.005 ? ', default' : v > d ? up : down; };
    set('g', PC.g.toFixed(2), 'gamma ' + PC.g.toFixed(2) + rel(PC.g, PC_DEF.g, ', more sensitive than default', ', less sensitive than default'));
    set('n', PC.nu.toFixed(2), 'nu ' + PC.nu.toFixed(2) + rel(PC.nu, PC_DEF.nu, ', above default', ', below default'));
    set('p', PC.ps.toFixed(2) + '%', 'expected inflation ' + PC.ps.toFixed(2) + ' percent');
}
var pcReadTimer = null;
function pcReadout() {
    var i = PC.idx, uv = PC_UV[i], th = 1 / uv, p = PC_PI[i];
    var cR = Math.round(pcCurve(th, PC) * 10) / 10, pR = Math.round(p * 10) / 10, gap = Math.round((pR - cR) * 10) / 10;
    var who = pcIsDefault() ? 'the curve' : 'your curve';
    var html = 'In <b>' + fmtMonthYear(PC_DATES[i] + '-01') + '</b> there were <b>' + uv.toFixed(2) + '</b> unemployed people per job opening. ' +
        'At that tightness, ' + who + ' is at <b>' + cR.toFixed(1) + '%</b>; core PCE inflation was <b>' + pR.toFixed(1) + '%</b>' +
        (gap === 0 ? ', on the curve.' : ', <b>' + Math.abs(gap).toFixed(1) + ' point' + (Math.abs(gap) === 1 ? '' : 's') + ' ' + (gap < 0 ? 'below' : 'above') + '</b> it.') +
        ' <span class="pc-miss">Months typically sit about ' + PC_EST.rmse_pt.toFixed(1) + ' point off the curve.</span>';
    clearTimeout(pcReadTimer);
    pcReadTimer = setTimeout(function () { document.getElementById('pc-read').innerHTML = html; }, 120);
    document.getElementById('pc-month').textContent = pcMon(i);
}
function pcNote() {
    return 'Note: Each dot is one month since December 2000; grey dots are 2018 to February 2022. The thin line joins the months since November 2025. ' +
        'The ringed dot is the selected month; the dotted line runs to the curve&rsquo;s value at the same tightness (hollow ring). ' +
        'The horizontal line marks 2 percent, the Federal Reserve&rsquo;s goal for headline PCE inflation.';
}

/* The Beveridge tab's episodes (B&P Chart 3 colours, opacities, marker areas), without the pre-2000 months */
var PC_EP = [
    { key: 'other', name: '2018–Feb 2022', hover: '2018 to February 2022', from: '2018-01', to: '2022-02', color: '#B2B2B2', op: 0.35, area: 15, legend: false, edge: '#9a9a9a' },
    { key: 'normal', name: 'Normal times', hover: 'Normal times (Dec 2000 to Dec 2017)', from: '2000-12', to: '2017-12', color: '#00837E', op: 0.6, area: 35, edge: '#005F5B' },
    { key: 'steep', name: 'Steep tradeoff times', hover: 'Steep tradeoff (Mar 2022 to Dec 2024)', from: '2022-03', to: '2024-12', color: '#DA6B5C', op: 0.9, area: 35 },
    { key: 'recent', name: 'Recent (since Jan. 2025)', hover: 'Recent (since Jan 2025)', from: '2025-01', to: '9999-12', color: '#F0B921', op: 0.9, area: 35, edge: '#9A7600' }];
function pcEp(k) {
    var d = PC_DATES[k];
    for (var e = 0; e < PC_EP.length; e++) if (d >= PC_EP[e].from && d <= PC_EP[e].to) return PC_EP[e];
    return PC_EP[0];
}
if (PC_OK && document.fonts && document.fonts.load) document.fonts.load('16px Figtree').then(function () { if (PC) pcDraw(); }).catch(function () {});

function pcFigure(el) {
    var s = PC, narrow = plNarrow(), n = PC_DATES.length, i = s.idx;
    var X = function (j) { return PC_UV[j]; };
    var xr = s.ax === 'zoom' ? [0.4, 2.5] : [0, 7], yr = [0, 6];
    var grid = el.parentNode, stacked = window.matchMedia('(max-width: 900px)').matches;
    var avail = stacked ? (grid.clientWidth || 700) : (grid.clientWidth - 280 - 32), ml = 48, mr = 18, ratio = 1.33;
    var plotW = avail - ml - mr, plotH;
    if (narrow) plotH = Math.round(plotW / 0.95);
    else { plotH = Math.round(plotW / ratio); if (plotH > 560) { plotH = 560; plotW = Math.round(ratio * plotH); } }
    var k = Math.max(1.0, Math.min(1.7, plotW / 390));
    var dia = function (area) { return Math.sqrt(area) * k; };
    var fsc = Math.max(0.72, Math.min(1, plotW / 638)), fs = function (px) { return Math.round(px * fsc); };
    var ht = '<b>%{customdata[1]}</b><br>Unemployed per opening %{customdata[2]}<br>Openings per unemployed %{customdata[3]}<br>Core PCE inflation %{y:.2f}%<extra></extra>';
    var cd = function (j) { return [j, fmtMonthYear(PC_DATES[j] + '-01'), PC_UV[j].toFixed(2), (1 / PC_UV[j]).toFixed(2)]; };
    var eps = PC_EP.map(function (e, r) {
        var ix = [];
        for (var j = 0; j < n; j++) if (pcEp(j) === e) ix.push(j);
        return { type: 'scatter', mode: 'markers', name: e.name, legendrank: 1 + r, showlegend: e.legend !== false, cliponaxis: true,
            x: ix.map(X), y: ix.map(function (j) { return PC_PI[j]; }), customdata: ix.map(cd),
            marker: { size: dia(e.area), color: e.color, opacity: e.op, line: e.edge ? { color: e.edge, width: 0.75 } : { width: 0 } },
            hovertemplate: ht.replace('<extra>', '<br><i>' + e.hover + '</i><extra>') };
    });
    /* the curve on a tightness grid, drawn in whichever unit the x-axis uses */
    var cx = [], cy = [];
    for (var lt = Math.log(0.1); lt <= Math.log(4); lt += 0.01) {
        var th = Math.exp(lt), xv = 1 / th;
        if (xv < xr[0] - 0.05 || xv > xr[1] + 0.05) continue;
        cx.push(xv); cy.push(pcCurve(th, s));
    }
    var cname = pcIsDefault() ? 'Phillips curve' : 'Your Phillips curve';
    var xi = X(i), pi = PC_PI[i], ci = pcCurve(1 / PC_UV[i], s), ep = pcEp(i);
    /* months since November 2025: the path the December 2026 Post describes */
    var p0 = PC_DATES.indexOf('2025-11'), path = [];
    if (p0 >= 0) for (var q = p0; q < n; q++) path.push(q);
    var m22 = PC_DATES.indexOf('2022-03');
    var data = [eps[0], eps[1],
        { type: 'scatter', mode: 'lines', name: cname, legendrank: 0, x: cx, y: cy,
          line: { color: BEV_CURVE, width: 4 * k }, hovertemplate: cname + '<br>Unemployed per opening %{x:.2f}<br>Core PCE inflation %{y:.1f}%<extra></extra>' },
        eps[2], eps[3],
        { type: 'scatter', mode: 'lines', showlegend: false, hoverinfo: 'skip', x: path.map(X), y: path.map(function (j) { return PC_PI[j]; }),
          line: { color: '#7A5D00', width: 1.6 } },
        { type: 'scatter', mode: 'lines', showlegend: false, hoverinfo: 'skip', x: [xi, xi], y: [pi, ci],
          line: { color: '#5b5b5b', width: 1.4, dash: 'dot' } },
        { type: 'scatter', mode: 'markers', showlegend: false, hoverinfo: 'skip', x: [X(m22)], y: [PC_PI[m22]],
          marker: { size: dia(175), color: '#DA6B5C', line: { width: 0 } } },
        { type: 'scatter', mode: 'markers', showlegend: false, hoverinfo: 'skip', x: [xi], y: [pi],
          marker: { size: dia(200), color: ep.color, line: { color: BEV_RING, width: 2.5 * k } } },
        { type: 'scatter', mode: 'markers', showlegend: false, hoverinfo: 'skip', x: [xi], y: [ci],
          marker: { size: dia(80), color: 'rgba(0,0,0,0)', line: { color: BEV_CURVE, width: 2.5 * k } } }
    ];
    var inX = function (x) { return x >= xr[0] && x <= xr[1]; };
    var lab = function (j, opt) {
        var x = X(j), right = x > xr[0] + 0.62 * (xr[1] - xr[0]), name = (opt && opt.short) ? pcMon(j) : fmtMonthYear(PC_DATES[j] + '-01');
        var r = (opt && opt.flip) ? !right : right;
        return { x: x, y: PC_PI[j], text: r ? name + ' →' : '← ' + name, showarrow: false,
            xanchor: r ? 'right' : 'left', xshift: (r ? -1 : 1) * (dia(opt && opt.small ? 35 : 200) / 2 + 5), yanchor: 'middle', yshift: (opt && opt.dy) || 0,
            font: { size: fs(opt && opt.small ? 14 : 16), color: PL.ink }, bgcolor: 'rgba(255,255,255,0.9)' };
    };
    var ann = [
        { xref: 'paper', yref: 'paper', x: 0, y: 1, xanchor: 'left', yanchor: 'bottom', xshift: -6, yshift: 8, showarrow: false,
          text: 'Core PCE inflation (% from a year earlier)', font: { size: fs(17), color: PL.ink } },
        { xref: 'paper', x: 0.01, y: 2, xanchor: 'left', yanchor: 'bottom', yshift: 2, showarrow: false, text: '2 percent', font: { size: fs(14), color: '#5b5b5b' } }
    ];
    if (inX(xi)) ann.push(lab(i));
    if (i !== m22 && inX(X(m22))) ann.push(lab(m22));
    /* in the full frame the label would sit on the cluster */
    if (p0 >= 0 && i !== p0 && inX(X(p0)) && s.ax === 'zoom') ann.push(lab(p0, { small: true, dy: -10 }));
    if (!inX(xi)) ann.push({ xref: 'paper', yref: 'paper', x: 1, y: 1, xanchor: 'right', yanchor: 'bottom', yshift: 8, showarrow: false,
        text: fmtMonthYear(PC_DATES[i] + '-01') + ' is outside this view', font: { size: fs(14), color: BEV_RING } });
    var nLeg = data.filter(function (t) { return t.showlegend !== false; }).length;
    var leg, mt = 44, mb = 66;
    if (narrow) {
        mb = 56 + nLeg * 22;
        leg = { orientation: 'v', x: 0, y: -70 / plotH, xanchor: 'left', yanchor: 'top', font: { size: fs(17) }, traceorder: 'normal', itemsizing: 'constant' };
    } else {
        /* upper right, as the Beveridge tab */
        leg = { orientation: 'v', x: 0.99, y: 0.99, xanchor: 'right', yanchor: 'top', bgcolor: 'rgba(255,255,255,0.7)', borderwidth: 0,
                font: { size: fs(17) }, traceorder: 'normal', itemwidth: 40, itemsizing: 'constant' };
    }
    var axis = { gridcolor: '#dcdcdc', zeroline: false, showline: true, linecolor: '#333', linewidth: 1.2,
                 ticks: 'outside', ticklen: 6, tickcolor: '#333', tickfont: { size: fs(18), color: PL.ink }, fixedrange: true };
    var layout = {
        autosize: false, width: plotW + ml + mr, height: plotH + mt + mb,
        font: { family: BEV_FONT, size: 14, color: PL.ink },
        margin: { l: ml, r: mr, t: mt, b: mb }, paper_bgcolor: '#fff', plot_bgcolor: '#fff',
        showlegend: true, hovermode: 'closest', legend: leg,
        xaxis: Object.assign({ range: xr, dtick: s.ax === 'zoom' ? 0.5 : 1,
            title: { text: 'Unemployed people per job opening', font: { size: fs(17), color: PL.ink }, standoff: 10 } }, axis),
        yaxis: Object.assign({ range: yr, dtick: 1 }, axis),
        annotations: ann,
        shapes: [{ type: 'rect', xref: 'paper', yref: 'paper', x0: 0, y0: 0, x1: 1, y1: 1, line: { color: '#dcdcdc', width: 1 }, layer: 'below' },
                 { type: 'line', xref: 'paper', x0: 0, x1: 1, y0: 2, y1: 2, line: { color: '#5b5b5b', width: 1.5 }, layer: 'below' }]
    };
    return { data: data, layout: layout };
}
function pcDraw() {
    var el = document.getElementById('pc-plot');
    if (!el || el.offsetParent === null) return;
    var f = pcFigure(el);
    Plotly.react(el, f.data, f.layout, PL_CFG);
    var s = PC, i = s.idx;
    el.setAttribute('aria-label', 'Scatter of monthly core PCE inflation against unemployed people per job opening since December 2000, with the Phillips curve (' +
        (pcIsDefault() ? 'default' : 'moved') + ', inflation sensitivity to tightness ' + s.g.toFixed(2) + ', matching curvature ' + s.nu.toFixed(2) + ', expected inflation ' + s.ps.toFixed(2) + ' percent). Selected month ' +
        fmtMonthYear(PC_DATES[i] + '-01') + '. The readout above gives the result.');
    document.getElementById('pc-note').innerHTML = pcNote();
    if (!el.dataset.bound) {
        el.dataset.bound = '1';
        el.on('plotly_click', function (ev) {
            var p = ev.points && ev.points[0];
            if (!p || !p.customdata || p.customdata[0] == null) return;
            pcSelect(p.customdata[0]);
            ga('phillips_select_month', { month: PC_DATES[PC.idx], source: 'chart', category: 'phillips-curve' });
        });
    }
    pcReadout();
}
function pcSelect(i) { PC.idx = Math.max(0, Math.min(PC_DATES.length - 1, i)); pcDraw(); }
function pcSetAx(ax) {
    PC.ax = ax;
    document.querySelectorAll('.pc-figure .pc-ax').forEach(function (b) { var on = b.dataset.ax === PC.ax; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
    pcDraw();
}
function pcHash() {
    var s = PC, p = [];
    if (Math.abs(s.g - PC_DEF.g) > 1e-9) p.push('gam=' + s.g.toFixed(2));
    if (Math.abs(s.nu - PC_DEF.nu) > 1e-9) p.push('nu=' + s.nu.toFixed(2));
    if (Math.abs(s.ps - PC_DEF.ps) > 1e-9) p.push('pis=' + s.ps.toFixed(2));
    if (s.idx !== PC_DATES.length - 1) p.push('m=' + PC_DATES[s.idx]);
    if (s.ax !== (plNarrow() ? 'zoom' : 'full')) p.push('ax=' + s.ax);
    return '#phillips-curve' + (p.length ? '?' + p.join('&') : '');
}
function pcInit(cat) {
    PC = { g: PC_DEF.g, nu: PC_DEF.nu, ps: PC_DEF.ps, ax: 'full', idx: PC_DATES.length - 1 };
    /* keys gam, nu, pis, m, ax (never s: the shell's smoothing key) */
    var q = parseHash(location.hash).params, num = function (x, lo, hi, dflt) { var v = parseFloat(x); return isNaN(v) ? dflt : Math.max(lo, Math.min(hi, v)); };
    PC.g = num(q.gam, 0.2, 4, PC.g); PC.nu = num(q.nu, 0.3, 4, PC.nu); PC.ps = num(q.pis, 0, 5, PC.ps);
    if (q.m && PC_DATES.indexOf(q.m) >= 0) PC.idx = PC_DATES.indexOf(q.m);
    PC.ax = q.ax === 'zoom' || q.ax === 'full' ? q.ax : (plNarrow() ? 'zoom' : 'full');   /* phones open on the tight end (design review) */
    var root = document.querySelector('#panel-' + cat.id + ' .pc-figure');
    root.querySelectorAll('.pc-ax').forEach(function (b) { b.addEventListener('click', function () { pcSetAx(b.dataset.ax); }); });
    root.querySelectorAll('.pc-step').forEach(function (b) { b.addEventListener('click', function () { pcSelect(PC.idx + parseInt(b.dataset.step, 10)); ga('phillips_select_month', { month: PC_DATES[PC.idx], source: 'stepper', category: 'phillips-curve' }); }); });
    var adjT = null;
    ['g', 'n', 'p'].forEach(function (k) {
        document.getElementById('pc-' + k).addEventListener('input', function (e) {
            var x = parseFloat(e.target.value);
            if (k === 'g') PC.g = x; else if (k === 'n') PC.nu = x; else PC.ps = x;
            pcOutputs(); pcDraw();
            clearTimeout(adjT); adjT = setTimeout(function () { ga('phillips_adjust', { input: { g: 'sensitivity', n: 'curvature', p: 'expected_inflation' }[k], category: 'phillips-curve' }); }, 800);
        });
    });
    root.querySelector('.pc-reset').addEventListener('click', function () {
        PC.g = PC_DEF.g; PC.nu = PC_DEF.nu; PC.ps = PC_DEF.ps; pcSetSliders(); pcDraw(); ga('phillips_reset', { category: 'phillips-curve' });
    });
    root.querySelector('.pc-link').addEventListener('click', function (e) {
        var url = shareUrl(pcHash());
        history.replaceState(null, '', pcHash());
        if (navigator.clipboard) navigator.clipboard.writeText(url).catch(function () {});
        var t = e.currentTarget.querySelector('.dash-share-text'); t.textContent = 'Link copied'; setTimeout(function () { t.textContent = 'Copy link to this view'; }, 1800);
    });
    root.querySelector('.pc-png').addEventListener('click', function () {
        var L = document.getElementById('pc-plot').layout;
        Plotly.downloadImage(document.getElementById('pc-plot'), { format: 'png', filename: 'phillips-curve', width: 1200, height: Math.round(1200 * L.height / L.width) });
    });
    pcSetSliders();
    pcSetAx(PC.ax);
    window.addEventListener('resize', function () {
        clearTimeout(PC.rt); PC.rt = setTimeout(function () { if (PC) pcDraw(); }, 150);
    });
}

function panelHtml(cat) {
    var body;
    // Explicit "coming soon", OR a category whose data file failed to load:
    // degrade to a placeholder so one missing/404 data file can't blank the page.
    if (cat.pending || !hasData(cat)) {
        // A data-load failure still shows an explanatory line; an intentional
        // "coming soon" category (cat.pending === true) shows only that.
        var msg = (!hasData(cat) && !cat.pending)
            ? 'The data for this category could not be loaded. Please try again later.'
            : (typeof cat.pending === 'string' ? cat.pending : '');
        body = '<div class="dashboard-pending"><strong>Coming soon</strong>' +
            (msg ? '. ' + msg : '') + '</div>' + aboutHtml(cat);
    } else {
        var kpis = cat.kpis ? kpiHtml(cat.kpis('US')) : '';
        // Multi-chart categories can show one chart at a time (chartToggle); the
        // rest are hidden until selected. Single-chart categories render as before.
        var multi = cat.chartToggle && cat.charts.length > 1;
        var charts = cat.bev ? bevHtml(cat) : cat.pc ? pcHtml(cat) : cat.charts.map(function (c, i) { return chartCardHtml(cat, c, multi && i > 0); }).join('');
        var dl = cat.download
            ? '<p class="dashboard-download"><a href="' + cat.download.href + '" download>' + cat.download.label + '</a>' +
              (cat.download.note ? ' &middot; ' + cat.download.note : '') + '</p>'
            : '';
        // Dashboard-first ordering: numbers + chart(s) lead; prose sits below in
        // the "About this measure" box (open by default).
        body = '<div id="kpis_' + cat.id + '">' + kpis + '</div>' +
            chartSwitchHtml(cat) + charts + dl + (cat.calculator ? becHtml(cat) : '') + aboutHtml(cat) + technicalHtml(cat);
    }
    return '<section class="dashboard-panel" id="panel-' + cat.id + '" role="tabpanel" ' +
        'aria-labelledby="tab-' + cat.id + '" tabindex="0" hidden>' +
        '<h1 class="dashboard-panel-heading">' + cat.heading + '</h1>' +
        (cat.subtitle ? '<p class="dashboard-panel-subtitle">' + cat.subtitle + '</p>' : '') +
        body +
        '</section>';
}

/* Produce the spec to render for a chart, applying the current smoothing and
   (for rangePresets charts) the current trailing-year window. Single source of
   truth so buildChart / country / smoothing / range all render consistently. */
function buildSpec(cat, chartSpec) {
    var st = state[cat.id];
    var spec = chartSpec.build(st.country, st.smoothing, st.drift, st.showProj);
    if (chartSpec.rangePresets) {
        var anchor = (chartSpec.rangeAnchor === 'histEnd') ? spec.histEnd : null;
        spec = filterSpecToYears(spec, st.rangeYears[chartSpec.id] || null, anchor);
    }
    return spec;
}

/* Build a Chart for one categorical panel/canvas from a (spec, optionsFor). */
function buildPanelChart(canvasId, spec, optionsFor) {
    var canvas = document.getElementById(canvasId);
    if (!canvas) return null;
    var chartType = spec.chartType || (spec.datasets.some(function (d) { return d.type === 'bar'; }) ? 'bar' : 'line');
    return new Chart(canvas, {
        type: chartType,
        data: { labels: spec.labels || spec.dates, datasets: spec.datasets },
        options: optionsFor ? optionsFor(spec) : baseOptions(spec),
        plugins: [recessionPlugin, endLabelPlugin]
    });
}

/* Build a Chart instance for a chartSpec, wire slider/presets/source. */
function buildChart(cat, chartSpec) {
    var prefix = chartPrefix(cat, chartSpec);
    var country = state[cat.id].country;
    if (usesPlotly(chartSpec)) { buildPlotlyChart(cat, chartSpec, prefix); return; }

    // Two-panel view: build one Chart per panel; the entry carries `charts` (the
    // list of panel Chart instances) instead of a single `chart`.
    if (chartSpec.panels) {
        var panelCharts = chartSpec.panels.map(function (p) {
            return buildPanelChart('canvas_' + prefix + '__' + p.id, p.build(), p.optionsFor);
        });
        document.getElementById('source_' + prefix).innerHTML = chartSpec.source(country);
        state[cat.id].charts[chartSpec.id] = { charts: panelCharts, spec: chartSpec, prefix: prefix, applyPreset: null };
        return;
    }

    var spec = buildSpec(cat, chartSpec);
    var canvas = document.getElementById('canvas_' + prefix);
    // A chart may be categorical (spec.labels + custom axes via chartSpec.optionsFor)
    // rather than the default time-series (spec.dates + baseOptions).
    var chartType = spec.chartType || (spec.datasets.some(function (d) { return d.type === 'bar'; }) ? 'bar' : 'line');
    var chart = new Chart(canvas, {
        type: chartType,
        data: { labels: spec.labels || spec.dates, datasets: spec.datasets },
        options: chartSpec.optionsFor ? chartSpec.optionsFor(spec) : baseOptions(spec),
        plugins: [recessionPlugin, endLabelPlugin]
    });
    chart.$recessions = spec.recession;
    chart.$endLabels = spec.endLabels;
    document.getElementById('source_' + prefix).innerHTML = chartSpec.source(country);

    var entry = { chart: chart, spec: chartSpec, applyPreset: null, prefix: prefix, histEnd: spec.histEnd };
    state[cat.id].charts[chartSpec.id] = entry;

    if (chartSpec.rangeSlider) {
        var card = canvas.closest('.dashboard-chart-card');
        entry.clearPresets = function () {
            card.querySelectorAll('.dash-preset').forEach(function (b) {
                b.classList.remove('active'); b.setAttribute('aria-pressed', 'false');
            });
        };
        entry.applyPreset = setupRangeSlider(prefix, chart, spec.dates, spec.histEnd, entry);
        // Preset buttons: resolve the LIVE setter from `entry` at click time so a
        // country toggle (which rebuilds the slider) can't leave us calling a stale one.
        card.querySelectorAll('.dash-preset').forEach(function (btn) {
            btn.addEventListener('click', function () {
                var y = btn.dataset.years;
                if (y === 'null') entry.applyPreset(null);
                else if (y === 'HIST') entry.applyPreset('HIST');
                else entry.applyPreset(parseInt(y, 10));
                card.querySelectorAll('.dash-preset').forEach(function (b) {
                    b.classList.toggle('active', b === btn);
                    b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
                });
            });
        });
    }
}

function updateCountry(cat, country) {
    var st = state[cat.id];
    if (st.country === country) return;
    st.country = country;
    // update KPIs
    if (cat.kpis) {
        document.getElementById('kpis_' + cat.id).innerHTML = kpiHtml(cat.kpis(country, st.drift));
    }
    // update each chart
    cat.charts.forEach(function (chartSpec) {
        var entry = st.charts[chartSpec.id];
        if (entry && entry.plotly) {
            if (chartSpec.rangeSlider) { plotlySetupSlider(cat, chartSpec, entry); if (entry.clearPresets) entry.clearPresets(); }
            else renderPlotlyEntry(cat, chartSpec, entry);
            return;
        }
        var spec = buildSpec(cat, chartSpec);
        entry.chart.data.labels = spec.dates;
        // replace datasets wholesale (labels/colors/data may all differ)
        entry.chart.data.datasets = spec.datasets;
        entry.chart.$recessions = spec.recession;
        // re-point y bounds + soft-cap callback (US caps at ±1000; CA has none, so
        // the callback must be cleared or CA would stay clamped to the stale US cap).
        entry.chart.options.scales.y.min = spec.yMin;
        entry.chart.options.scales.y.max = spec.yMax;
        entry.chart.options.scales.y.afterDataLimits = (spec.yCapMin != null || spec.yCapMax != null)
            ? function (scale) {
                if (spec.yCapMin != null && scale.min < spec.yCapMin) scale.min = spec.yCapMin;
                if (spec.yCapMax != null && scale.max > spec.yCapMax) scale.max = spec.yCapMax;
            }
            : undefined;
        entry.chart.options.plugins.tooltip.callbacks.title = function (c) { return spec.titleFmt(c[0].label); };
        entry.chart.options.plugins.tooltip.callbacks.label = function (c) {
            if (c.parsed.y === null) return null;
            return revisionLabel(c, spec.valueFmt);
        };
        entry.chart.update();
        document.getElementById('source_' + entry.prefix).innerHTML = chartSpec.source(country);
        // re-point slider to new date array (lengths may differ); refresh the live setter
        if (chartSpec.rangeSlider) {
            entry.histEnd = spec.histEnd;
            entry.applyPreset = setupRangeSlider(entry.prefix, entry.chart, spec.dates, spec.histEnd, entry);
            if (entry.clearPresets) entry.clearPresets();
        }
    });
    // toggle button state
    document.querySelectorAll('#panel-' + cat.id + ' .dash-toggle[data-country]').forEach(function (btn) {
        var on = btn.dataset.country === country;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    // Endpoint-drift + projection toggles are US-only; hide them for Canada.
    document.querySelectorAll('#panel-' + cat.id + ' .dash-drift-group, #panel-' + cat.id + ' .dash-proj-group').forEach(function (g) {
        g.style.display = country === 'CA' ? 'none' : '';
    });
    if (cat.calculator) becCountry(country);
    ga('toggle_country', { country: country, page: 'data', category: cat.id });
}

/* Smoothing toggle: rebuild the affected chart's datasets in place (fading the
   bars + adding/removing the moving-average line) WITHOUT touching the x-range,
   so the current zoom is preserved. Only charts that declare `smoothing` react. */
function updateSmoothing(cat, window) {
    var st = state[cat.id];
    if (st.smoothing === window) return;
    st.smoothing = window;
    cat.charts.forEach(function (chartSpec) {
        if (!chartSpec.smoothing) return;
        var entry = st.charts[chartSpec.id];
        if (!entry) return;
        if (entry.plotly) { renderPlotlyEntry(cat, chartSpec, entry); return; }
        // buildSpec applies smoothing AND the current range window, so the two
        // controls compose. Swap labels + datasets and repaint.
        var spec = buildSpec(cat, chartSpec);
        entry.chart.data.labels = spec.dates;
        entry.chart.data.datasets = spec.datasets;
        entry.chart.update();
    });
    // button state within this panel
    document.querySelectorAll('#panel-' + cat.id + ' .dash-smooth').forEach(function (btn) {
        var on = parseInt(btn.dataset.window, 10) === window;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    ga('toggle_smoothing', { window: window, page: 'data', category: cat.id });
}

/* Endpoint-drift toggle: rebuild the affected chart's datasets in place, swapping
   the spliced series between full-sample and 36-month local drift. Preserves the
   current x-range. Only charts that declare `driftOptions` react. */
function updateDrift(cat, drift) {
    var st = state[cat.id];
    if (st.drift === drift) return;
    st.drift = drift;
    cat.charts.forEach(function (chartSpec) {
        if (!chartSpec.driftOptions) return;
        var entry = st.charts[chartSpec.id];
        if (!entry) return;
        if (entry.plotly) { renderPlotlyEntry(cat, chartSpec, entry); return; }
        var spec = buildSpec(cat, chartSpec);
        entry.chart.data.labels = spec.dates;
        entry.chart.data.datasets = spec.datasets;
        entry.chart.update();
    });
    // KPIs stay on the full-sample baseline (the 36-month is an overlay, not the
    // headline), so no KPI refresh here.
    document.querySelectorAll('#panel-' + cat.id + ' .dash-drift').forEach(function (btn) {
        var on = btn.dataset.drift === drift;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    ga('toggle_drift', { drift: drift, page: 'data', category: cat.id });
}

/* Projection show/hide toggle: rebuild datasets to include or omit the dashed
   forward paths. Preserves the current x-range. */
function updateProjection(cat, showProj) {
    var st = state[cat.id];
    if (st.showProj === showProj) return;
    st.showProj = showProj;
    cat.charts.forEach(function (chartSpec) {
        if (!chartSpec.projectionToggle) return;
        var entry = st.charts[chartSpec.id];
        if (!entry) return;
        if (entry.plotly) { renderPlotlyEntry(cat, chartSpec, entry); return; }
        var spec = buildSpec(cat, chartSpec);
        entry.chart.data.labels = spec.dates;
        entry.chart.data.datasets = spec.datasets;
        entry.chart.update();
    });
    document.querySelectorAll('#panel-' + cat.id + ' .dash-proj').forEach(function (btn) {
        var on = (btn.dataset.proj === 'true') === showProj;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    ga('toggle_projection', { show: showProj, page: 'data', category: cat.id });
}

/* Rebuild one chart entry in place from the current state (used by the category-wide
   anchor and breakdown toggles). Handles both single-canvas entries and two-panel
   entries (entry.charts = [Chart, ...] built from chartSpec.panels). Refreshes the
   shared source line too. */
function rebuildChartEntry(cat, chartSpec, entry) {
    if (!entry) return;
    if (entry.plotly) { renderPlotlyEntry(cat, chartSpec, entry); return; }
    var st = state[cat.id];
    if (chartSpec.panels) {
        chartSpec.panels.forEach(function (p, i) {
            var chart = entry.charts[i];
            if (!chart) return;
            var spec = p.build();
            chart.data.labels = spec.labels || spec.dates;
            chart.data.datasets = spec.datasets;
            if (p.optionsFor) chart.options = p.optionsFor(spec);
            chart.update();
        });
    } else {
        var spec = buildSpec(cat, chartSpec);
        entry.chart.data.labels = spec.labels || spec.dates;
        entry.chart.data.datasets = spec.datasets;
        if (spec.recession !== undefined) entry.chart.$recessions = spec.recession;
        // Categorical charts carry their own options builder; re-apply so axis
        // titles/tooltips that reference the year/breakdown update too.
        if (chartSpec.optionsFor) entry.chart.options = chartSpec.optionsFor(spec);
        entry.chart.update();
        // Refresh the screen-reader summary: a control that swaps the plotted series
        // (Rate / Detail) changes what the chart shows, so the static label written at
        // markup time would go stale.
        var cv = document.getElementById('canvas_' + entry.prefix);
        if (cv) cv.setAttribute('aria-label', ariaFor(chartSpec, spec));
    }
    document.getElementById('source_' + entry.prefix).innerHTML = chartSpec.source(st.country);
}

/* Anchor-year toggle: change the base year at which the composition is held fixed,
   then rebuild every chart in the category (the counterfactual line and the drivers
   panels depend on it) and refresh the KPI strip. Category-wide, so it syncs the
   button state across all chart cards in the panel. */
function updateAnchor(cat, year) {
    var st = state[cat.id];
    if (st.anchor === year) return;
    st.anchor = year;
    cat.charts.forEach(function (chartSpec) {
        rebuildChartEntry(cat, chartSpec, st.charts[chartSpec.id]);
    });
    if (cat.kpis) {
        document.getElementById('kpis_' + cat.id).innerHTML = kpiHtml(cat.kpis(st.country, null, year));
    }
    document.querySelectorAll('#panel-' + cat.id + ' .dash-anchor').forEach(function (btn) {
        var on = parseInt(btn.dataset.anchor, 10) === year;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    ga('select_anchor_year', { year: year, page: 'data', category: cat.id });
}

/* Breakdown toggle: change which composition dimension the counterfactual freezes
   (age / sex / age x sex), then rebuild every chart in the category and refresh the
   KPI strip. Category-wide, mirrors updateAnchor (some views change their number of
   series across breakdowns, so datasets are fully replaced). */
function updateBreakdown(cat, value) {
    var st = state[cat.id];
    if (st.breakdown === value) return;
    st.breakdown = value;
    cat.charts.forEach(function (chartSpec) {
        rebuildChartEntry(cat, chartSpec, st.charts[chartSpec.id]);
    });
    if (cat.kpis) {
        document.getElementById('kpis_' + cat.id).innerHTML = kpiHtml(cat.kpis(st.country, null, st.anchor));
    }
    document.querySelectorAll('#panel-' + cat.id + ' .dash-breakdown').forEach(function (btn) {
        var on = btn.dataset.breakdown === value;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    ga('select_breakdown', { breakdown: value, page: 'data', category: cat.id });
}

/* Framing toggle: switch the "What's driving it" views between the composition
   effect and the full change-since-base decomposition (and its relative variant),
   then rebuild every chart in the category and refresh the KPI strip. Category-wide,
   mirrors updateBreakdown. */
function updateFraming(cat, value) {
    var st = state[cat.id];
    if (st.framing === value) return;
    st.framing = value;
    cat.charts.forEach(function (chartSpec) {
        rebuildChartEntry(cat, chartSpec, st.charts[chartSpec.id]);
    });
    if (cat.kpis) {
        document.getElementById('kpis_' + cat.id).innerHTML = kpiHtml(cat.kpis(st.country, null, st.anchor));
    }
    document.querySelectorAll('#panel-' + cat.id + ' .dash-framing').forEach(function (btn) {
        var on = btn.dataset.framing === value;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    ga('select_framing', { framing: value, page: 'data', category: cat.id });
}

/* Rate toggle: switch which flow hazard the chart draws (outflow / inflow). The two
   differ by an order of magnitude; the y-axis follows because Chart.js auto-scales to the
   replaced datasets (these charts set no fixed yMin/yMax). Category-wide, mirrors
   updateFraming; no KPI strip on the category that uses this. */
function updateRate(cat, value) {
    var st = state[cat.id];
    if (st.rate === value) return;
    st.rate = value;
    cat.charts.forEach(function (chartSpec) {
        // Charts that hide this control don't depend on it; skip their redraw.
        if ((chartSpec.hideControls || []).indexOf('rate') !== -1) return;
        rebuildChartEntry(cat, chartSpec, st.charts[chartSpec.id]);
    });
    document.querySelectorAll('#panel-' + cat.id + ' .dash-rate').forEach(function (btn) {
        var on = btn.dataset.rate === value;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    ga('select_rate', { rate: value, page: 'data', category: cat.id });
}

/* Detail toggle: show the selected rate on its own, or split into the two components
   that sum to it. Changes the number of series, so datasets are fully replaced. */
function updateDetail(cat, value) {
    var st = state[cat.id];
    if (st.detail === value) return;
    st.detail = value;
    cat.charts.forEach(function (chartSpec) {
        if ((chartSpec.hideControls || []).indexOf('detail') !== -1) return;
        rebuildChartEntry(cat, chartSpec, st.charts[chartSpec.id]);
    });
    document.querySelectorAll('#panel-' + cat.id + ' .dash-detail').forEach(function (btn) {
        var on = btn.dataset.detail === value;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    ga('select_detail', { detail: value, page: 'data', category: cat.id });
}

/* Range preset: filter the chart's data to a window. `range` is a trailing-year
   number, a {since:YYYY} fixed-start object, or null (full history). Rebuilds via
   buildSpec (which slices the built data), so the time axis always fits the
   visible points — no axis clamp, no mis-drawn lines. */
function updateRange(cat, chartSpec, range) {
    var st = state[cat.id];
    var key = rangeKey(range);
    if (rangeKey(st.rangeYears[chartSpec.id]) === key) return;
    st.rangeYears[chartSpec.id] = parseRangeToken(range);
    var entry = st.charts[chartSpec.id];
    if (entry && entry.plotly) {
        renderPlotlyEntry(cat, chartSpec, entry);
    } else if (entry) {
        var spec = buildSpec(cat, chartSpec);
        entry.chart.data.labels = spec.dates;
        entry.chart.data.datasets = spec.datasets;
        entry.chart.update();
    }
    // button state within this chart card
    var card = document.querySelector('#panel-' + cat.id + ' .dashboard-chart-card[data-chart="' + chartSpec.id + '"]');
    if (card) {
        card.querySelectorAll('.dash-range-preset').forEach(function (btn) {
            var on = rangeKey(btn.dataset.years) === key;
            btn.classList.toggle('active', on);
            btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
    }
    ga('select_range', { years: key === 'full' ? 'all' : key, page: 'data', category: cat.id, chart: chartSpec.id });
}

/* ---------- Chart-view switch (shared by click handler + deep link) ---- */
// All Chart instances backing an entry (one for a single-canvas chart, N for a
// two-panel view). Empty array if the entry hasn't been built.
function entryCharts(e) {
    if (!e) return [];
    if (e.charts) return e.charts.filter(Boolean);
    return e.chart ? [e.chart] : [];
}

function switchChartView(cat, viewId) {
    var panel = document.getElementById('panel-' + cat.id);
    if (!panel) return;
    panel.querySelectorAll('.dashboard-chart-card[data-chart]').forEach(function (card) {
        var show = card.dataset.chart === viewId;
        card.hidden = !show;
        if (show) {
            var ve = state[cat.id].charts[viewId];
            if (ve && ve.plotly) renderPlotlyEntry(cat, cat.charts.find(function (c) { return c.id === viewId; }), ve);
            else entryCharts(ve).forEach(function (c) { c.resize(); });
        }
    });
    panel.querySelectorAll('.dash-chart-view').forEach(function (b) {
        var on = b.dataset.chartView === viewId;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    state[cat.id].activeView = viewId;
    // KPIs follow the active view for categories whose KPI strip depends on it
    // (Demographic Composition: level readout on the counterfactual/rates/shares
    // views, change decomposition on the drivers view).
    if (cat.kpis) {
        var kEl = document.getElementById('kpis_' + cat.id);
        if (kEl) kEl.innerHTML = kpiHtml(cat.kpis(state[cat.id].country, null, state[cat.id].anchor));
    }
}

/* ---------- Share: deep-link state encode/decode ----------------------
   Live navigation keeps the hash category-only (#id) to avoid history churn
   while dragging; the "Copy link" button builds the full parametric link on
   demand: #id?c=US&v=lfpr&r=25-100  (country, active chart view, range %). */
function chartRange(catId, chartId) {
    var prefix = slug(catId) + '__' + chartId;
    var lo = document.getElementById(prefix + 'RangeMin');
    var hi = document.getElementById(prefix + 'RangeMax');
    if (!lo || !hi) return null;
    return { lo: parseInt(lo.value, 10), hi: parseInt(hi.value, 10) };
}
function setChartRange(catId, chartId, lo, hi) {
    var prefix = slug(catId) + '__' + chartId;
    var minI = document.getElementById(prefix + 'RangeMin');
    var maxI = document.getElementById(prefix + 'RangeMax');
    if (!minI || !maxI) return;
    minI.value = Math.max(0, Math.min(100, lo));
    maxI.value = Math.max(0, Math.min(100, hi));
    // fire the slider's own handler (clears any active preset + redraws)
    maxI.dispatchEvent(new Event('input', { bubbles: true }));
}
/* Share links go through share/<tab>.html (v10.10, 2026-12-07): link previewers ignore the
   # in data.html#<tab>, so only a page of its own can show that tab's preview. The share page
   sends the visitor on to data.html#<tab>?<params>. Pages are built by og_card_build/build_og_card.py. */
function shareUrl(hash) {
    var s = hash.replace(/^#/, ''), q = s.indexOf('?');
    var tab = q >= 0 ? s.slice(0, q) : s, params = q >= 0 ? s.slice(q + 1) : '';
    return new URL('share/' + tab + '.html' + (params ? '?' + params : ''), location.href.split('#')[0].split('?')[0]).href;
}
function buildShareHash(cat, chartId) {
    var params = [];
    if (cat.hasCountry) params.push('c=' + state[cat.id].country);
    if (cat.chartToggle && chartId) params.push('v=' + chartId);
    if (state[cat.id].smoothing) params.push('s=' + state[cat.id].smoothing);
    // Endpoint drift and projection (breakeven, US only): written only when not the default.
    var spec0 = chartId ? cat.charts.find(function (c) { return c.id === chartId; }) : null;
    var usOnly = !cat.hasCountry || state[cat.id].country === 'US';
    if (usOnly && spec0 && spec0.driftOptions && state[cat.id].drift !== 'full') params.push('dr=' + state[cat.id].drift);
    if (usOnly && spec0 && spec0.projectionToggle && state[cat.id].showProj === false) params.push('p=0');
    // Calculator month and horizon, when a month other than the latest is loaded.
    if (cat.calculator && BEC.ready && !BEC.own && BEC.sel && BEC.country === state[cat.id].country) {
        if (BEC.sel !== becLatest()) params.push('m=' + BEC.sel.slice(0, 7));
        if (BEC.mode === 'lr') params.push('h=lr');
    }
    if (cat.ratePresets) params.push('rt=' + state[cat.id].rate);
    if (cat.detailPresets) params.push('dt=' + state[cat.id].detail);
    // rangePresets charts encode the trailing-year window as y=N; slider charts
    // still encode r=lo-hi.
    var chartSpec = chartId ? cat.charts.find(function (c) { return c.id === chartId; }) : null;
    if (chartSpec && chartSpec.rangePresets) {
        // Always encode the range token (including 'null' = full history) so a
        // shared link round-trips whichever preset is active — the default may be a
        // fixed start (e.g. since:1999) rather than full, so an absent param is
        // ambiguous. rangeKey gives 'full' | 'yN' | 'since:YYYY'; map to the token.
        var rk = rangeKey(state[cat.id].rangeYears[chartId]);
        params.push('y=' + (rk === 'full' ? 'null' : rk.indexOf('since:') === 0 ? rk : rk.slice(1)));
    } else {
        var r = chartId ? chartRange(cat.id, chartId) : null;
        if (r && !(r.lo === 0 && r.hi === 100)) params.push('r=' + r.lo + '-' + r.hi);
    }
    return '#' + cat.id + (params.length ? '?' + params.join('&') : '');
}
function parseHash(raw) {
    var s = (raw || '').replace(/^#/, '');
    var q = s.indexOf('?');
    var id = q >= 0 ? s.slice(0, q) : s;
    var params = {};
    if (q >= 0) {
        s.slice(q + 1).split('&').forEach(function (kv) {
            var p = kv.split('=');
            if (p[0]) params[p[0]] = decodeURIComponent(p[1] || '');
        });
    }
    return { id: id, params: params };
}
function applyViewState(cat, params) {
    // order matters: country rebuilds the slider, then view, then range
    if (params.c && cat.hasCountry && (params.c === 'US' || params.c === 'CA')) {
        updateCountry(cat, params.c);
    }
    var viewId = null;
    if (params.v && cat.chartToggle && state[cat.id].charts[params.v]) {
        switchChartView(cat, params.v);
        viewId = params.v;
    }
    if (params.s) {
        var w = parseInt(params.s, 10);
        if (!isNaN(w)) updateSmoothing(cat, w);
    }
    if (params.dr === 'loc' || params.dr === 'full') updateDrift(cat, params.dr);
    if (params.p === '0') updateProjection(cat, false);
    if (cat.calculator && BEC.ready && becSrc(BEC.country) && (params.m || params.h === 'lr')) {
        var bs = becSrc(BEC.country);
        var mIdx = params.m ? bs.dates.indexOf(params.m + '-01') : bs.now;
        if (mIdx >= 0) becLoad(mIdx, params.h === 'lr' ? 'lr' : 'sr', null);
    }
    // Rate / Detail: validate against the declared presets so a hand-edited hash can't
    // put the category into a state no button represents.
    if (params.rt && cat.ratePresets &&
        cat.ratePresets.some(function (o) { return o.v === params.rt; })) {
        updateRate(cat, params.rt);
    }
    if (params.dt && cat.detailPresets &&
        cat.detailPresets.some(function (o) { return o.v === params.dt; })) {
        updateDetail(cat, params.dt);
    }
    var targetChart = viewId || (cat.charts[0] && cat.charts[0].id);
    var targetSpec = cat.charts.find(function (c) { return c.id === targetChart; });
    if (params.y != null && targetSpec && targetSpec.rangePresets) {
        // params.y === 'null' is a valid value (full history), distinct from the
        // fixed-start default, so apply it too. parseRangeToken('null') -> null.
        updateRange(cat, targetSpec, parseRangeToken(params.y));
    }
    if (params.r) {
        var m = params.r.split('-');
        var lo = parseInt(m[0], 10), hi = parseInt(m[1], 10);
        if (!isNaN(lo) && !isNaN(hi) && targetChart) setChartRange(cat.id, targetChart, lo, hi);
    }
}
function copyShareLink(btn) {
    var catId = btn.dataset.cat, chartId = btn.dataset.chart;
    var cat = CATEGORIES.find(function (c) { return c.id === catId; });
    if (!cat) return;
    var url = shareUrl(buildShareHash(cat, chartId));
    var done = function () {
        var label = btn.querySelector('.dash-share-text') || btn;
        var prev = label.textContent;
        label.textContent = 'Link copied';
        btn.classList.add('copied');
        setTimeout(function () { label.textContent = prev; btn.classList.remove('copied'); }, 1800);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(done, function () { window.prompt('Copy this link:', url); });
    } else {
        window.prompt('Copy this link:', url);
    }
    ga('copy_chart_link', { category: catId, chart: chartId, page: 'data' });
}
function downloadChartPng(catId, chartId) {
    var entry = state[catId] && state[catId].charts[chartId];
    if (entry && entry.plotly && entry.panelIds) {
        var els = entry.panelIds.map(function (pid) { return document.getElementById('plot_' + entry.prefix + '__' + pid); });
        Promise.all(els.map(function (pe) {
            var lay = JSON.parse(JSON.stringify(pe.layout)); lay.paper_bgcolor = '#ffffff'; lay.plot_bgcolor = '#ffffff';
            return Plotly.toImage({ data: pe.data, layout: lay }, { format: 'png', width: pe.clientWidth || 520, height: lay.height, scale: 2 });
        })).then(function (urls) {
            var imgs = urls.map(function (u) { var im = new Image(); im.src = u; return im; });
            Promise.all(imgs.map(function (im) { return new Promise(function (ok) { im.onload = ok; }); })).then(function () {
                var gap = 48, w = imgs.reduce(function (s, im) { return s + im.width; }, 0) + gap * (imgs.length - 1);
                var h = imgs.reduce(function (m, im) { return Math.max(m, im.height); }, 0);
                var out = document.createElement('canvas'); out.width = w; out.height = h;
                var cx = out.getContext('2d'); cx.fillStyle = '#ffffff'; cx.fillRect(0, 0, w, h);
                var x = 0; imgs.forEach(function (im) { cx.drawImage(im, x, 0); x += im.width + gap; });
                var a = document.createElement('a'); a.href = out.toDataURL('image/png'); a.download = catId + '-' + chartId + '.png';
                document.body.appendChild(a); a.click(); document.body.removeChild(a);
            });
        });
        return;
    }
    if (entry && entry.plotly) {
        var el = document.getElementById('plot_' + entry.prefix);
        var f = { data: el.data, layout: JSON.parse(JSON.stringify(el.layout)) };
        f.layout.paper_bgcolor = '#ffffff'; f.layout.plot_bgcolor = '#ffffff';
        Plotly.toImage(f, { format: 'png', width: el.clientWidth || 1100, height: f.layout.height, scale: 2 }).then(function (url) {
            var a = document.createElement('a');
            a.href = url; a.download = catId + '-' + chartId + '.png';
            document.body.appendChild(a); a.click(); document.body.removeChild(a);
        });
        return;
    }
    var srcs = entryCharts(entry).map(function (c) { return c.canvas; });
    if (!srcs.length) return;
    // Chart.js canvases are transparent; composite onto white so the PNG isn't
    // see-through. Two-panel views are laid out side by side with a small gutter.
    var gap = srcs.length > 1 ? 24 : 0;
    var w = srcs.reduce(function (s, c) { return s + c.width; }, 0) + gap * (srcs.length - 1);
    var h = srcs.reduce(function (m, c) { return Math.max(m, c.height); }, 0);
    var out = document.createElement('canvas');
    out.width = w; out.height = h;
    var ctx = out.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, out.width, out.height);
    var x = 0;
    srcs.forEach(function (c) { ctx.drawImage(c, x, 0); x += c.width + gap; });
    var a = document.createElement('a');
    a.href = out.toDataURL('image/png');
    a.download = catId + '-' + chartId + '.png';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
}

/* ---------- Tabs & activation ----------------------------------------- */
var activeId = null;
var built = {}; // categories whose charts have been instantiated (lazy)

function activate(catId, fromHash) {
    var cat = CATEGORIES.find(function (c) { return c.id === catId; });
    if (!cat) return;
    activeId = catId;
    CATEGORIES.forEach(function (c) {
        var panel = document.getElementById('panel-' + c.id);
        var tab = document.getElementById('tab-' + c.id);
        var on = c.id === catId;
        panel.hidden = !on;
        tab.setAttribute('aria-selected', on ? 'true' : 'false');
        tab.tabIndex = on ? 0 : -1;
        document.getElementById('choice-' + c.id).setAttribute('aria-current', on ? 'true' : 'false');
    });
    // lazily build charts on first activation (Chart.js needs a visible canvas).
    // Skip categories that are pending OR whose data failed to load (rendered as
    // a placeholder by panelHtml) — buildChart would find no canvas otherwise.
    var renderable = !cat.pending && hasData(cat);
    if (!built[catId] && renderable) {
        cat.charts.forEach(function (chartSpec) { buildChart(cat, chartSpec); });
        built[catId] = true;
        if (cat.calculator) becInit(cat);
        if (cat.bev) bevInit(cat);
        if (cat.pc) pcInit(cat);
    } else if (built[catId]) {
        // ensure correct sizing after being unhidden
        cat.charts.forEach(function (chartSpec) {
            var pe = state[catId].charts[chartSpec.id];
            if (pe && pe.plotly) { renderPlotlyEntry(cat, chartSpec, pe); return; }
            entryCharts(pe).forEach(function (c) { c.resize(); });
        });
        if (cat.calculator) becCountry(state[catId].country);
        if (cat.bev) bevDraw();
        if (cat.pc) pcDraw();
    }
    if (!fromHash) history.replaceState(null, '', '#' + catId);
    ga('select_category', { category: catId, page: 'data' });
}

function initTabs() {
    var row = document.getElementById('dashboardTabsRow');
    row.innerHTML = CATEGORIES.map(function (c) {
        var soon = (c.pending || !hasData(c));
        return '<button class="dashboard-tab' + (soon ? ' dashboard-tab-soon' : '') + '" role="tab" id="tab-' + c.id + '" ' +
            'aria-controls="panel-' + c.id + '" aria-selected="false" tabindex="-1">' + c.tab +
            (soon ? '<span class="tab-soon-badge">soon</span>' : '') + '</button>';
    }).join('');
    var choices = document.getElementById('topicChoices');
    var trigger = document.getElementById('topicTrigger');
    CATEGORIES.forEach(function (category) {
        var choice = document.createElement('button');
        choice.type = 'button';
        choice.id = 'choice-' + category.id;
        choice.textContent = category.tab;
        choice.addEventListener('click', function () {
            choices.hidePopover();
            activate(category.id);
            trigger.focus({ preventScroll: true });
            window.scrollTo(0, 0);
        });
        choices.appendChild(choice);
    });
    choices.addEventListener('beforetoggle', function (event) {
        if (event.newState === 'open') {
            var bounds = trigger.getBoundingClientRect();
            choices.style.top = (bounds.bottom + 4) + 'px';
            choices.style.right = (document.documentElement.clientWidth - bounds.right) + 'px';
        }
    });
    window.addEventListener('resize', function () {
        if (choices.matches(':popover-open')) choices.hidePopover();
    });
    var tabs = Array.prototype.slice.call(row.querySelectorAll('.dashboard-tab'));
    tabs.forEach(function (tab, i) {
        tab.addEventListener('click', function () { activate(CATEGORIES[i].id); });
        tab.addEventListener('keydown', function (e) {
            var idx = null;
            if (e.key === 'ArrowRight') idx = (i + 1) % tabs.length;
            else if (e.key === 'ArrowLeft') idx = (i - 1 + tabs.length) % tabs.length;
            else if (e.key === 'Home') idx = 0;
            else if (e.key === 'End') idx = tabs.length - 1;
            if (idx !== null) { e.preventDefault(); tabs[idx].focus(); activate(CATEGORIES[idx].id); }
        });
    });
}

/* ---------- Delegated handlers: country toggle + technical details ----- */
function initDelegates() {
    document.getElementById('dashboardPanels').addEventListener('click', function (e) {
        // Breakdown toggle (which composition dimension the counterfactual freezes)
        var bd = e.target.closest('.dash-breakdown');
        if (bd) {
            var bdpanel = bd.closest('.dashboard-panel');
            var bdcat = CATEGORIES.find(function (c) { return 'panel-' + c.id === bdpanel.id; });
            updateBreakdown(bdcat, bd.dataset.breakdown);
            return;
        }
        // Framing toggle (composition effect vs. total change vs. relative)
        var fr = e.target.closest('.dash-framing');
        if (fr) {
            var frpanel = fr.closest('.dashboard-panel');
            var frcat = CATEGORIES.find(function (c) { return 'panel-' + c.id === frpanel.id; });
            updateFraming(frcat, fr.dataset.framing);
            return;
        }
        // Rate toggle (which flow hazard the Unemployment Flows chart draws)
        var rt = e.target.closest('.dash-rate');
        if (rt) {
            var rtpanel = rt.closest('.dashboard-panel');
            var rtcat = CATEGORIES.find(function (c) { return 'panel-' + c.id === rtpanel.id; });
            updateRate(rtcat, rt.dataset.rate);
            return;
        }
        // Detail toggle (total series, or split into its components). NOTE: named dtl,
        // not dt -- the technical-details branch below already uses `dt` in this same
        // function scope, and .dash-detail must not be confused with .dash-detail-toggle.
        var dtl = e.target.closest('.dash-detail');
        if (dtl) {
            var dtlpanel = dtl.closest('.dashboard-panel');
            var dtlcat = CATEGORIES.find(function (c) { return 'panel-' + c.id === dtlpanel.id; });
            updateDetail(dtlcat, dtl.dataset.detail);
            return;
        }
        // Anchor-year toggle (base year for the composition-constant counterfactual)
        var an = e.target.closest('.dash-anchor');
        if (an) {
            var anpanel = an.closest('.dashboard-panel');
            var ancat = CATEGORIES.find(function (c) { return 'panel-' + c.id === anpanel.id; });
            updateAnchor(ancat, parseInt(an.dataset.anchor, 10));
            return;
        }
        var ct = e.target.closest('.dash-toggle[data-country]');
        if (ct) {
            var panel = ct.closest('.dashboard-panel');
            var cat = CATEGORIES.find(function (c) { return 'panel-' + c.id === panel.id; });
            updateCountry(cat, ct.dataset.country);
            return;
        }
        // Smoothing toggle (Monthly / N-mo moving average)
        var sm = e.target.closest('.dash-smooth');
        if (sm) {
            var spanel = sm.closest('.dashboard-panel');
            var scat = CATEGORIES.find(function (c) { return 'panel-' + c.id === spanel.id; });
            updateSmoothing(scat, parseInt(sm.dataset.window, 10));
            return;
        }
        // Endpoint-drift overlay toggle (Full-sample / + 36-month)
        var df = e.target.closest('.dash-drift');
        if (df) {
            var dpanel = df.closest('.dashboard-panel');
            var dcat = CATEGORIES.find(function (c) { return 'panel-' + c.id === dpanel.id; });
            updateDrift(dcat, df.dataset.drift);
            return;
        }
        // Projection show/hide toggle
        var pj = e.target.closest('.dash-proj');
        if (pj) {
            var pjpanel = pj.closest('.dashboard-panel');
            var pjcat = CATEGORIES.find(function (c) { return 'panel-' + c.id === pjpanel.id; });
            updateProjection(pjcat, pj.dataset.proj === 'true');
            return;
        }
        // Range presets that filter the data (1Y / 2Y / 3Y / All)
        var rp = e.target.closest('.dash-range-preset');
        if (rp) {
            var rpanel = rp.closest('.dashboard-panel');
            var rcat = CATEGORIES.find(function (c) { return 'panel-' + c.id === rpanel.id; });
            var rcard = rp.closest('.dashboard-chart-card');
            var rcs = rcat.charts.find(function (c) { return c.id === rcard.dataset.chart; });
            // data-years is a token: 'null', a trailing-year number, or 'since:YYYY'.
            if (rcs) updateRange(rcat, rcs, parseRangeToken(rp.dataset.years));
            return;
        }
        var dt = e.target.closest('.dash-detail-toggle');
        if (dt) {
            var box = document.getElementById(dt.dataset.target);
            var open = box.hidden;
            box.hidden = !open;
            dt.classList.toggle('active', open);
            dt.setAttribute('aria-expanded', open ? 'true' : 'false');
            if (open) ga('view_technical_detail', { detail_title: dt.textContent, page: 'data' });
            return;
        }
        // "Chart options" advanced-controls disclosure (collapsed by default)
        var ac = e.target.closest('.dash-advanced-toggle');
        if (ac) {
            var acbox = document.getElementById(ac.dataset.target);
            var acopen = acbox.hidden;
            acbox.hidden = !acopen;
            ac.classList.toggle('active', acopen);
            ac.setAttribute('aria-expanded', acopen ? 'true' : 'false');
            // caret rotation is handled in CSS via [aria-expanded]
            return;
        }
        // "About this measure" show/hide (open by default)
        var at = e.target.closest('.dashboard-about-toggle');
        if (at) {
            var abox = document.getElementById(at.dataset.target);
            var hide = !abox.hidden;
            abox.hidden = hide;
            at.setAttribute('aria-expanded', hide ? 'false' : 'true');
            at.textContent = hide ? 'Show' : 'Hide';
            return;
        }
        // Chart-view switch (multi-chart categories): show one chart, resize it
        var cv = e.target.closest('.dash-chart-view');
        if (cv) {
            var panel2 = cv.closest('.dashboard-panel');
            var cat2 = CATEGORIES.find(function (c) { return 'panel-' + c.id === panel2.id; });
            switchChartView(cat2, cv.dataset.chartView);
            ga('select_chart_view', { category: cat2.id, chart: cv.dataset.chartView, page: 'data' });
            return;
        }
        // "Copy link to this view" — deep link that restores country + range + view
        var cl = e.target.closest('.dash-share-link');
        if (cl) {
            copyShareLink(cl);
            return;
        }
        // "Download PNG" — export the chart image on a white background
        var pn = e.target.closest('.dash-share-png');
        if (pn) {
            downloadChartPng(pn.dataset.cat, pn.dataset.chart);
            ga('download_chart_png', { category: pn.dataset.cat, chart: pn.dataset.chart, page: 'data' });
            return;
        }
        // CSV download tracking
        var a = e.target.closest('.dashboard-download a');
        if (a) ga('file_download', { file_name: a.getAttribute('href').split('/').pop(), file_type: 'csv', page: 'data' });
    });
}

/* ---------- Sticky offset: pin tabs right under the sticky header ------ */
function positionTabs() {
    var header = document.querySelector('header');
    var tabs = document.getElementById('dashboardTabs');
    if (header && tabs) tabs.style.top = header.offsetHeight + 'px';
}

/* ---------- Boot ------------------------------------------------------- */
function init() {
    // init per-category state
    CATEGORIES.forEach(function (c) { state[c.id] = { country: 'US', charts: {}, smoothing: (c.id === 'breakeven-payrolls' ? 12 : 0), drift: 'full', showProj: true, rangeYears: {}, anchor: (c.anchorDefault || null), breakdown: (c.breakdownDefault || null), framing: (c.framingDefault || null), rate: (c.rateDefault || null), detail: (c.detailDefault || null) }; });
    // Seed each chart's default range window from its spec's defaultYears (if any),
    // so the initial active preset + filtered view match (e.g. breakeven -> 5Y).
    CATEGORIES.forEach(function (c) {
        c.charts.forEach(function (cs) {
            if (cs.defaultYears) state[c.id].rangeYears[cs.id] = cs.defaultYears;
        });
    });

    document.getElementById('dashboardPanels').innerHTML =
        CATEGORIES.map(panelHtml).join('');
    initTabs();
    initDelegates();
    positionTabs();
    window.addEventListener('resize', positionTabs);

    // deep-link: #category-id  or  #category-id?c=US&v=lfpr&r=25-100
    document.getElementById('dashboardScripts').remove();
    document.getElementById('dashboardLoading').hidden = true;
    function showRequestedView(event) {
        var parsed = parseHash(location.hash);
        var category = CATEGORIES.find(function (c) { return c.id === parsed.id; });
        var previous = activeId;
        document.getElementById('dataHero').hidden = !!category;
        document.getElementById('dataCatalog').hidden = !!category;
        document.getElementById('dashboardTabs').hidden = !category;
        document.getElementById('dataDetail').hidden = !category;
        if (!category) {
            activeId = null;
            if (previous) document.querySelector('#dataCatalog a[href="#' + previous + '"]').focus();
            return;
        }
        activate(category.id, true);
        if (Object.keys(parsed.params).length && built[category.id]) applyViewState(category, parsed.params);
        if (event || document.activeElement.closest('#dataCatalog')) {
            var tab = document.getElementById('tab-' + category.id);
            (tab.offsetWidth ? tab : document.getElementById('topicTrigger')).focus({ preventScroll: true });
        }
    }
    window.addEventListener('hashchange', showRequestedView);
    showRequestedView();

    window.addEventListener('resize', function () {
        if (!activeId || !built[activeId]) return;
        var cat = CATEGORIES.find(function (c) { return c.id === activeId; });
        cat.charts.forEach(function (cs) {
            var pe = state[activeId].charts[cs.id];
            if (pe && pe.plotly) { clearTimeout(pe.resizeTimer); pe.resizeTimer = setTimeout(function () { maybeRelayoutPlotly(cat, cs, pe); }, 150); return; }
            // entryCharts() returns every Chart for the entry — the single canvas
            // or both panels of a two-panel view (which has no e.chart).
            entryCharts(state[activeId].charts[cs.id]).forEach(function (ch) { ch.resize(); });
        });
    });


}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();

})();

// Draws the README's hero (a desktop and a phone size, light and dark) from the day's GitHub numbers:
// its static text comes outlined from live.json (written by build.ts), and its graph and stats are
// composed here from live.json's glyph table. .github/workflows/activity.yml runs it daily onto the
// orphan `output` branch, so `main` gets no daily commits.
//
//   GH_TOKEN=<token> bun --bun assets/live.mjs <out-dir>
//
// Plain ESM importing only node:fs and node:path, so the workflow runs it with nothing installed.
// The token reads every owned repo it can see. The workflow's token reaches public repos only (owner,
// 2026-11-30: GitHub would not save "All repositories" on it), so TheAtlas and the private week stay
// off the live hero. Given Contents: read and Metadata: read on all repositories, the same code counts
// them (contributionsCollection hides private repos behind one number, even from the owner's token).

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const r = n => Math.round(n * 100) / 100;
export const svg = (w, h, label, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${label}"><title>${label}</title>${body}</svg>\n`;

// ---------- the numbers ----------
const PROFILE = "atlasatakahraman", MAINTAINED = 30; // days since the last push
async function gql(token, query, variables = {}) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${token}`, "User-Agent": "profile-activity" },
    body: JSON.stringify({ query, variables }),
  });
  const j = await res.json();
  if (!res.ok || j.errors) throw new Error(`GraphQL: ${res.status} ${JSON.stringify(j.errors ?? j)}`);
  return j.data;
}
// Every owned repo that is neither a fork nor archived: its default branch's commits by the owner,
// all-time and in the last 7 days, with its stars and last push; and this year's contribution calendar.
export async function numbers(token, now = new Date()) {
  const { viewer } = await gql(token, "{ viewer { id } }");
  const since = new Date(now - 7 * 864e5).toISOString(), from = `${now.getUTCFullYear()}-01-01T00:00:00Z`;
  // `to` is required in practice: with `from` alone the calendar runs a year forward, ends on a future
  // day with nothing, and the streak reads 0.
  const d = await gql(token, `query($id: ID!, $since: GitTimestamp!, $from: DateTime!, $to: DateTime!) { viewer {
    repositories(first: 100, ownerAffiliations: OWNER, isFork: false) { nodes { name isPrivate isArchived stargazerCount pushedAt
      defaultBranchRef { target { ... on Commit { all: history(author: {id: $id}) { totalCount } week: history(author: {id: $id}, since: $since) { totalCount } } } } } }
    contributionsCollection(from: $from, to: $to) { contributionCalendar { totalContributions weeks { contributionDays { date contributionCount } } } } } }`,
    { id: viewer.id, since, from, to: now.toISOString() });
  const repos = d.viewer.repositories.nodes.filter(n => !n.isArchived && n.defaultBranchRef).map(n => ({
    name: n.name, priv: n.isPrivate, stars: n.stargazerCount, pushed: n.pushedAt,
    all: n.defaultBranchRef.target.all.totalCount, week: n.defaultBranchRef.target.week.totalCount,
  }));
  const cal = d.viewer.contributionsCollection.contributionCalendar;
  const days = cal.weeks.flatMap(w => w.contributionDays).map(x => x.contributionCount);
  // The streak counts back from today, or from yesterday while today has nothing yet.
  let i = days.length - 1, streak = 0;
  if (!days[i]) i--;
  while (i >= 0 && days[i]) { streak++; i--; }
  // Every star on every owned repo, the owner's own and archived repos' included (owner's pick, 2026-11-30).
  const stars = d.viewer.repositories.nodes.reduce((s, n) => s + n.stargazerCount, 0);
  return { repos, year: cal.totalContributions, streak, stars, now };
}
// Four repos get a name: the maintained ones (pushed in the last 30 days) with the most stars, then
// the most all-time commits. Private repos stay unnamed; TheAtlas carries their week with its own,
// and the alt text says so ("TheAtlas + private" fits no side of the field's right-edge node).
export function named({ repos, now }) {
  const privWeek = repos.filter(x => x.priv).reduce((s, x) => s + x.week, 0);
  return repos.filter(x => (!x.priv || x.name === "TheAtlas") && x.name !== PROFILE && (now - Date.parse(x.pushed)) / 864e5 <= MAINTAINED)
    .sort((a, b) => b.stars - a.stars || b.all - a.all).slice(0, 4)
    .map(x => ({ ...x, label: x.name === "TheAtlas" ? "TheAtlas" : x.name.replace(/^(TheAtlas|AtlasAta)-/, ""), cnt: x.name === "TheAtlas" ? privWeek : x.week }))
    // ...ordered by this week's commits, so the route runs from the busiest to the quietest.
    .sort((a, b) => b.cnt - a.cnt || b.stars - a.stars || b.all - a.all);
}

// ---------- text from the glyph table: faces at size 100, scaled ----------
// Each face holds its advances, nonzero kerning pairs and outlines for printable ASCII; a repo name
// can hold nothing else. Ligatures are not applied: no name today has one.
const width = (f, s, size) => { let w = 0, p = null; for (const c of s) { w += (p ? f.kern[p + c] ?? 0 : 0) + f.adv[c]; p = c; } return (w * size) / 100; };
function ink(defs, key, f, s, size, x, base) {
  let out = "", cx = x, p = null;
  for (const c of s) {
    if (!(c in f.adv)) throw new Error(`live.json has no ${key} glyph for ${JSON.stringify(c)} in ${JSON.stringify(s)}`);
    if (p) cx += ((f.kern[p + c] ?? 0) * size) / 100;
    if (f.glyph[c]) {
      const id = `${key}${c.charCodeAt(0)}`;
      defs.set(id, `<path id="${id}" d="${f.glyph[c]}"/>`);
      out += `<use href="#${id}" transform="translate(${r(cx)} ${r(base)}) scale(${size / 100})"/>`;
    }
    cx += (f.adv[c] * size) / 100; p = c;
  }
  return out;
}

// ---------- the graph: knowledge's banner field, mapped into a 450 x 280 box ----------
const FIELD = [[760, 70], [840, 150], [800, 240], [910, 90], [960, 200], [1040, 60], [1060, 150], [1010, 260], [1140, 100], [1150, 220], [1220, 160], [880, 280]]
  .map(([x, y]) => ({ x: Math.round(40 + (x - 760) * 0.74), y: Math.round(34 + (y - 60) * 0.92) }));
const LINKS = [[0, 1], [1, 2], [1, 3], [3, 5], [3, 6], [4, 7], [6, 9], [8, 10], [9, 10], [2, 11], [11, 7], [5, 8], [1, 4], [4, 6], [6, 8]];
// The lit route, along existing links; the four names sit at its stops, busiest first.
const ROUTE = [10, 8, 6, 4, 1, 2], STOPS = [10, 8, 1, 2];
// Motion: the field grows outward from the busiest repo at GROW units per second, each square fading
// in by colour as its first line touches it; then the route lights stop by stop at LIGHT.
const GROW = 240, LIGHT = 300, H = 11, BW = 450, BH = 280;
const inside = (p, b, pad) => p.x > b.x - pad && p.x < b.x + b.w + pad && p.y > b.y - pad && p.y < b.y + b.h + pad;
const overlap = (a, b, pad) => a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;
const DIRS = ["e", "w", "s", "n", "se", "sw", "ne", "nw"];

function label(T, x, y, d, nm, ct) {
  const ns = 12.5, cs = 11.5, nw = width(T.faces.hk500, nm, ns), cw = width(T.faces.jb500, ct, cs);
  let ax, a, ny;
  if (d === "e" || d === "w") { a = d === "e" ? 0 : 1; ax = d === "e" ? x + H + 9 : x - H - 9; ny = y - 2; }
  else { ny = d[0] === "n" ? y - H - 22 : y + H + 17; a = d.length === 1 ? 0.5 : d[1] === "e" ? 0 : 1; ax = d.length === 1 ? x : d[1] === "e" ? x - H : x + H; }
  const nx = ax - a * nw, cx = ax - a * cw, cy = ny + 14;
  const top = ny - T.faces.hk500.asc * ns, bot = cy + T.faces.jb500.desc * cs;
  return { nx, cx, ny, cy, ns, cs, box: { x: Math.min(nx, cx), y: top, w: Math.max(nx + nw, cx + cw) - Math.min(nx, cx), h: bot - top } };
}
// names: the four labelled beside their squares, or none on the phone, whose legend carries them.
// `lit` is when the route reaches each stop, busiest first, so the legend can fade in with it.
export function graph(T, tok, names, defs) {
  const F = FIELD, len = (a, b) => Math.hypot(F[a].x - F[b].x, F[a].y - F[b].y);
  // Points every 2 units along each link, for the label check.
  const PTS = LINKS.flatMap(([a, b]) => { const n = Math.ceil(len(a, b) / 2); return Array.from({ length: n + 1 }, (_, i) => ({ x: F[a].x + ((F[b].x - F[a].x) * i) / n, y: F[a].y + ((F[b].y - F[a].y) * i) / n })); });
  const D = { [ROUTE[0]]: 0 }, todo = [ROUTE[0]];
  while (todo.length) {
    todo.sort((a, b) => D[a] - D[b]); const u = todo.shift();
    for (const [a, b] of LINKS) { const v = a === u ? b : b === u ? a : -1; if (v < 0) continue; const d = D[u] + len(u, v); if (!(v in D) || d < D[v]) { if (!(v in D)) todo.push(v); D[v] = d; } }
  }
  const grown = Math.max(...LINKS.map(([a, b]) => Math.min(D[a], D[b]) + len(a, b))) / GROW;
  const at = {}; let t = grown + 0.2;
  ROUTE.forEach((p, i) => { at[p] = t; if (i < ROUTE.length - 1) t += len(p, ROUTE[i + 1]) / LIGHT; });
  const seg = (u, v, d, s, cls) => `<path class="${cls}" style="--len:${r(len(u, v))};--d:${d.toFixed(2)}s;--t:${s.toFixed(2)}s" d="M${F[u].x} ${F[u].y}L${F[v].x} ${F[v].y}"/>`;
  let body = LINKS.map(([a, b]) => { const [u, v] = D[a] <= D[b] ? [a, b] : [b, a]; return seg(u, v, D[u] / GROW, len(u, v) / GROW, "e"); }).join("") +
    ROUTE.slice(1).map((v, i) => seg(ROUTE[i], v, at[ROUTE[i]], len(ROUTE[i], v) / LIGHT, "el")).join("");
  // Labels go on the first side that touches no line, square, other label or edge of the box; the
  // fewest hits otherwise, reported.
  const squares = F.map(p => ({ x: p.x - H, y: p.y - H, w: 2 * H, h: 2 * H })), done = [], issues = [];
  const hits = b => PTS.filter(p => inside(p, b, 3)).length + squares.filter(q => overlap(q, b, 3)).length + done.filter(o => overlap(o, b, 4)).length +
    (b.x < 0 || b.y < 0 || b.x + b.w > BW || b.y + b.h > BH ? 99 : 0);
  const labs = {};
  STOPS.forEach((i, rank) => {
    const n = names[rank]; if (!n) return;
    let best = null;
    for (const d of DIRS) { const L = label(T, F[i].x, F[i].y, d, n.label, String(n.cnt)), h = hits(L.box); if (!best || h < best.h) best = { d, h, L }; if (!h) break; }
    done.push(best.L.box); labs[i] = best;
    if (best.h) issues.push(`${n.label}: ${best.h} hits at best (${best.d})`);
  });
  body += F.map((p, i) => {
    const lit = i in at, L = labs[i]?.L, n = names[STOPS.indexOf(i)];
    const lab = L ? `<g class="lab"><g class="nm">${ink(defs, "n", T.faces.hk500, n.label, L.ns, L.nx, L.ny)}</g><g class="ct">${ink(defs, "c", T.faces.jb500, String(n.cnt), L.cs, L.cx, L.cy)}</g></g>` : "";
    return `<g class="n${lit ? " lit" : ""}" style="--e:${(Math.max(0, D[i] - H) / GROW).toFixed(2)}s;--l:${(at[i] ?? 0).toFixed(2)}s"><rect x="${p.x - H}" y="${p.y - H}" width="22" height="22" rx="5"/>${lab}</g>`;
  }).join("");
  // A square fades in by colour, from the card's own, never by opacity, so the line's end never shows
  // through it; a lit square then turns pink as the route reaches its centre. `lit` needs its explicit
  // `from`: an implied one takes appear's held colours, and the square would never turn pink.
  const css = `.e{stroke:${tok.border};stroke-width:2;fill:none}.el{stroke:${tok.accent};stroke-width:3;fill:none}` +
    `.n rect{fill:${tok.chrome};stroke:${tok.border};stroke-width:2}.n.lit rect{fill:${tok.soft};stroke:${tok.accent}}` +
    `.nm{fill:${tok.text}}.ct{fill:${tok.dim}}.lit .ct{fill:${tok.accentText}}` +
    `.e,.el{stroke-dasharray:var(--len);stroke-dashoffset:var(--len);animation:draw var(--t) linear var(--d) forwards}` +
    `.lab{opacity:0;animation:fade .34s linear var(--e) forwards}.n rect{animation:appear .34s linear var(--e) both}` +
    `.lg{opacity:0;animation:fade .4s ease-out var(--l) forwards}` +
    `.n.lit rect{animation:appear .34s linear var(--e) both,lit .4s ease-out var(--l) forwards}` +
    `@keyframes appear{from{fill:${tok.card};stroke:${tok.card}}to{fill:${tok.chrome};stroke:${tok.border}}}` +
    `@keyframes draw{to{stroke-dashoffset:0}}@keyframes fade{to{opacity:1}}` +
    `@keyframes lit{from{fill:${tok.chrome};stroke:${tok.border}}to{fill:${tok.soft};stroke:${tok.accent}}}` +
    `@media (prefers-reduced-motion:reduce){*{animation:none!important;stroke-dashoffset:0!important;opacity:1!important}}`;
  return { css, body, issues, lit: STOPS.map(i => at[i]) };
}

// The phone's graph column is 276px: 12px labels beside the squares hit a line in every box, margin
// and quarter turn tried (2026-11-26). There the names sit under the graph instead, busiest first, at
// 12.5 and 12px, centred and wrapped in the column, each pair joined to the next by a 10px accent rule
// like the route that links their squares; each fades in as the route lights its square.
const LG = { top: 8, lh: 18, gap: 6, rule: 10, ns: 12.5, cs: 12 };
function legend(T, tok, names, lit, defs, x0, w0, y0) {
  const nf = T.faces.hk500, cf = T.faces.jb500, sp = width(nf, " ", LG.ns), sep = 2 * LG.gap + LG.rule;
  const its = names.map((n, i) => ({ n, i, nw: width(nf, n.label, LG.ns), w: width(nf, n.label, LG.ns) + sp + width(cf, String(n.cnt), LG.cs) }));
  // Wrapped greedily for the row count, then evened out (2 + 2, not 3 + 1) when the even split fits.
  const fill = per => { const rows = [[]]; for (const it of its) { const row = rows.at(-1), w = row.reduce((s, x) => s + x.w + sep, 0) + it.w; if (row.length && (w > w0 || row.length === per)) rows.push([it]); else row.push(it); } return rows; };
  const greedy = fill(Infinity), even = fill(Math.ceil(its.length / greedy.length));
  const rows = even.length === greedy.length ? even : greedy;
  let out = "";
  rows.forEach((row, ri) => {
    let x = x0 + (w0 - (row.reduce((s, x) => s + x.w, 0) + sep * (row.length - 1))) / 2;
    const base = y0 + LG.top + ri * LG.lh + (LG.lh - (nf.asc + nf.desc) * LG.ns) / 2 + nf.asc * LG.ns;
    row.forEach((it, j) => {
      const st = `style="--l:${lit[it.i].toFixed(2)}s"`;
      if (j) out += `<path class="lg" ${st} d="M${r(x - LG.gap - LG.rule)} ${r(base - LG.ns * 0.3)}h${LG.rule}" stroke="${tok.accent}" stroke-width="2"/>`;
      out += `<g class="lg" ${st}><g fill="${tok.text}">${ink(defs, "n", nf, it.n.label, LG.ns, x, base)}</g>` +
        `<g fill="${tok.accentText}">${ink(defs, "c", cf, String(it.n.cnt), LG.cs, x + it.nw + sp, base)}</g></g>`;
      x += it.w + sep;
    });
  });
  return { svg: out, h: names.length ? LG.top + rows.length * LG.lh : 0 };
}

// ---------- the hero: the static card from live.json, the graph and the stats composed here ----------
const fmt = n => n.toLocaleString("en-US");
export function hero(T, size, theme, data) {
  const t = T.hero[size][theme], tok = T.tokens[theme], defs = new Map();
  const names = named(data), week = data.repos.reduce((s, x) => s + x.week, 0), active = data.repos.filter(x => x.week).length;
  // The card grows by the phone legend's height; everything under the graph moves down with it.
  const phone = size === "phone", g = graph(T, tok, phone ? [] : names, defs);
  const lg = phone ? legend(T, tok, names, g.lit, defs, t.graph.x, t.graph.w, t.graph.y + t.graph.h) : { svg: "", h: 0 }, dy = lg.h;
  // The stats: flex, wrapped and centred, 18 between items and 6 between rows, as page.html lays it out,
  // but wrapped to the graph's width and centred under it (owner, 2026-11-30); on a phone the two
  // columns are the same box.
  const S = t.stats, G = t.graph, num = T.faces.jb500, word = T.faces.hk400, fs = 13;
  const items = [[fmt(week), " commits this week"], [fmt(data.stars), " total stars"], [fmt(data.streak), "-day streak"], [fmt(data.year), " this year"]]
    .map(([a, b]) => ({ a, b, w: width(num, a, fs) + width(word, b, fs) }));
  const span = row => row.reduce((s, x) => s + x.w, 0) + 18 * (row.length - 1);
  let rows = [[]];
  for (const it of items) { const row = rows.at(-1); if (row.length && span([...row, it]) > G.w) rows.push([it]); else row.push(it); }
  // Greedy wrapping strands one stat on the last row (3 + 1); the same number of rows, filled evenly
  // (2 + 2), reads as a block under the graph. Kept only when every even row still fits.
  const per = Math.ceil(items.length / rows.length), even = rows.map((_, i) => items.slice(i * per, (i + 1) * per)).filter(r => r.length);
  if (even.length === rows.length && even.every(r => span(r) <= G.w)) rows = even;
  let stats = "";
  rows.forEach((row, ri) => {
    let x = G.x + (G.w - span(row)) / 2;
    const base = S.base + dy + ri * (S.h + 6);
    for (const it of row) {
      stats += `<g fill="${tok.text}">${ink(defs, "s", num, it.a, fs, x, base)}</g><g fill="${tok.dim}">${ink(defs, "w", word, it.b, fs, x + width(num, it.a, fs), base)}</g>`;
      x += it.w + 18;
    }
  });
  const h = Math.round(t.h + dy + (rows.length - 1) * (S.h + 6));
  const alt = `Atlas Ata Kahraman, solo indie dev: I build my own tools, end to end. This week ${fmt(week)} commits in ${active} repos, ` +
    `busiest first: ${names.map(n => `${n.label} ${n.cnt}`).join(", ")}${names.some(n => n.name === "TheAtlas") ? "; TheAtlas's count includes the private repos" : ""}. ` +
    `${fmt(data.stars)} total stars across my repos.`;
  const body = `<style>${g.css}</style><defs>${[...defs.values()].join("")}</defs>${t.defs}` +
    `<rect width="${t.w}" height="${h}" rx="${t.r}" fill="${t.border}"/><rect x="1" y="1" width="${t.w - 2}" height="${h - 2}" rx="${t.r - 1}" fill="${t.fill}"/>` +
    t.body + `<svg x="${r(t.graph.x)}" y="${r(t.graph.y)}" width="${r(t.graph.w)}" height="${r(t.graph.h)}" viewBox="0 0 ${BW} ${BH}">${g.body}</svg>` + lg.svg + stats;
  return { svg: svg(t.w, h, alt, body), issues: g.issues };
}

if (import.meta.main) {
  const outDir = process.argv[2], token = process.env.GH_TOKEN;
  if (!outDir || !token) throw new Error("usage: GH_TOKEN=<token> bun --bun assets/live.mjs <out-dir>");
  const T = JSON.parse(readFileSync(join(import.meta.dir, "live.json"), "utf8"));
  const data = await numbers(token);
  mkdirSync(outDir, { recursive: true });
  for (const size of ["desktop", "phone"]) for (const theme of ["light", "dark"]) {
    const h = hero(T, size, theme, data);
    for (const i of h.issues) console.warn(`hero ${size} ${theme}: label ${i}`);    writeFileSync(join(outDir, `hero${size === "phone" ? "-phone" : ""}-${theme}.svg`), h.svg);
  }
  console.log(named(data).map(n => `${n.label} ${n.cnt}`).join(" · "));
}

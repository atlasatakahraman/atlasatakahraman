// Draws the profile README's images with their text outlined, so they render the same with no fonts
// installed: every card and pill in light and dark, at two widths, plus live.json, from which the
// activity workflow's live.mjs draws the hero each day. The widths are the profile page's own
// (measured on github.com, 2026-11-26): its README is 846 wide at 1440, 831 at 1280, 383 to 563
// between 768 and 1012 (the sidebar), and 318 on a 400px phone. So the desktop images are 830, and
// two linked cards still sit side by side at 1280; below 1280 the README takes the phone images,
// 318 wide, where nothing is under 12px.
//
//   bun install --cwd assets       (once: opentype.js, from assets/package.json)
//   bun --bun assets/build.ts <fonts-dir>
//
// Layout is not re-implemented here: page.html is the layout. This serves it with the fonts, lets
// headless Edge lay it out at each width and theme, reads back every box, border, icon and word
// (page.html's measure pass), and draws each word's glyphs with opentype.js at Edge's own position.
// EDGE names another Chromium binary (on Arch, `EDGE=chromium`).
//
// <fonts-dir> holds the variable fonts page.html loads (Google Fonts, OFL 1.1) and the static
// instances opentype.js draws from: it reads variable outlines but not their kerning, so each face
// and size the page uses is cut first. A missing instance stops the build and names its command.
// Newsreader's optical size follows the type size, as `font-optical-sizing: auto` does.

import opentype from "opentype.js";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { r, svg } from "./live.mjs";

const fontsDir = process.argv[2];
if (!fontsDir) throw new Error("usage: bun --bun assets/build.ts <fonts-dir>");
const EDGE = process.env.EDGE ?? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const here = import.meta.dir, IMG = join(here, "img");
mkdirSync(IMG, { recursive: true });

// ---------- the layout, from Edge ----------
type Font = { fam: string; wght: number; size: number; ls: number };
type Item =
  | { k: "rect"; x: number; y: number; w: number; h: number; r: number; fill: string | null }
  | { k: "clip"; x: number; y: number; w: number; h: number; r: number }
  | { k: "end" }
  | { k: "icon" | "lock"; x: number; y: number; w: number; h: number; color: string; inner: string }
  | { k: "text"; x: number; base: number; t: string; font: Font; color: string }
  | { k: "slot"; name: string; x: number; y: number; w: number; h: number; base?: number };
type Img = { name: string; phone: boolean; x: number; y: number; w: number; h: number; items: Item[] };
type Layout = { width: number; tokens: Record<string, string>; images: Img[] };

const server = Bun.serve({
  hostname: "127.0.0.1", port: 0,
  fetch(req) {
    const p = decodeURIComponent(new URL(req.url).pathname);
    const f = p === "/page.html" ? join(here, "page.html") : p.startsWith("/fonts/") && !p.includes("..") ? join(fontsDir, p.slice(7)) : null;
    return f && existsSync(f) ? new Response(Bun.file(f)) : new Response("", { status: 404 });
  },
});
async function layout(width: number, theme: string): Promise<Layout> {
  const profile = mkdtempSync(join(tmpdir(), "profile-edge-"));
  // page.html takes its width from ?w=; the window only picks the side of its 760px breakpoint.
  const p = Bun.spawn([EDGE, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", `--user-data-dir=${profile}`,
    `--window-size=${width > 760 ? 1200 : 500},2400`, "--virtual-time-budget=15000", "--dump-dom",
    `http://127.0.0.1:${server.port}/page.html?measure&w=${width}&theme=${theme}`], { stdout: "pipe", stderr: "ignore" });
  const timer = setTimeout(() => p.kill(), 60_000);
  const html = await new Response(p.stdout).text();
  await p.exited; clearTimeout(timer);
  rmSync(profile, { recursive: true, force: true });
  const m = html.match(/data-layout="([^"]+)"/);
  if (!m) throw new Error(`Edge returned no layout for ${width} ${theme} (is ${EDGE} there?)`);
  const L: Layout = JSON.parse(decodeURIComponent(m[1]));
  if (L.width !== width) throw new Error(`page.html laid out at ${L.width}, not ${width}`);
  return L;
}
const SIZES = [["desktop", 830], ["phone", 318]] as const, THEMES = ["light", "dark"] as const;
const layouts = new Map<string, Layout>();
for (const [size, w] of SIZES) for (const th of THEMES) layouts.set(`${size}-${th}`, await layout(w, th));
server.stop(true);

// ---------- fonts: one static instance per face and size ----------
const fileOf = (f: Font) =>
  f.fam === "Newsreader" ? `Newsreader-${Math.min(72, Math.max(6, f.size))}.ttf`
  : f.fam === "Hanken Grotesk" ? `HankenGrotesk-${f.wght}.ttf`
  : f.fam === "JetBrains Mono" ? `JetBrainsMono-${f.wght}.ttf`
  : (() => { throw new Error(`page.html uses ${f.fam}, which has no instance rule`); })();
const cut = (file: string) => {
  const [, fam, v] = file.match(/^(\w+)-([\d.]+)\.ttf$/)!;
  return `fonttools varLib.instancer ${fam}-Variable.ttf ${fam === "Newsreader" ? "opsz" : "wght"}=${v} -o ${file}`;
};
const LIVE_FACES = { hk500: "HankenGrotesk-500.ttf", hk400: "HankenGrotesk-400.ttf", jb500: "JetBrainsMono-500.ttf" };
const needed = new Set<string>(Object.values(LIVE_FACES));
for (const L of layouts.values()) for (const img of L.images) for (const it of img.items) if (it.k === "text") needed.add(fileOf(it.font));
const missing = [...needed].filter(f => !existsSync(join(fontsDir, f)));
if (missing.length) throw new Error(`cut these instances into ${fontsDir} first:\n${missing.map(cut).join("\n")}`);
const fonts = new Map([...needed].map(f => {
  const b = readFileSync(join(fontsDir, f));
  return [f, opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))];
}));
const fontIds = new Map([...needed].sort().map((f, i) => [f, `g${i}`]));

// features is spelled out: opentype.js 2.0.0 drops its default liga when any options are passed
// (updateFeatures filters the default array by itself), and Chrome sets "fi" as one glyph.
const opts = (f: Font) => ({ letterSpacing: f.ls / f.size, features: { liga: true, rlig: true } });
// Path data written here, not by toPathData: in opentype.js 2.0.0 its object form flips every path
// about its own bounding box (flipY defaults to true), and its rounding writes NaN when a fraction
// prints in exponent form ("1e-7" + "e+2").
const num = (v: number) => String(Math.round(v * 100) / 100);
const d = (p: opentype.Path) =>
  p.commands.map(c =>
    c.type === "Z" ? "Z"
    : c.type + (c.type === "C" ? [c.x1, c.y1, c.x2, c.y2, c.x, c.y] : c.type === "Q" ? [c.x1, c.y1, c.x, c.y] : [c.x, c.y]).map(num).join(" "),
  ).join("");
// Each glyph is defined once per file and placed with <use>.
class Glyphs {
  defs = new Map<string, string>();
  ink(f: Font, s: string, x: number, y: number) {
    const file = fileOf(f), font = fonts.get(file)!;
    // A character the font lacks would be drawn as its .notdef box: stop the build instead.
    for (const c of s) if (font.charToGlyph(c).index === 0) throw new Error(`${file} has no glyph for ${JSON.stringify(c)} in ${JSON.stringify(s)}`);
    let uses = "";
    font.forEachGlyph(s, x, y, f.size, opts(f), (g, gx, gy) => {
      if (!g.path.commands.length) return;
      const id = `${fontIds.get(file)}-${String(f.size).replace(".", "_")}-${g.index}`;
      if (!this.defs.has(id)) this.defs.set(id, `<path id="${id}" d="${d(g.getPath(0, 0, f.size))}"/>`);
      uses += `<use href="#${id}" x="${r(gx)}" y="${r(gy)}"/>`;
    });
    return uses;
  }
  toString() { return `<defs>${[...this.defs.values()].join("")}</defs>`; }
}

// ---------- drawing an image from its items ----------
const LOCK = readFileSync(join(here, "lockup.svg"), "utf8").match(/<path d="([^"]+)"/)![1];
const LOCK_VB = "215 238 2130 2074";
// Whole pixels keep a card's bottom border sharp: the box is rounded, and every box that ends at its
// bottom edge is stretched or cut by the same amount.
function draw(img: Img, gl: Glyphs, from = 0) {
  const W = Math.round(img.w), H = Math.round(img.h), dh = H - img.h, X = (v: number) => r(v - img.x), Y = (v: number) => r(v - img.y);
  let body = "", fill: string | null = null, clips = 0;
  const slots: Record<string, Item & { k: "slot" }> = {};
  const close = () => { if (fill) body += "</g>"; fill = null; };
  for (const it of img.items.slice(from)) {
    if (it.k !== "text") close();
    if (it.k === "rect") {
      if (!it.fill || it.fill === "none") continue;
      const h = Math.abs(it.y + it.h - (img.y + img.h)) < 2 ? it.h + dh : it.h;
      body += `<rect x="${X(it.x)}" y="${Y(it.y)}" width="${r(it.w)}" height="${r(h)}"${it.r ? ` rx="${r(it.r)}"` : ""} fill="${it.fill}"/>`;
    } else if (it.k === "clip") {
      const id = `${img.name}-c${clips++}`;
      body += `<clipPath id="${id}"><rect x="${X(it.x)}" y="${Y(it.y)}" width="${r(it.w)}" height="${r(it.h)}" rx="${r(it.r)}"/></clipPath><g clip-path="url(#${id})">`;
    } else if (it.k === "end") body += "</g>";
    else if (it.k === "icon")
      body += `<svg x="${X(it.x)}" y="${Y(it.y)}" width="${r(it.w)}" height="${r(it.h)}" viewBox="0 0 24 24" fill="none" stroke="${it.color}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${it.inner}</svg>`;
    else if (it.k === "lock")
      body += `<svg x="${X(it.x)}" y="${Y(it.y)}" width="${r(it.w)}" height="${r(it.h)}" viewBox="${LOCK_VB}"><path fill="${it.color}" d="${LOCK}"/></svg>`;
    else if (it.k === "text") {
      if (fill !== it.color) { close(); body += `<g fill="${it.color}">`; fill = it.color; }
      body += gl.ink(it.font, it.t, it.x - img.x, it.base - img.y);
    } else if (it.k === "slot") slots[it.name] = { ...it, x: it.x - img.x, y: it.y - img.y, base: it.base === undefined ? undefined : it.base - img.y };
  }
  close();
  // The image's own words, for its title: the README's alt text says the same.
  const alt = img.items.flatMap(it => (it.k === "text" ? [it.t] : [])).join(" ").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  return { W, H, body, slots, alt };
}

// ---------- write: the images, then live.json ----------
const hero: Record<string, Record<string, object>> = { desktop: {}, phone: {} };
let n = 0;
for (const [size] of SIZES) for (const th of THEMES) {
  const L = layouts.get(`${size}-${th}`)!;
  for (const img of L.images) {
    if (size === "phone" && !img.phone) continue;
    const gl = new Glyphs();
    if (img.name === "hero") {
      // The card's frame is the first two boxes (border, then fill): live.mjs redraws it at the height
      // the day's stats need.
      const [border, card] = img.items as (Item & { k: "rect" })[];
      const o = draw(img, gl, 2), s = o.slots.stats as Item & { k: "slot" }, g = o.slots.graph as Item & { k: "slot" };
      hero[size][th] = { w: o.W, h: o.H, r: border.r, border: border.fill, fill: card.fill, defs: `${gl}`, body: o.body,
        graph: { x: g.x, y: g.y, w: g.w, h: g.h }, stats: { x: s.x, w: s.w, h: s.h, base: s.base } };
      continue;
    }
    const o = draw(img, gl);
    await Bun.write(join(IMG, `${img.name}${size === "phone" ? "-phone" : ""}-${th}.svg`), svg(o.W, o.H, o.alt, `${gl}` + o.body));
    n++;
  }
}
// The glyph table: three faces at size 100 over printable ASCII, with advances, nonzero kerning
// pairs and outlines, so live.mjs sets any repo name and number without fonts or opentype.js.
const ASCII = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i));
const faces = Object.fromEntries(Object.entries(LIVE_FACES).map(([key, file]) => {
  const font = fonts.get(file)!, o = { features: { liga: true, rlig: true } }, a = (s: string) => font.getAdvanceWidth(s, 100, o);
  const adv: Record<string, number> = {}, glyph: Record<string, string> = {}, kern: Record<string, number> = {};
  for (const c of ASCII) {
    adv[c] = r(a(c));
    const g = font.charToGlyph(c);
    if (g.index && g.path.commands.length) glyph[c] = d(g.getPath(0, 0, 100));
  }
  for (const p of ASCII) for (const c of ASCII) { const k = r(a(p + c) - a(p) - a(c)); if (k) kern[p + c] = k; }
  const os2 = font.tables.os2;
  return [key, { asc: os2.sTypoAscender / font.unitsPerEm, desc: -os2.sTypoDescender / font.unitsPerEm, adv, kern, glyph }];
}));
const tokens = Object.fromEntries(THEMES.map(th => [th, layouts.get(`desktop-${th}`)!.tokens]));
await Bun.write(join(here, "live.json"), JSON.stringify({ tokens, faces, hero }) + "\n");
console.log(`${n} images in assets/img, and assets/live.json`);

// Daily price update for the Yim TCG pack price board.
// 1. Pulls TCGplayer market prices for sealed booster packs from TCGCSV (once a day).
// 2. Pulls your live listing prices from your Shopify store's public products.json.
// 3. Matches the two, keeps a rolling price history, and writes site/data/*.json.
//
// Run: node scripts/update.mjs          (FORCE=1 to re-pull TCGCSV even if unchanged)
// Test: FIXTURES=test/fixtures node scripts/update.mjs   (reads local JSON instead of the network)

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const DATA_DIR = path.join(ROOT, "site", "data");
const FIXTURES = process.env.FIXTURES ? path.resolve(process.env.FIXTURES) : null;
const TODAY = process.env.TODAY || new Date().toISOString().slice(0, 10);

const config = JSON.parse(await readFile(path.join(ROOT, "config.json"), "utf8"));
const mapping = JSON.parse(await readFile(path.join(ROOT, "mapping.json"), "utf8"));
delete mapping._help;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const re = (s) => new RegExp(s, "i");
const round2 = (n) => (n == null ? null : Math.round(n * 100) / 100);

// ---------- fetching ----------
function fixturePath(url) {
  const u = new URL(url);
  const key = (u.hostname + u.pathname + (u.search || "")).replace(/[^a-z0-9]+/gi, "_");
  return path.join(FIXTURES, key + (u.pathname.endsWith(".txt") ? ".txt" : ".json"));
}

async function get(url, { text = false, tries = 3 } = {}) {
  if (FIXTURES) {
    const p = fixturePath(url);
    if (!existsSync(p)) return text ? "" : null;
    const body = await readFile(p, "utf8");
    return text ? body : JSON.parse(body);
  }
  for (let i = 1; i <= tries; i++) {
    const res = await fetch(url, { headers: { "User-Agent": config.userAgent, Accept: "application/json" } });
    if (res.ok) return text ? res.text() : res.json();
    if (res.status === 404) return text ? "" : null;
    console.warn(`  ${res.status} on ${url} (try ${i}/${tries})`);
    await sleep(2000 * i);
  }
  throw new Error(`Failed: ${url}`);
}

async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(path.join(DATA_DIR, file), "utf8")); } catch { return fallback; }
}

// ---------- 1. market prices (TCGCSV) ----------
async function fetchMarket() {
  const include = re(config.packNameInclude);
  const exclude = config.packNameExclude ? re(config.packNameExclude) : null;
  const packs = [];

  for (const cat of config.tcgcsvCategories) {
    const groups = (await get(`https://tcgcsv.com/tcgplayer/${cat}/groups`))?.results ?? [];
    console.log(`Category ${cat}: ${groups.length} sets`);
    for (const g of groups) {
      const products = (await get(`https://tcgcsv.com/tcgplayer/${cat}/${g.groupId}/products`))?.results ?? [];
      await sleep(120);
      const wanted = products.filter((p) => include.test(p.name) && !(exclude && exclude.test(p.name)));
      if (!wanted.length) continue;

      const prices = (await get(`https://tcgcsv.com/tcgplayer/${cat}/${g.groupId}/prices`))?.results ?? [];
      await sleep(120);
      const byId = new Map();
      for (const row of prices) {
        // Sealed products usually have one "Normal" row; prefer it, else any row with a market price.
        const cur = byId.get(row.productId);
        if (!cur || (row.subTypeName === "Normal" && cur.subTypeName !== "Normal")) byId.set(row.productId, row);
      }

      for (const p of wanted) {
        const pr = byId.get(p.productId) || {};
        packs.push({
          id: p.productId,
          name: p.name,
          set: g.name,
          setAbbr: g.abbreviation || "",
          groupId: g.groupId,
          category: cat,
          published: (g.publishedOn || "").slice(0, 10),
          presale: !!p.presaleInfo?.isPresale,
          market: round2(pr.marketPrice),
          low: round2(pr.lowPrice),
          mid: round2(pr.midPrice),
          directLow: round2(pr.directLowPrice),
          url: p.url,
          image: p.imageUrl,
        });
      }
    }
  }
  packs.sort((a, b) => (b.published || "").localeCompare(a.published || "") || a.name.localeCompare(b.name));
  return packs;
}

// ---------- 2. your listings (Shopify public products.json) ----------
async function fetchListings() {
  const include = config.shopTitleInclude ? re(config.shopTitleInclude) : null;
  const exclude = config.shopTitleExclude ? re(config.shopTitleExclude) : null;
  const out = [];
  // Only read the store collection named in config.json (your Booster Packs page); falls back to the whole store.
  const base = config.shopCollection
    ? `https://${config.shopDomain}/collections/${config.shopCollection}/products.json`
    : `https://${config.shopDomain}/products.json`;
  for (let page = 1; page <= 40; page++) {
    const data = await get(`${base}?limit=250&page=${page}`);
    const products = data?.products ?? [];
    if (!products.length) break;
    for (const p of products) {
      const pinned = Object.prototype.hasOwnProperty.call(mapping, p.handle);
      if (pinned && mapping[p.handle] === null) continue; // explicitly ignored
      if (!pinned && include && !include.test(p.title)) continue;
      if (!pinned && exclude && exclude.test(p.title)) continue;
      const variants = p.variants ?? [];
      if (config.inStockOnly && !variants.some((x) => x.available)) continue; // skip sold-out listings
      const v = variants.find((x) => x.available) || variants[0];
      if (!v) continue;
      const qty = packCount(`${p.title} ${variants.length > 1 ? v.title : ""}`);
      const price = Number(v.price);
      out.push({
        handle: p.handle,
        title: p.title,
        url: `https://${config.shopDomain}/products/${p.handle}`,
        price: round2(price),
        packsPerListing: qty,
        pricePerPack: round2(price / qty),
        available: variants.some((x) => x.available),
        image: p.images?.[0]?.src || null,
      });
    }
    await sleep(300);
  }
  return out;
}

// "3 Pack", "3-pack", "x3", "3 packs" -> 3. A plain "Booster Pack" -> 1.
function packCount(title) {
  const m = title.match(/\b(\d{1,2})\s*[- ]?\s*(?:packs?|pk)\b/i) || title.match(/\bx\s?(\d{1,2})\b/i);
  const n = m ? Number(m[1]) : 1;
  return n >= 1 && n <= 36 ? n : 1;
}

// ---------- 3. matching ----------
const STOP = new Set(["pokemon", "tcg", "booster", "pack", "sealed", "english", "rip", "ship", "and", "the", "single",
  "x", "1", "new", "live", "stream", "pk", "box", "fresh", "sleeved"]);
// Lowercase words, minus filler words, with a trailing "s" dropped so "Evolutions" == "Evolution".
function tokens(s) {
  return new Set(
    s.toLowerCase().replace(/&/g, " and ").replace(/é/g, "e").replace(/[^a-z0-9]+/g, " ")
      .split(" ").map((t) => (t.length > 3 && t.endsWith("s") && !t.endsWith("ss") ? t.slice(0, -1) : t))
      .filter((t) => t && !STOP.has(t))
  );
}
const isSleeved = (s) => /sleeved/i.test(s);
// "SV08: Surging Sparks" -> "Surging Sparks" (drop the set code before a colon).
const setWords = (set) => set.replace(/^[A-Za-z0-9.]+:\s*/, "");
function dice(a, b) {
  if (!a.size || !b.size) return 0;
  let n = 0; for (const t of a) if (b.has(t)) n++;
  return (2 * n) / (a.size + b.size);
}

function matchListings(listings, packs) {
  const byId = new Map(packs.map((p) => [p.id, p]));
  const packTokens = packs.map((p) => ({ p, t: tokens(p.name), ts: tokens(p.name + " " + setWords(p.set)) }));
  const matched = [], unmatched = [];
  for (const l of listings) {
    if (mapping[l.handle] != null) {
      const p = byId.get(Number(mapping[l.handle]));
      if (p) { matched.push({ ...l, packId: p.id, matchType: "pinned", matchScore: 1 }); continue; }
    }
    const lt = tokens(l.title);
    const sleeved = isSleeved(l.title);
    // Score against the pack name alone and against pack name + set name; keep the better one.
    // A sleeved listing only matches a sleeved pack, and an unsleeved one only an unsleeved pack.
    const ranked = packTokens.filter(({ p }) => isSleeved(p.name) === sleeved)
      .map(({ p, t, ts }) => ({ p, s: Math.max(dice(lt, t), dice(lt, ts)) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || (b.p.market != null) - (a.p.market != null) || a.p.name.length - b.p.name.length);
    const best = ranked[0];
    if (best && best.s >= 0.6) matched.push({ ...l, packId: best.p.id, matchType: "auto", matchScore: round2(best.s) });
    else unmatched.push({ ...l, suggestions: ranked.slice(0, 3).map((x) => ({ id: x.p.id, name: x.p.name, set: x.p.set, score: round2(x.s) })) });
  }
  return { matched, unmatched };
}

// ---------- 4. history ----------
function updateHistory(history, packs) {
  const day = {};
  for (const p of packs) if (p.market != null) day[p.id] = p.market;
  history.days[TODAY] = day;
  const keep = Object.keys(history.days).sort().slice(-config.historyDays);
  history.days = Object.fromEntries(keep.map((d) => [d, history.days[d]]));
  return history;
}
function priceOnOrBefore(history, id, isoDate) {
  const dates = Object.keys(history.days).filter((d) => d <= isoDate).sort();
  for (let i = dates.length - 1; i >= 0; i--) { const v = history.days[dates[i]][id]; if (v != null) return v; }
  return null;
}
function daysAgo(n) { const d = new Date(TODAY + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); }

// ---------- main ----------
await mkdir(DATA_DIR, { recursive: true });
const prev = await readJson("latest.json", null);
let history = await readJson("history.json", { days: {} });

const sourceUpdated = (await get("https://tcgcsv.com/last-updated.txt", { text: true })).trim();
let packs;
if (!process.env.FORCE && prev && prev.sourceUpdated && prev.sourceUpdated === sourceUpdated) {
  console.log(`TCGCSV unchanged since ${sourceUpdated}; reusing yesterday's market data.`);
  packs = prev.packs.map(({ change7, change30, ...p }) => p);
} else {
  console.log(`Pulling TCGCSV (source updated ${sourceUpdated || "unknown"})...`);
  packs = await fetchMarket();
  history = updateHistory(history, packs);
}

for (const p of packs) {
  const p7 = priceOnOrBefore(history, p.id, daysAgo(7));
  const p30 = priceOnOrBefore(history, p.id, daysAgo(30));
  p.change7 = p.market != null && p7 ? round2(((p.market - p7) / p7) * 100) : null;
  p.change30 = p.market != null && p30 ? round2(((p.market - p30) / p30) * 100) : null;
}

console.log(`Pulling listings from ${config.shopDomain}...`);
const listings = await fetchListings();
const { matched, unmatched } = matchListings(listings, packs);

const latest = {
  generatedAt: new Date().toISOString(),
  date: TODAY,
  sourceUpdated,
  shopDomain: config.shopDomain,
  pricing: config.pricing,
  packs,
  listings: matched,
  unmatched,
};
await writeFile(path.join(DATA_DIR, "latest.json"), JSON.stringify(latest));
await writeFile(path.join(DATA_DIR, "history.json"), JSON.stringify(history));
console.log(`Done: ${packs.length} packs tracked, ${matched.length} listings matched, ${unmatched.length} unmatched.`);

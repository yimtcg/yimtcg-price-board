# Yim TCG – Pack Price Board

A dashboard that compares the booster pack prices on yimtcg.com with TCGplayer market prices and shows what to buy under and sell at.

- **Market data:** TCGplayer market and lowest-listing prices for every English Pokémon booster pack, from [TCGCSV](https://tcgcsv.com) (free, refreshed daily ~20:00 UTC).
- **Your prices:** read from your store's public `products.json`, so no Shopify app or API key is needed.
- **Runs itself:** a GitHub Action runs daily at 2:30 PM Arizona time. It pulls fresh prices, commits them (building up price history), and publishes the page on GitHub Pages.

## What the dashboard shows

| Tab | What's there |
|---|---|
| **My listings** | Each pack listing on your store: your price per pack, market, % above/below market, suggested sell price, buy-under price, margin per pack after Shopify fees, 30-day trend, and a status flag (▼ below market / ▲ above your range / ✓ in range). |
| **Market · all packs** | Every booster pack on TCGplayer, newest set first, with 7- and 30-day change, buy-under and sell-at prices, and your price if you list it. Use it to see what's worth buying. |
| **Unmatched** | Store listings that look like packs but couldn't be paired with a TCGplayer product, with a ready-to-paste `mapping.json` line. |

Click any row to see its price history chart. The **Buy at ≤ %**, **Sell at %** and **Flag if above market by %** boxes recalculate instantly and are remembered in your browser.

## Setup (about 10 minutes)

1. **Create the repo.** On GitHub, create a new repository (e.g. `yimtcg-price-board`) and upload everything in this folder, including the hidden `.github` folder. (If you drag and drop in the browser, the `.github` folder sometimes gets skipped. GitHub Desktop or `git push` avoids that.)
2. **Turn on Pages.** Repo → **Settings → Pages** → under *Build and deployment*, set **Source** to **GitHub Actions**.
3. **Allow the Action to save data.** Repo → **Settings → Actions → General** → *Workflow permissions* → **Read and write permissions** → Save.
4. **Run it once.** Repo → **Actions** tab → **Update pack prices** → **Run workflow**. It takes about 2 minutes. The dashboard link appears in the run summary and under Settings → Pages (e.g. `https://<your-username>.github.io/yimtcg-price-board/`).
5. **Check the Unmatched tab.** Pin anything it missed in `mapping.json` (see below) and commit the change. Committing `mapping.json` or `config.json` reruns the update automatically.

After that it updates every day. Trend columns and charts fill in as history builds. 7-day change shows up after a week, 30-day after a month.

## Tuning

**`config.json`**

| Setting | What it does |
|---|---|
| `pricing.buyRatio` / `sellRatio` | Default buy-under and sell-at multiples of market (0.75 = 75%). The boxes on the page override these per browser. |
| `pricing.overpricedPct` / `underpricedPct` | Thresholds for the ▲ / ▼ flags. Default: flag if more than 20% above market, or more than 5% below. |
| `pricing.shopifyFeePct` / `shopifyFeeFixed` | Card processing fee, used in the margin column. |
| `shopTitleInclude` / `shopTitleExclude` | Regex filters for which store products count as single packs. Repacks, RawDawg, Club RTRD, insurance, boxes, ETBs, bundles and tins are excluded. |
| `packNameExclude` | Which TCGplayer products to ignore (boxes, blisters, art bundles, cases…). |
| `tcgcsvCategories` | `[3]` is English Pokémon. Add `85` to include Japanese Pokémon. |

**`mapping.json`**: pins a store product (by its URL handle, the part after `/products/`) to a TCGplayer product ID, or ignores it:

```json
{
  "pokemon-151-booster-pack": 502000,
  "some-bundle-i-dont-want": null
}
```

TCGplayer product IDs are shown under each pack in the **Market** tab. They're also the number in the TCGplayer product URL.

Multi-pack listings ("3 Pack", "x3") are detected from the title, and the price is divided per pack.

## Things to know

- **The page is public.** GitHub Pages on a free account publishes from a public repo, so anyone with the link can see the page and your buy-under numbers. It's set to `noindex`, so search engines won't list it. Your store prices are already public. To make it private, you need GitHub Pro (private repo + Pages), or you can host the `site/` folder somewhere with a login (e.g. Cloudflare Pages + Cloudflare Access, which is free).
- **"Market" is TCGplayer's**, based on recent sales. For hyped or brand-new sets it lags. Check the **Low** column and the trend before buying big.
- If GitHub ever emails that the scheduled workflow was disabled for inactivity, re-enable it from the Actions tab.
- Run it locally: `node scripts/update.mjs` (Node 20+). `FORCE=1` re-pulls even if TCGCSV hasn't changed.

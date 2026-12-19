import { ui } from "../i18n.js";
import { esc } from "../shared/html.js";
import type { CoverTone } from "./coverCopy.js";

/**
 * The archive showcase as a wall of covers. On a wide screen one cover stands full height on the left like a poster,
 * with its digest beside it: the latest issue, or whichever cover is pointed at (or reached with the keyboard).
 * On a narrow screen it is a two-column list with the digest under each cover.
 *
 * Pure function of its input, and HTML + CSS only: the archive's CSP allows no scripts at all, and it stays that way.
 */

export interface WallIssue {
  number: number;
  weekStart: number;
  weekEnd: number;
  sent: boolean;
  digest: string | null;
  articles: number;
  social: number;
  minutes: number;
  tone: CoverTone | null;
}

const STYLE = `
  @view-transition { navigation: auto; }
  * { box-sizing: border-box; min-width: 0; margin: 0; }
  body { background: #ece3cf; color: #1a1c1a; font: 16px/1.6 "PingFang TC", "Noto Sans TC", sans-serif; }
  ol { list-style: none; padding: 0; }
  img { display: block; max-width: 100%; }
  :focus-visible { outline: 3px solid #d09a3e; outline-offset: 4px; }
  h1, .poster strong { font: italic 900 34px/1 "Noto Serif TC", "Songti TC", serif; }
  h1 { padding: 26px 16px 0; }
  .empty { padding: 22px 16px; }
  footer { padding: 0 16px 40px; font-size: 11px; letter-spacing: .2em; color: #5d4a2d; }

  .wall { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 22px 14px; padding: 22px 16px 48px; }
  .wall li { position: relative; }
  .wall a { display: block; color: inherit; text-decoration: none; }
  .thumb { display: block; }
  .thumb img { width: 100%; height: auto; aspect-ratio: 2 / 3; object-fit: cover; }
  .poster, .say { display: none; }

  .line { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; margin-top: 9px; }
  .line b { font: 900 19px/1.2 "Noto Serif TC", "Songti TC", serif; }
  .line time { font-size: 13px; color: #5d4a2d; font-variant-numeric: tabular-nums; }
  .digest { display: block; font-size: 14px; line-height: 1.5; margin: 4px 0; }
  /* The rule before the reading time hangs in the gap, so it is clipped away when the time wraps to a line of its own */
  .count { display: flex; flex-wrap: wrap; gap: 0 13px; margin-top: 3px; overflow: clip; font-size: 13px; line-height: 1.55; color: #5d4a2d; word-spacing: -1.5px; }
  .count strong { flex-basis: 100%; font-weight: 600; color: #1a1c1a; }
  .count .social { margin-left: -7px; }
  .count .time { position: relative; }
  .count .time::before { content: ""; position: absolute; left: -7px; top: .35em; bottom: .3em; width: 1px; background: #b39a6c; }

  @media (max-width: 899px) { .wall li:first-child { grid-column: 1 / -1; } }
  @media (max-width: 380px) { .wall { gap: 22px 10px; padding-inline: 12px; } .count { font-size: 12px; } }

  @media (min-width: 900px) {
    body:has(.wall) { --left: min(46vw, 66.67svh); }
    /* Both are on the poster side in large type; screen readers still get them from here */
    body:has(.wall) h1, .digest { position: absolute; width: 1px; height: 1px; padding: 0; margin: 0; overflow: hidden; clip-path: inset(50%); }
    .wall { margin-left: var(--left); padding: 0 34px 48px; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 24px 16px; }
    .wall::before { content: ""; grid-column: 1 / -1; height: 212px; }
    h1, footer, .empty { margin-left: var(--left, 0); padding-inline: 34px; }
    .line { margin-top: 8px; }

    .poster, .say { position: fixed; pointer-events: none; opacity: 0;
      transition: opacity .28s .14s, display .42s allow-discrete; }
    .poster { z-index: 1; inset: 0 auto 0 0; width: var(--left); overflow: hidden; color: #f6e6c6; }
    .poster img { width: 100%; height: 100%; object-fit: cover; }
    /* Cream with a soft shadow reads on any cover; plain ink or cream where the cover is calm enough */
    .poster strong { position: absolute; top: 26px; left: 30px; font-size: clamp(44px, 5.4vw, 78px); letter-spacing: -.01em;
      text-shadow: 0 0 18px #000a, 0 1px 3px #000a; }
    .poster.dark strong { text-shadow: none; }
    .poster.light strong { color: #1a1c1a; text-shadow: none; }
    .say { z-index: 11; top: 0; left: var(--left); right: 0; height: 200px; padding: 34px 40px 0; background: #ece3cf; }
    .say b { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; max-width: 26em;
      font: 700 clamp(21px, 2.1vw, 30px)/1.42 "Noto Serif TC", "Songti TC", serif; text-wrap: pretty; }
    .say small { display: block; font-size: 15px; margin-top: 8px; color: #5d4a2d; }

    .wall li:first-child :is(.poster, .say) { display: block; opacity: 1; }
    .wall li:not(:first-child) a:is(:hover, :focus-visible) :is(.poster, .say) { display: block; opacity: 1; z-index: 12; transition-delay: 0s; }
    .wall li:not(:first-child) a:is(:hover, :focus-visible) .poster { z-index: 2; }
    @starting-style {
      .wall li:not(:first-child) a:is(:hover, :focus-visible) :is(.poster, .say) { opacity: 0; }
    }
    .thumb { transition: translate .2s; }
    .wall a:hover .thumb { translate: 0 -5px; }
  }
  @media (prefers-reduced-motion: reduce) {
    * { transition-duration: 0s !important; transition-delay: 0s !important; }
    ::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*) { animation: none !important; }
  }`;

export function renderCoverWall(issues: WallIssue[], localeCode: string): string {
  const t = ui(localeCode);
  const items = issues.map((i) => {
    const total = i.articles + i.social;
    const dates = t.dateRange(i.weekStart, i.weekEnd);
    const time = i.minutes > 0 ? t.duration(i.minutes) : "";
    const status = i.sent ? "" : t.statusEditing;
    const name = i.number === 0 ? t.inauguralTitle : "";
    // What the issue is: its size, or its special name when nothing was recorded for it, plus whether it is still being made
    const label = [total > 0 ? t.countTotal(total) : name, status].filter(Boolean).join(" · ");
    const headline = i.digest ?? (name || status || `№${i.number}`);
    const facts = [`№${i.number}`, dates, total > 0 ? t.counts(i.articles, i.social) : "", time && t.readFor(time), headline === status ? "" : status];
    return `<li><a href="/issues/${i.number}">
  <span class="thumb"><img src="/covers/${i.number}" alt="${esc(t.coverAlt(i.number))}" loading="lazy" style="view-transition-name:cover-${i.number}" /></span>
  <span class="line"><b>№${i.number}</b><time>${dates}</time></span>
  ${i.digest ? `<span class="digest">${esc(i.digest)}</span>` : ""}
  <span class="count">${label ? `<strong>${label}</strong>` : ""}${total > 0 ? `<span>${t.countDeep(i.articles)}</span><span class="social">${t.countSocial(i.social)}</span>` : ""}${time ? `<span${total > 0 ? ' class="time"' : ""}>${time}</span>` : ""}</span>
  <span class="poster${i.tone ? ` ${i.tone}` : ""}" aria-hidden="true"><img src="/covers/${i.number}" alt="" loading="lazy" /><strong>Browstack</strong></span>
  <span class="say" aria-hidden="true"><b>${esc(headline)}</b><small>${facts.filter(Boolean).join(t.listSeparator)}</small></span>
</a></li>`;
  });
  return `<!doctype html>
<html lang="${localeCode}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Browstack ${localeCode.startsWith("zh") ? "典藏" : "Archive"}</title>
<style>${STYLE}
</style>
</head>
<body>
<h1>Browstack</h1>
<main>
${items.length > 0 ? `<ol class="wall">\n${items.join("\n")}\n</ol>` : `<p class="empty">${t.archiveEmpty}</p>`}
</main>
<footer>${t.archiveFooter}</footer>
</body>
</html>`;
}

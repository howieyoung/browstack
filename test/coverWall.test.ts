import assert from "node:assert/strict";
import { test } from "node:test";
import { ui } from "../src/i18n.js";
import { renderCoverWall, type WallIssue } from "../src/render/coverWall.js";

/** The archive's cover wall: what each cover says about its issue. All data here is made up. */

const at = (m: number, d: number) => new Date(2031, m - 1, d, 12).getTime() / 1000;
const issue = (over: Partial<WallIssue> = {}): WallIssue => ({
  number: 7,
  weekStart: at(5, 3),
  weekEnd: at(5, 10),
  sent: true,
  digest: "Tide tables and paper maps",
  articles: 4,
  social: 2,
  minutes: 205,
  tone: "dark",
  ...over,
});
const text = (html: string) => html.replace(/<style>[\s\S]*<\/style>/, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const caption = (html: string) => text(html.slice(html.indexOf('<span class="line">'), html.indexOf('<span class="poster')));

test("caption: date beside the number, reading time beside the social echoes", () => {
  const html = renderCoverWall([issue()], "zh-TW");
  assert.equal(caption(html), "№7 5/3–5/10 Tide tables and paper maps 共 6 則 深讀 4 迴響 2 3 小時 25 分");
  assert.match(html, /<b>№7<\/b><time>5\/3–5\/10<\/time>/);
  assert.match(html, /<span class="social">迴響 2<\/span><span class="time">3 小時 25 分<\/span>/);
  assert.match(text(html), /№7，5\/3–5\/10，4 篇深讀 · 2 則社群迴響，閱讀 3 小時 25 分/);
});

test("each cover links to its issue and uses the same-origin cover route", () => {
  const html = renderCoverWall([issue({ number: 12 }), issue({ number: 11 })], "en");
  for (const n of [12, 11]) {
    assert.equal(html.split(`href="/issues/${n}"`).length - 1, 1);
    assert.equal(html.split(`src="/covers/${n}"`).length - 1, 2, "once on the wall, once as the poster");
  }
  assert.doesNotMatch(html, /<script|\son\w+=|https?:\/\//i, "no scripts, no outside resources");
});

test("a digest is escaped wherever it appears", () => {
  const html = renderCoverWall([issue({ digest: `<img src=x onerror="1"> & co` })], "en");
  assert.equal(html.includes("<img src=x"), false);
  assert.equal(html.split("&lt;img src=x").length - 1, 2);
});

test("an issue still being made says so, with or without selected items", () => {
  assert.match(caption(renderCoverWall([issue({ sent: false })], "zh-TW")), /共 6 則 · 編輯中/);
  const fresh = renderCoverWall([issue({ sent: false, digest: null, articles: 0, social: 0, minutes: 0 })], "zh-TW");
  assert.equal(caption(fresh), "№7 5/3–5/10 編輯中");
  assert.doesNotMatch(fresh, /null|undefined|NaN|深讀 0/);
  assert.match(fresh, /<b>編輯中<\/b><small>№7，5\/3–5\/10<\/small>/, "said once beside the poster, not twice");
});

test("№0 with nothing recorded shows its special name and reading time", () => {
  const html = renderCoverWall([issue({ number: 0, digest: null, articles: 0, social: 0, minutes: 130 })], "zh-TW");
  assert.equal(caption(html), "№0 5/3–5/10 創刊預覽號 2 小時 10 分");
  assert.doesNotMatch(html, /class="time"/, "no rule in front of it when there is nothing before it");
});

test("no issues yet: a friendly line instead of a blank page", () => {
  const html = renderCoverWall([], "zh-TW");
  assert.match(text(html), /還沒有刊物/);
  assert.doesNotMatch(html, /<ol/);
});

test("the masthead takes its colour from the cover, and stays readable when the cover is unknown", () => {
  const cls = (tone: WallIssue["tone"]) => /class="(poster[^"]*)"/.exec(renderCoverWall([issue({ tone })], "en"))?.[1];
  assert.deepEqual([cls("dark"), cls("light"), cls("mixed"), cls(null)], ["poster dark", "poster light", "poster mixed", "poster"]);
});

test("durations leave out the zero part", () => {
  const { duration } = ui("zh-TW");
  assert.deepEqual([45, 60, 300, 205].map(duration), ["45 分", "1 小時", "5 小時", "3 小時 25 分"]);
});

test("every language fills in its own captions", () => {
  const caps = ["en", "ja", "ko", "es", "fr"].map((l) => caption(renderCoverWall([issue({ digest: null })], l)));
  assert.deepEqual(caps, [
    "№7 May 3–10 6 items Deep 4 Social 2 3h 25m",
    "№7 5/3–5/10 計 6 件 精読 4 残響 2 3時間25分",
    "№7 5/3–5/10 총 6건 깊이 4 울림 2 3시간 25분",
    "№7 3/5–10/5 6 en total Fondo 4 Ecos 2 3h 25m",
    "№7 3/5–10/5 6 au total Fond 4 Échos 2 3h 25m",
  ]);
  assert.equal(ui("en").dateRange(at(11, 28), at(12, 5)), "Nov 28–Dec 5");
});

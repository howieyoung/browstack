import assert from "node:assert/strict";
import { test } from "node:test";
import { ui } from "../src/i18n.js";
import { renderIssueDocument } from "../src/render/issueView.js";
import type { IssueItem } from "../src/render/select.js";

/**
 * A quiet week can leave a section with nothing in it. It must say why in a friendly line rather
 * than show a bare heading — in every locale, on the web issue and the archive alike.
 */

const LOCALES = ["en", "zh-TW", "ja", "ko", "es", "fr"];
const stats = { footprintVisits: 120, mobileVisits: 10, totalVisits: 120, readingPages: 4, readingMinutes: 30 };
const issue = { number: 7, title: "", week_start: 1_772_000_000, week_end: 1_772_000_000 + 7 * 86400 };
// Synthetic item (AGENTS.md rule 7) — never real reading
const article: IssueItem = {
  id: 1,
  title: "A made-up essay about slow reading",
  url: "https://example.com/essay",
  topic: "Reading",
  summary: JSON.stringify({ bullets: ["one", "two", "three"], takeaway: "why it matters" }),
  devices: "desktop",
  total_visits: 1,
  minutes: 10,
  active_min: 0,
  capped: 0,
};

const render = (localeCode: string, articles: IssueItem[], socialPosts: IssueItem[]) =>
  renderIssueDocument({ issue, articles, socialPosts, stats, coverHtml: "", localeCode });

test("every locale explains an empty section", () => {
  for (const code of LOCALES) {
    const t = ui(code);
    assert.ok(t.deepReadsEmpty.trim().length > 20, `${code} deepReadsEmpty`);
    assert.ok(t.socialEchoesEmpty.trim().length > 20, `${code} socialEchoesEmpty`);
    assert.notEqual(t.deepReadsEmpty, t.socialEchoesEmpty, code);
  }
});

test("an empty social section shows its explanation, the full one does not", () => {
  const t = ui("zh-TW");
  const html = render("zh-TW", [article], []);
  assert.ok(html.includes(t.socialEchoesEmpty));
  assert.ok(!html.includes(t.deepReadsEmpty));
});

test("an empty deep-reads section explains itself too", () => {
  const t = ui("en");
  const html = render("en", [], []);
  assert.ok(html.includes(t.deepReadsEmpty));
  assert.ok(html.includes(t.socialEchoesEmpty));
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { isOwnSocialPost, socialAuthorsOf } from "../src/classify/ownPosts.js";

/**
 * Your own posts must never come back as "this week's reading" — you re-read what you publish,
 * so dwell time alone would rank them at the top. These assertions lock the two properties that
 * matter: an own post is caught on every platform whose permalink carries the author, and a post
 * that merely mentions you is NOT caught (exact identifier match, never a substring).
 * Every account, post id and link below is invented (AGENTS.md rule 7).
 */

const MINE = ["janedoe", "jane.doe.42", "Jane Doe"];
const isMine = (url: string, title?: string | null) => isOwnSocialPost(url, title, MINE);

test("catches own posts across platforms", () => {
  assert.ok(isMine("https://www.threads.com/@janedoe/post/EXAMPLE_001"));
  assert.ok(isMine("https://www.threads.net/@janedoe/post/EXAMPLE0002/media"));
  assert.ok(isMine("https://www.facebook.com/jane.doe.42/posts/pfbid0EXAMPLE1"));
  assert.ok(isMine("https://x.com/janedoe/status/1000000000000000001"));
  assert.ok(isMine("https://www.instagram.com/janedoe/p/EXAMPLE0005/"));
  // Platforms that hide the author in the URL still resolve through the page title
  assert.ok(isMine("https://www.facebook.com/", "Jane Doe | Facebook"));
  assert.ok(isMine("https://www.instagram.com/p/EXAMPLE0005/", "Jane Doe (@janedoe) • Instagram"));
});

test("leaves other people's posts alone", () => {
  assert.ok(!isMine("https://www.threads.com/@someoneelse/post/EXAMPLE0003"));
  assert.ok(!isMine("https://www.facebook.com/someone.else/posts/pfbid0EXAMPLE2"));
  assert.ok(!isMine("https://x.com/exampledevs/status/1000000000000000001"));
  // A post that merely mentions you is someone else's writing — and still worth reading
  assert.ok(!isMine("https://www.threads.com/@othereditor/post/EXAMPLE0004", "Jane Doe 說的這段很有道理"));
  // Substrings must not match: a different account that merely starts the same way
  assert.ok(!isMine("https://www.threads.com/@janedoewannabe/post/EXAMPLE0004"));
});

test("ordinary articles yield no author and are never treated as own posts", () => {
  assert.deepEqual(socialAuthorsOf("https://news.example.com/politics/202601010001.aspx"), []);
  assert.ok(!isMine("https://news.example.com/politics/202601010001.aspx", "一則虛構的新聞標題"));
  // A bare Instagram post URL genuinely has no author to extract — it must not throw
  assert.deepEqual(socialAuthorsOf("https://www.instagram.com/p/EXAMPLE0005/", "(1) Instagram"), []);
});

test("no configured handles means the filter is inert", () => {
  assert.ok(!isOwnSocialPost("https://www.threads.com/@janedoe/post/EXAMPLE_001", null, []));
});

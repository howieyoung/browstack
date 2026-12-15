# Security Policy

Browstack turns your own Chrome browsing history into a private weekly digest.
Your history, the database and the archive stay on your machine; what is sent out, and
to whom, is listed under [What leaves your machine](#what-leaves-your-machine). Because the
project is open source, its security rests entirely on design that is safe **even
though an attacker can read every line of this code** — not on anything being secret.

This document states honestly what Browstack protects, what it does not, and how to
report a problem.

## Reporting a vulnerability

Please report security issues **privately** to **howie@protico.io**.
Do **not** open a public GitHub issue with a working proof-of-concept — every user
runs a resident local server, so a public exploit puts the whole user base at risk
before a fix ships. We'll acknowledge and work with you on a coordinated disclosure.

## What leaves your machine

There is no Browstack server and no telemetry. Data goes only to the services you set up:

| To | What |
| --- | --- |
| Your LLM (Claude CLI or Anthropic API) | Title and site name of the week's candidate pages, to decide which are knowledge; up to 6,000 characters of text for articles that pass; topics, titles and key points for the cover idea and the reading digest |
| OpenAI (only if you add a key) | The cover's image prompt, which the LLM writes from the week's topics |
| Gmail | The finished issue and failure alerts, to your own address |
| The article's own site | A plain page request, without your cookies, when the extension hasn't captured the text |

Banking, mail, sign-in and government pages are recognized by address, never stored and never
sent. That list can't be complete: add your own sites to `noiseHosts` in `userConfig.ts`.

## Threat model — what is and isn't protected

1. **Same-user code is out of scope (by design).** Any program running as your macOS
   user account can read `data/browstack.db` (your history) and any local secret,
   directly from disk. A local infostealer with your UID is not something a local
   tool can defend against. Keep your machine free of malware.

2. **The archive link's security equals your email account's security.** The weekly
   email contains a link with a capability token (`?k=…`) that opens your local
   archive. Anyone who can read that email can open the archive on your machine.
   The token lives in your inbox (and Google's link-scanner logs / synced devices).
   Treat it like an account credential. Rotate it any time with:

   ```bash
   npm run token:rotate   # old email links stop working; the next issue carries a fresh one
   ```

3. **On a multi-user Mac, security depends on file permissions.** Browstack tightens
   `data/`, `out/`, and `assets/covers/` to `0700` and the database and logs to `0600`
   on every run, so other local accounts cannot read your history. If you loosen these
   permissions, other users on the same Mac can read your data.

4. **The archive adds a local attack surface that pure ingest did not have.** A
   readable HTTP endpoint on `127.0.0.1:8787` now serves history-derived pages. It is
   defended by: loopback-only bind, an exact `Host` allowlist (anti-DNS-rebinding), a
   256-bit capability token, and a strict `Content-Security-Policy`. These controls
   must not be weakened. The email link only works **on the same Mac while the receiver
   is running** — it is a dead link on a phone or any other device, by design.

5. **Web pages are hostile input to the LLM.** A page you read can contain text, even
   invisible text, written to instruct the AI that summarizes it. Whether it does can only
   be found out by reading it, and no detector is complete, so the design assumes some of
   it gets through:
   - The LLM **has no tools**: it can't run commands, open files, browse, or reach any
     connected service, and it isn't given your `CLAUDE.md`, memory or settings. Text in,
     text out.
   - Page text is fenced off with a random id and declared to be data. Invisible characters
     are removed first.
   - A page that tries to instruct the AI is left out of the issue. `npm run stats` lists
     what was left out.
   - Replies are checked: only the requested fields, only for the pages that were submitted,
     with length limits and without URLs. An unusable reply costs that page, not the issue.

   What remains possible: a page that gets past all this can distort its own summary, or
   influence how pages classified in the same call are judged. It can't reach your files,
   accounts or other data.

## Security invariants (enforced in CI)

Changes to security-critical files (`src/server.ts`, `src/shared/settings.ts`,
`src/fetch/extract.ts`, `src/llm/claudeCli.ts`, `.gitignore`, and the archive modules) require a code-owner
review, and CI asserts the invariants below. Please do not "simplify" past them:

- The server binds `127.0.0.1` only — never `0.0.0.0` or a configurable address.
- The `Host` check is an **exact** allowlist — never `includes`/`startsWith`/regex.
- The capability token is CSPRNG-only, compared in constant time, and **fails closed**
  when absent — never a hardcoded/default/derived value, never minted in a request handler.
- The CSP has no `script-src` and no `unsafe-eval`; `default-src 'none'` stays.
- `POST /capture` requires `Content-Type: application/json`.
- `jsdom` parses hostile page HTML with inert defaults — never `runScripts` or
  `resources: "usable"`.
- The Claude CLI always runs with `--tools "" --strict-mcp-config --safe-mode` — never with
  tools, MCP servers or looser permissions, whatever the prompt.

## Operational note

The resident receiver (`com.browstack.serve`) is launched by launchd with a pinned
Node path. A Node upgrade (nvm/Homebrew) can invalidate that path and silently stop
the receiver — email links then fail to connect and captured reading is queued (and
eventually dropped past 300 items). The daily heartbeat probes `/health` and warns
via Notification Center if the receiver is down. If links stop working, re-run
`npm run schedule:weekly`.

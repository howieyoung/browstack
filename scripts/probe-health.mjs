// Is the resident receiver really down, or just slow right now?
//
// launchd runs a missed heartbeat the moment the Mac wakes up — exactly when everything else is
// waking too and the machine can be too busy to answer in time. A single short probe then reports a
// healthy service as down. So keep asking for about a minute and a half before calling it down; that
// also rides out a KeepAlive restart, which launchd completes within seconds.
// A genuinely dead receiver still fails every attempt, so this only delays a real alert slightly.
export async function probeHealth(
  url,
  {
    attempts = 6,
    timeoutMs = 5_000,
    waitMs = 10_000,
    fetchImpl = fetch,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = {},
) {
  let reason = "";
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (res.ok) return { ok: true, attempt, reason };
      reason = `HTTP ${res.status}`;
    } catch (e) {
      // fetch wraps the useful part ("connect ECONNREFUSED …") in cause; a timeout has only a name
      reason = e?.cause?.code ?? e?.name ?? String(e);
    }
    if (attempt < attempts) await sleep(waitMs);
  }
  return { ok: false, attempt: attempts, reason };
}

// Looks for videos published after the latest one in the list, reads their transcripts and saves them in ../data.
//   node aggiorna.mjs             check and save
//   node aggiorna.mjs --push      also commit and push to GitHub
import { readFile, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { htmlToDoc, segmentsToDoc } from "./testo.mjs";

const CHANNEL = "@ScuolaNonScuolaYT";
const YT = process.env.YT_BASE || "https://www.youtube.com";
// Your own server: corrections made there with "Modifica" are copied here. Set to "" to stop using it.
const SERVER = process.env.SNS_SERVER ?? "https://lucaleonardobologna.it";
const GAP_MINUTES = +(process.env.SNS_GAP ?? 15); // pause between one transcript and the next
const RETRY_DAYS = 14; // a new video without captions yet, or still live, is tried again at each check for this long
const MAX_PER_RUN = 12; // 12 transcripts take almost 3 hours: the others wait for the next check

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA = process.env.SNS_DATA || join(HERE, "..", "data");
const flag = f => process.argv.includes(f);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const readJson = async f => JSON.parse(await readFile(join(DATA, f), "utf8"));
const git = (...a) => execFileSync("git", a, { cwd: HERE, encoding: "utf8" }).trim();
class Blocked extends Error {}

/* ---------- functions that run inside the YouTube page ---------- */
export const readIds = () => {
  const out = [];
  for (const a of document.querySelectorAll('ytd-browse a[href*="/watch?v="], ytd-browse a[href*="/shorts/"]')) {
    const u = new URL(a.href), id = u.searchParams.get("v") || (u.pathname.match(/^\/shorts\/([\w-]{11})/) || [])[1];
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
};
export const readInfo = () => {
  const p = window.ytInitialPlayerResponse;
  if (!p) return null;
  const v = p.videoDetails || {}, m = p.microformat?.playerMicroformatRenderer || {};
  return {
    id: v.videoId, title: v.title, seconds: +(v.lengthSeconds || 0), author: v.author,
    published: m.publishDate || m.uploadDate || null,
    status: p.playabilityStatus?.status, reason: p.playabilityStatus?.reason || "",
    live: !!(v.isLive || v.isUpcoming),
    captions: ["it", "en"].find(l => (p.captions?.playerCaptionsTracklistRenderer?.captionTracks || []).some(t => (t.languageCode || "").split("-")[0] === l)) || "", // Italian first, then English; other languages are recognition mistakes
  };
};
export const readTranscript = async () => {
  const w = ms => new Promise(r => setTimeout(r, ms));
  const wait = async (f, ms) => { for (const t = Date.now(); Date.now() - t < ms; await w(300)) { const v = document.querySelector("video"); if (v) v.muted = true; const x = f(); if (x) return x; } return null; };
  const b = await wait(() => {
    const x = document.querySelector("ytd-watch-flexy ytd-video-description-transcript-section-renderer button");
    if (!x) document.querySelector("#description-inline-expander #expand")?.click(); // the button is drawn only once the description is open
    return x;
  }, 30000); // YouTube draws this part only in a page that is being displayed: a headless browser counts, a hidden tab does not
  if (!b) return { error: "no_button" };
  document.querySelector("video")?.pause();
  b.click();
  const P = 'ytd-engagement-panel-section-list-renderer[visibility*="EXPANDED"] ';
  const read = () => [...document.querySelectorAll(P + "transcript-segment-view-model, " + P + "ytd-transcript-segment-renderer")].map(e => {
    const l = e.innerText.split("\n").map(s => s.trim()).filter(Boolean);
    if (/^\d+ (second|minut|hour|or[ae])/i.test(l[1] || "")) l.splice(1, 1); // spoken form of the time
    return [l[0], l.slice(1).join(" ")];
  }).filter(s => /^[\d:]+$/.test(s[0]) && s[1]);
  let prev = -1, s = [];
  for (const t = Date.now(); Date.now() - t < 20000;) { await w(800); s = read(); if (s.length && s.length === prev) break; prev = s.length; }
  return s.length ? { segments: s } : { error: "empty" };
};

/* ---------- browser ---------- */
async function open(page, path) {
  const r = await page.goto(YT + path, { waitUntil: "domcontentloaded", timeout: 60000 });
  if (r && (r.status() === 429 || r.status() === 403)) throw new Blocked(`YouTube replied ${r.status()}`);
  if (new URL(page.url()).hostname.startsWith("consent.")) { // cookie notice shown in the EU: refuse optional cookies
    await page.locator('button:has-text("Rifiuta tutto"), button:has-text("Reject all")').first().click({ timeout: 15000 });
    await page.waitForURL(u => !u.hostname.startsWith("consent."), { timeout: 30000 });
  }
  if (new URL(page.url()).pathname.startsWith("/sorry")) throw new Blocked("YouTube asked for a human check");
}
async function listNew(page, tab, known) { // tabs list the newest first: keep what comes before the first known video
  await open(page, `/${CHANNEL}/${tab}`);
  let ids = [];
  for (let i = 0; i < 20 && !ids.length; i++) { await sleep(1000); ids = await page.evaluate(readIds); }
  if (!ids.length) throw new Error(`No videos found in the "${tab}" tab: YouTube may have changed its page`);
  for (let i = 0; i < 20 && !ids.some(x => known.has(x)); i++) {
    const n = ids.length;
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight)); await sleep(1500);
    ids = await page.evaluate(readIds); if (ids.length === n) break;
  }
  const k = ids.findIndex(x => known.has(x));
  return k < 0 ? ids : ids.slice(0, k);
}
async function openVideo(page, id) {
  await open(page, `/watch?v=${id}`);
  const v = await page.evaluate(readInfo);
  if (v?.status === "LOGIN_REQUIRED" && /bot/i.test(v.reason)) throw new Blocked("YouTube asked to sign in to prove it is not a bot");
  if (!v?.id || v.id !== id) throw new Error(`could not be read (${v?.status || "no data"} ${v?.reason || ""})`);
  return v;
}

/* ---------- corrections made on your server ---------- */
// Curated transcripts are kept. "curated" (in status.json) holds the fingerprint of the server's text already seen for
// each one: a curated text is replaced only when a person saves a new correction on the server after that.
async function fromServer(docs, put, curated) {
  if (!SERVER) return;
  try {
    const r = await fetch(SERVER + "/snstranscripts/", { signal: AbortSignal.timeout(90000) });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const t = await r.json(); let n = 0;
    for (const [id, v] of Object.entries(t)) {
      const d = docs.get(id), by = (v?.modified_by || "").trim();
      if (!d || !v.text || /^\s*nessuna trascrizione\s*$/i.test(v.text)) continue;
      if (!by && d.text) continue; // text nobody has curated never replaces what we have
      const print = createHash("sha256").update(v.text).digest("hex").slice(0, 10);
      if (by && curated[id] === print) continue;
      const x = htmlToDoc(v.text);
      if (!/[\p{L}\p{N}]/u.test(x.text)) continue; // an empty text never replaces anything
      if (x.text !== d.text || by !== d.by) { put({ ...d, ...x, by, dur: v.duration || d.dur }, true); n++; }
      if (by) curated[id] = print;
    }
    console.log(`Server: ${n} corrections copied`);
  } catch (e) { console.log(`Server not reachable, skipped (${e.message})`); }
}

/* ---------- main ---------- */
async function main() {
  if (flag("--push")) git("pull", "--rebase", "--autostash");
  const base = await readJson("base.json"), extra = new Map((await readJson("new.json")).map(d => [d.id, d]));
  let status = await readJson("status.json");
  const docs = new Map([...base, ...extra.values()].map(d => [d.id, d]));
  const mine = new Map(); // what this run has read
  const put = (d, fromPerson = false) => {
    if (docs.get(d.id)?.by && !fromPerson) return; // curated: automatic captions never touch it
    extra.set(d.id, d); docs.set(d.id, d); mine.set(d.id, d);
  };
  const curated = { ...status.curated };
  const dump = () => "[\n" + [...extra.values()].map(d => JSON.stringify(d)).join(",\n") + "\n]\n";
  const waiting = { ...status.waiting }; // new videos that could not be read yet: { id: { kind, since } }
  let saved = dump(), last = status.lastPublished, added = 0;

  async function save(message, error) { // error: undefined while the check is still running
    if (flag("--push") && mine.size) { // corrections published while this check was running stay as they are
      git("pull", "--rebase", "--autostash");
      const disk = new Map((await readJson("new.json")).map(d => [d.id, d]));
      for (const [id, d] of disk) if (!mine.has(id) || (d.by && !mine.get(id).by)) { extra.set(id, d); docs.set(id, d); mine.delete(id); }
      const { version, base } = await readJson("status.json"); status = { ...status, version, base };
      saved = "[\n" + [...disk.values()].map(d => JSON.stringify(d)).join(",\n") + "\n]\n";
    }
    const now = new Date().toISOString(), data = dump(), changed = data !== saved, over = error !== undefined;
    const next = { ...status, version: changed ? now : status.version, lastPublished: last, waiting, curated };
    if (over) Object.assign(next, { error, lastOk: error ? status.lastOk : now });
    const stale = over && !error && !(Date.now() - Date.parse(status.lastOk) < 20 * 36e5);
    const same = x => JSON.stringify({ ...x, lastOk: 0 });
    if (!changed && !stale && same(next) === same(status)) return; // nothing to tell: no commit
    if (changed) await writeFile(join(DATA, "new.json"), data);
    await writeFile(join(DATA, "status.json"), JSON.stringify(next) + "\n");
    saved = data; status = next;
    if (flag("--push")) {
      git("add", "--", DATA); git("commit", "-m", message, "--", DATA);
      try { git("push"); } catch { git("pull", "--rebase", "--autostash"); git("push"); } // someone pushed in the meantime
      console.log("Pushed to GitHub");
    }
  }

  await fromServer(docs, put, curated);
  let error = null, browser;
  try {
    const { chromium } = await import("playwright");
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
    const page = await (await browser.newContext({ locale: "it-IT", viewport: { width: 1280, height: 900 } })).newPage();
    const recent = t => Date.now() - Date.parse(t) < RETRY_DAYS * 864e5;
    for (const id of Object.keys(waiting)) if (docs.has(id) || !recent(waiting[id].since)) delete waiting[id];

    // 1. which videos are new, and when they were published
    const look = new Map(Object.entries(waiting).map(([id, w]) => [id, w.kind]));
    for (const [tab, kind] of [["videos", "video"], ["streams", "live"], ["shorts", "short"]])
      for (const id of await listNew(page, tab, new Set(docs.keys()))) look.set(id, kind);
    for (const d of docs.values()) if (!d.text && !d.by && d.added && recent(d.added)) look.set(d.id, d.kind);
    const since = last, todo = [], hold = (id, kind) => { waiting[id] ??= { kind, since: new Date().toISOString() }; };
    for (const [id, kind] of look) {
      try {
        const v = await openVideo(page, id), at = new Date(v.published).toISOString();
        if (v.live) { hold(id, kind); console.log(`  ${id}: still live or scheduled, next time`); }
        else if (docs.has(id) || waiting[id] || at > since) todo.push({ id, kind, v, at });
        else console.log(`  ${id}: published before the latest one in the list, skipped`);
      } catch (e) { if (e instanceof Blocked) throw e; hold(id, kind); console.log(`  ${id}: ${e.message}, next time`); }
      await sleep(+(process.env.SNS_PAUSE ?? 3000));
    }
    todo.sort((a, b) => a.at < b.at ? -1 : 1); // oldest first, so an interrupted check never skips one
    console.log(`Published after ${since}: ${todo.filter(t => !docs.has(t.id)).length}`);

    // 2. their transcripts, one every GAP_MINUTES
    let reads = 0;
    for (const { id, kind, v, at } of todo) {
      const old = docs.get(id), doc = { id, title: v.title, date: at.slice(0, 10), ts: at, kind, dur: "0", by: "", text: "", m: [], added: old?.added || new Date().toISOString() };
      if (v.captions) {
        if (reads >= MAX_PER_RUN) { console.log("The others at the next check"); break; }
        if (reads++) { console.log(`  waiting ${GAP_MINUTES} minutes`); await sleep(GAP_MINUTES * 60000); }
        try {
          await openVideo(page, id);
          const t = await page.evaluate(readTranscript);
          if (t.segments) Object.assign(doc, segmentsToDoc(t.segments), { dur: String(Math.ceil(v.seconds / 60)), ...(v.captions === "en" && { lang: "en" }), added: new Date().toISOString() });
          else console.log(`  ${id}: captions listed but not readable (${t.error})`);
        } catch (e) { if (e instanceof Blocked) throw e; console.log(`  ${id}: ${e.message}`); }
      }
      if (doc.text) added++;
      if (doc.text || !old) put(doc);
      delete waiting[id];
      if (!last || at > last) last = at;
      console.log(`  ${id}: ${doc.text ? doc.text.length + " characters" : "no transcript yet"} - ${v.title}`);
      await save(doc.text ? "Trascrizioni: 1 nuova" : "Trascrizioni: nuovo video");
    }
  } catch (e) { error = e instanceof Blocked ? "blocked" : "failed"; console.log(`${error.toUpperCase()}: ${e.message}`); }
  finally { await browser?.close(); }
  await save("Trascrizioni: controllo", error);
  console.log(`Done: ${added} new transcripts`);
  if (error === "failed") process.exitCode = 1;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();

// Turns the corrections left in the mailbox repository into pull requests, and publishes the accepted ones.
//   node correzioni.mjs proponi     mailbox -> one pull request for each correction
//   node correzioni.mjs applica     accepted corrections (data/curate) -> data/new.json
import { readFile, writeFile, readdir, mkdir, rm, mkdtemp } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";

const MAILBOX = process.env.MAILBOX || "https://github.com/lbologna/sns-correzioni.git";
const DATA = join(dirname(fileURLToPath(import.meta.url)), "..", "data"), CURATE = join(DATA, "curate");
const run = (c, a, o = {}) => execFileSync(c, a, { cwd: DATA, encoding: "utf8", maxBuffer: 1e8, stdio: ["ignore", "pipe", "pipe"], ...o }).trim();
const git = (...a) => run("git", a), json = async f => JSON.parse(await readFile(f, "utf8"));
const docs = async () => new Map([...await json(join(DATA, "base.json")), ...await json(join(DATA, "new.json"))].map(d => [d.id, d]));
const list = async d => { try { return (await readdir(d)).filter(f => f.endsWith(".json")); } catch { return []; } };
const plain = t => t.replace(/\s+/g, " ").trim();

// a correction is accepted only in this exact form, and only its known fields are used
export function check(c, id, known) {
  if (!known) return "unknown video";
  if (c?.id !== id) return "wrong id";
  if (typeof c.by !== "string" || !c.by.trim() || c.by.length > 80) return "missing name";
  if (typeof c.text !== "string" || !plain(c.text) || c.text.length > 600000) return "missing or too long text";
  if (!Array.isArray(c.m) || !c.m.length || !c.m.every((x, i) => Array.isArray(x) && x.length === 2 && x.every(n => Number.isInteger(n) && n >= 0) && x[0] <= c.text.length && (!i || x[0] >= c.m[i - 1][0]))) return "wrong minute marks";
  return "";
}

const md = s => s.replace(/[\\`*_{}[\]<>#|~]/g, "\\$&").replace(/@/g, "@\u200b").replace(/\n/g, " ");
async function changes(a, b) { // what changes, word by word, for the text of the pull request
  const dir = await mkdtemp(join(tmpdir(), "corr-")), words = t => t.split(/\s+/).filter(Boolean).join("\n") + "\n";
  await writeFile(join(dir, "a"), words(a)); await writeFile(join(dir, "b"), words(b));
  let out = ""; try { run("git", ["diff", "--no-index", "--minimal", "-U8", "a", "b"], { cwd: dir }); } catch (e) { out = e.stdout; }
  await rm(dir, { recursive: true });
  const parts = []; let cur = null;
  for (const l of out.split("\n")) {
    if (l.startsWith("@@")) { cur = []; parts.push(cur); continue; }
    if (!cur || !/^[ +-]./.test(l)) continue;
    const last = cur[cur.length - 1]; if (last && last[0] === l[0]) last[1] += " " + l.slice(1); else cur.push([l[0], l.slice(1)]);
  }
  let text = "", n = 0;
  for (const p of parts) {
    const s = "- …" + p.map(([k, t]) => k === "-" ? `~~${md(t)}~~` : k === "+" ? `**${md(t)}**` : md(t)).join(" ") + "…\n";
    if (text.length + s.length > 50000) break; text += s; n++;
  }
  return { text: text + (n < parts.length ? `\n…and ${parts.length - n} more passages: see "Files changed".\n` : ""), n: parts.length };
}

async function propose() {
  const box = await mkdtemp(join(tmpdir(), "box-"));
  try { run("git", ["clone", "-q", "--depth", "1", MAILBOX, box]); } catch { return console.log("::warning::The mailbox repository cannot be read: is it public, and is its name right?"); }
  const known = await docs(), files = await list(join(box, "correzioni")); if (!files.length) return console.log("The mailbox is empty");
  const prs = JSON.parse(run("gh", ["pr", "list", "--state", "all", "--limit", "1000", "--json", "number,state,headRefName"]));
  const start = git("rev-parse", "HEAD"); let made = 0;
  for (const f of files) {
    const id = f.slice(0, -5), raw = await readFile(join(box, "correzioni", f), "utf8"); let c; try { c = JSON.parse(raw); } catch {}
    const d = known.get(id), bad = check(c, id, d); if (bad) { console.log(`::warning::${f} ignored: ${bad}`); continue; }
    const branch = `correzione/${id}-${createHash("sha256").update(raw).digest("hex").slice(0, 10)}`;
    if (prs.some(p => p.headRefName === branch)) continue; // already proposed: open, accepted or refused
    const by = c.by.replace(/\s+/g, " ").trim(); if (plain(c.text) === plain(d.text) && by === d.by) continue; // already online
    const diff = await changes(d.text, c.text), title = `Correzione: ${d.title} (${by})`.replace(/@/g, "@\u200b").slice(0, 240);
    git("checkout", "-q", "-B", branch, start);
    await mkdir(CURATE, { recursive: true }); await writeFile(join(CURATE, f), JSON.stringify({ id, by, text: c.text, m: c.m }, null, 1) + "\n");
    git("add", "--", CURATE); git("commit", "-q", "-m", title); git("push", "-q", "--force", "origin", branch);
    const body = `**${md(d.title)}** (${d.date})\nCurata da: **${md(by)}**${d.by ? `, prima da: ${md(d.by)}` : ""}\n[Video](https://www.youtube.com/watch?v=${id})\n\n**Merge** pubblica la correzione, **Close** la rifiuta.\n\n### Cosa cambia (${diff.n} ${diff.n === 1 ? "punto" : "punti"})\n~~tolto~~ **aggiunto**\n\n${diff.text || "Solo il nome di chi ha curato o gli a capo."}`;
    const url = run("gh", ["pr", "create", "--base", "main", "--head", branch, "--title", title, "--body", body, "--assignee", process.env.GITHUB_REPOSITORY_OWNER || "lbologna"]);
    for (const p of prs) if (p.state === "OPEN" && p.headRefName.startsWith(`correzione/${id}-`)) run("gh", ["pr", "close", String(p.number), "--delete-branch", "--comment", `Sostituita da una versione più recente: ${url}`]);
    console.log(`Proposed: ${title}`); made++;
  }
  git("checkout", "-q", "main"); console.log(`Done: ${made} new pull requests`);
}

async function apply() {
  for (let attempt = 1; ; attempt++) {
    const files = await list(CURATE); if (!files.length) return console.log("No accepted corrections to publish");
    const known = await docs(), extra = new Map((await json(join(DATA, "new.json"))).map(d => [d.id, d])), names = [];
    for (const f of files) {
      const id = f.slice(0, -5), c = await json(join(CURATE, f)), d = known.get(id), bad = check(c, id, d);
      if (bad) console.log(`::warning::${f} ignored: ${bad}`); else { extra.set(id, { ...d, text: c.text, m: c.m, by: c.by }); names.push(d.title); }
      await rm(join(CURATE, f));
    }
    await writeFile(join(DATA, "new.json"), "[\n" + [...extra.values()].map(d => JSON.stringify(d)).join(",\n") + "\n]\n");
    await writeFile(join(DATA, "status.json"), JSON.stringify({ ...await json(join(DATA, "status.json")), version: new Date().toISOString() }) + "\n");
    git("add", "-A", "--", DATA); git("commit", "-q", "-m", `Trascrizioni: ${names.length} ${names.length === 1 ? "correzione pubblicata" : "correzioni pubblicate"}`);
    try { git("push", "-q", "origin", "HEAD:main"); console.log("Published: " + names.join(", ")); return; }
    catch (e) { if (attempt > 4) throw e; git("fetch", "-q", "origin", "main"); git("reset", "-q", "--hard", "origin/main"); } // someone pushed in the meantime: start again from there
  }
}
if (process.argv[2] === "proponi") await propose(); else if (process.argv[2] === "applica") await apply();

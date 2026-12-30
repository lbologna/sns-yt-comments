# SNS transcripts

`snstranscripts.html`, in the main folder, is the page. Everything it needs is here:

| Path | What it is |
|---|---|
| `data/` | `base.json` is the archive (601 entries), `new.json` holds new videos and corrections, `status.json` the latest check |
| `stile.css`, `ricerca.js`, `cassetta.js` | Look, search engine, and the lock for the mailbox key |
| `chiave.html` | Locks the mailbox key with a password and creates `correzioni.json` |
| `updater/` | Reads new transcripts from YouTube and handles the corrections (Node.js) |
| `../.github/workflows/aggiorna-trascrizioni.yml` | Looks for new videos every 3 hours |
| `../.github/workflows/correzioni.yml` | Turns corrections into pull requests every 15 minutes, and publishes the accepted ones |

## 1. Try the check for new videos

Repository > Actions > **Aggiorna trascrizioni** > Run workflow, then open the log of "Check the channel". `Done: …` without `BLOCKED` means it works. `BLOCKED` means YouTube refuses GitHub's servers: go to step 2. If a push is refused with "Permission denied", set Settings > Actions > General > Workflow permissions to "Read and write".

## 2. If GitHub is blocked: let your Mac do the check

```bash
cd /Users/lbologna/MyWork/__sw__/SnS/sns-yt-comments/trascrizioni/updater
./installa-mac.sh
```

It checks now and then every 3 hours while the Mac is on, and pushes what it finds. It needs Node.js 20 or later, and `git push` must work without asking for a password. Keep the repository out of Documents, Desktop and Downloads, where macOS blocks background jobs. Do not use it together with the GitHub job. To remove it: `./installa-mac.sh --rimuovi`. Turn off the GitHub job from its page in Actions (⋯ > Disable workflow).

## 3. Corrections with your approval (mailbox)

Until this is done, "Modifica" saves on the Python server.

1. Create a **public** repository named `sns-correzioni`, with "Add README" on.
2. In **this** repository: Settings > Actions > General > Workflow permissions. Choose "Read and write permissions", tick **Allow GitHub Actions to create and approve pull requests**, Save.
3. Create the key: your picture > Settings > Developer settings > Personal access tokens > Fine-grained tokens > Generate new token. Repository access: **Only select repositories**, only `sns-correzioni`. Permissions: **Contents**, "Read and write". Nothing else.
4. Open https://lbologna.github.io/sns-yt-comments/trascrizioni/chiave.html, paste the key, copy the password somewhere safe, and create the file `correzioni.json`.
5. Upload that file to the `trascrizioni` folder of this repository. It is safe there: without the password it cannot be read.
6. Send a small correction from the transcripts page, then Actions > **Correzioni** > Run workflow. A pull request appears: **Merge** publishes it, **Close** refuses it.

To change the password, or when the key expires: create a new key, delete the old one, repeat steps 4 and 5. If the mailbox has another name, change `MAILBOX` in `correzioni.mjs`.

## Good to know



- Captions are taken in Italian or, if there are none, in English. Captions in any other language are ignored: YouTube has misheard music or noise.
- Only videos published after the latest one in the list are read. Older ones are never touched.
- When several are new, their transcripts are read 15 minutes apart, oldest first, at most 12 per check. A job that runs for an hour or more is therefore normal.
- A new video that has no captions yet, or is still live, is tried again at each check for 14 days.
- To change these numbers: `GAP_MINUTES`, `RETRY_DAYS` and `MAX_PER_RUN` in `updater/aggiorna.mjs`; the 3 hours are in `EVERY` in `snstranscripts.html`, `cron` in the workflow and `StartInterval` in `installa-mac.sh`.
- Curated transcripts are kept, starting from the 27 in this first commit: YouTube captions and empty texts never replace them. Only a new correction saved by a person does, and the previous text stays in the Git history.
- Without `correzioni.json`, "Modifica" on the transcripts page saves on the Python server, with the same password as before. Whoever saves sees the new text at once; everyone else after the next check, within about 3 hours. It works only from https://lbologna.github.io, the address your server accepts.
- Corrections saved with "Modifica", are copied here at each check. If you correct a text directly in `data/new.json`, it stays until someone saves that same transcript again with "Modifica". To stop using that server, set `SERVER` to `""` in `aggiorna.mjs`.
- If YouTube changes its pages, the job fails with a clear message and the existing transcripts stay as they are.
- Opening the page with a double-click does not work: browsers do not let a local page read the data files or the server.
- GitHub often starts scheduled jobs late, and turns them off after 60 days without activity in the repository. If that happens, enable them again from Actions.

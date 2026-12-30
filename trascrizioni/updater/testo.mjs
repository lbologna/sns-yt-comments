// Turns transcripts into the page's format: plain text plus [position, minute] marks every 5 minutes.
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", egrave: "è", eacute: "é", agrave: "à", ograve: "ò", ugrave: "ù", igrave: "ì", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", hellip: "…", laquo: "«", raquo: "»", ndash: "–", mdash: "—" };
const unescape = s => s.replace(/&(#x?[\da-f]+|\w+);/gi, (m, e) => e[0] === "#" ? String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? m);

export function htmlToDoc(t) {
  t = t.replace(/<p style=[^>]*>\s*<a href=[^>]*>\s*Min\.\s*(\d+)\s*<\/a>.*?<\/p>/gs, "\x01$1\x02")
    .replace(/^\s*(?:<div>)?\s*Min\.\s*0\s*(<br>)?/, "\x010\x02").replace(/<br>\s*Min\.\s*0\s*<br>/g, "<br>")
    .replace(/<br>|<\/?div>|<\/?p[^>]*>/g, "\n");
  t = unescape(t.replace(/<[^>]+>/g, "")).replace(/\u00a0/g, " ").replace(/[^\S\n]+/g, " ").replace(/ *\n[\n ]*/g, "\n");
  let text = ""; const m = [];
  for (const p of t.split(/(\x01\d+\x02)/)) {
    if (p[0] === "\x01") m.push([text.length, +p.slice(1, -1)]);
    else text += !text || /\s$/.test(text) ? p.trimStart() : p;
  }
  text = text.trimEnd();
  if (!m.length || m[0][0] > 0) m.unshift([0, 0]);
  return { text, m };
}
export function segmentsToDoc(segs) {
  let text = "", next = 5; const m = [[0, 0]];
  for (const [t, s] of segs) {
    const min = Math.floor(t.split(":").reduce((a, b) => a * 60 + +b, 0) / 60);
    if (min >= next) { const k = Math.floor(min / 5) * 5; m.push([text.length, k]); next = k + 5; }
    text += s.replace(/\s+/g, " ") + " ";
  }
  return { text: text.trimEnd(), m };
}

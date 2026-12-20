// Runtime-faithful doc<->greeting matcher (proposal). Read-only. Prints names/dates/counts only.
import fs from 'node:fs'; import path from 'node:path';
const ROOT = '/home/adener/WeylandTavern/SillyTavern';
const { scenarios } = await import(`${ROOT}/public/scripts/extensions/quick-reply-ext/src/scenarios.js`);
const doc = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));          // [{year,title,sub:[[lvl,text]]}]
const fixture = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));      // timeline-data.json
const EXC = JSON.parse(process.argv[4] || '{}');                           // {titleToCard:{}, pairs:[]}
function readCard(file) { const b = fs.readFileSync(file); let i = 8;
  while (i < b.length) { const len = b.readUInt32BE(i); const type = b.toString('ascii', i + 4, i + 8);
    if (type === 'tEXt') { const d = b.subarray(i + 8, i + 8 + len); const z = d.indexOf(0);
      if (d.toString('latin1', 0, z) === 'chara') return JSON.parse(Buffer.from(d.toString('latin1', z + 1), 'base64').toString('utf8')); }
    i += 12 + len; } return null; }
const MON = { jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12 };
const DATE_RE = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/gi;
const lastDate = (s) => { const ms = [...String(s).matchAll(DATE_RE)]; const m = ms.at(-1); return m ? { month: MON[m[1].slice(0, 3).toLowerCase()], day: +m[2] } : null; };
const DATEISH = /\b(semester|winter|spring|summer|fall|break|unknown|day \d|week \d|month \d)\b/i;
const norm = (s) => String(s).normalize('NFKD').replace(/\p{M}/gu, '').replace(/\s*&\s*/g, ' and ').replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
const has = (hay, needle) => new RegExp(`(?:^| )${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?: |$)`).test(hay);
const JOIN = / and /;
// ---- cards (header dates only) ----
const dir = `${ROOT}/data/default-user/characters`; const greetings = []; const cards = [];
for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.png')).sort()) {
  const card = readCard(path.join(dir, file)); if (!card) continue;
  const name = card.data?.name ?? card.name; cards.push(name);
  const gs = [card.data?.first_mes ?? card.first_mes, ...(card.data?.alternate_greetings ?? [])];
  const recs = scenarios.get(name)?.greetings ?? [];
  gs.forEach((g, idx) => { if (/^\s*\[CS\]/.test(String(g))) return;
    const line = String(g).split('\n').filter(l => l.trim()).slice(0, 3).join(' ');
    const d = lastDate(line.match(/^[^\n]*/)[0]) ?? lastDate(line);
    const t = line.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
    const minutes = t ? ((+t[1] % 12) + (t[3].toUpperCase() === 'PM' ? 12 : 0)) * 60 + +t[2] : null;
    greetings.push({ name, idx, month: d?.month ?? null, day: d?.day ?? null, minutes, year: recs[idx]?.StartingYear || null }); });
}
const SIM = JSON.parse(process.argv[5] || '[]');
for (const x of SIM) { if (!cards.includes(x.name)) cards.push(x.name); greetings.push({ idx: 900 + greetings.length, minutes: null, year: null, ...x, sim: true }); }
const cardNorm = cards.map(c => [c, norm(c)]).sort((a, b) => b[1].length - a[1].length);
// ---- title -> card ----
function namesIn(seg) { const found = [];
  for (const [c, n] of cardNorm) if (!JOIN.test(n) && has(seg, n) && !found.some(f => has(norm(f), n))) found.push(c); return found; }
function cardFor(title) {
  if (title in (EXC.titleToCard || {})) return { card: EXC.titleToCard[title], how: 'exception' };
  const cut = title.search(/\s[-–—]\s/);
  const subj = norm(cut < 0 ? title : title.slice(0, cut)); const variant = cut < 0 ? '' : norm(title.slice(cut + 3));
  for (const seg of [subj, variant].filter(Boolean)) {
    if (JOIN.test(seg)) { const combo = cardNorm.find(([, n]) => JOIN.test(n) && n.split(' and ').every(h => has(seg, h)));
      return combo ? { card: combo[0], how: 'combined' } : { card: null, how: 'combined card not installed' }; }
    const f = namesIn(seg);
    if (f.length === 1) return { card: f[0], how: seg === subj ? 'name' : 'name after dash' };
    if (f.length > 1) return { card: null, how: 'ambiguous: ' + f.join('/') };
  }
  return { card: null, how: 'no installed card' };
}
// ---- doc records ----
const recs = doc.map((e, i) => { const sub = e.sub.map(s => s[1]); const first = sub[0] ?? '';
  const isDate = !!(lastDate(first) || DATEISH.test(first)); const d = isDate ? lastDate(first) : null;
  return { i, year: e.year, title: e.title, ...cardFor(e.title), date: d, both: /^\s*both\b/i.test(first), summary: (isDate ? sub.slice(1) : sub).join(' ') }; });
// ---- entry -> greeting ----
const match = new Map(); const phase = {}; const used = new Set();
for (const p of EXC.pairs || []) { const r = recs.find(r => r.title === p.title); const g = greetings.find(g => g.name === p.card && g.month === p.month && g.day === p.day && (p.minutes == null || g.minutes === p.minutes));
  if (r && g) { match.set(g, r); used.add(r.i); phase[r.title] = 'exception pair'; } }
const key = (c, m, d) => `${c}|${m}|${d}`; const groups = new Map();
for (const g of greetings) if (g.month && !match.has(g)) { const k = key(g.name, g.month, g.day); (groups.get(k) ?? groups.set(k, { g: [], r: [] }).get(k)).g.push(g); }
for (const r of recs) if (r.card && r.date && !used.has(r.i)) { const k = key(r.card, r.date.month, r.date.day); groups.get(k)?.r.push(r); }
for (const { g, r } of groups.values()) { g.sort((a, b) => (a.minutes ?? 0) - (b.minutes ?? 0) || a.idx - b.idx);
  if (r.length === 1 && r[0].both) { for (const x of g) match.set(x, r[0]); used.add(r[0].i); phase[r[0].title] = 'date (Both)'; continue; }
  r.forEach((x, j) => { if (g[j]) { match.set(g[j], x); used.add(x.i); phase[x.title] = r.length > 1 || g.length > 1 ? 'date, in order' : 'date'; } }); }
for (const c of cards) { const dl = greetings.filter(g => g.name === c && !g.month && !match.has(g)); const left = recs.filter(r => r.card === c && !used.has(r.i));
  if (dl.length === 1 && left.length === 1) { match.set(dl[0], left[0]); used.add(left[0].i); phase[left[0].title] = 'only dateless greeting + only leftover entry'; } }
const SEASON = { fall: [8, 9, 10, 11, 12], spring: [1, 2, 3, 4, 5], winter: [12, 1, 2], summer: [5, 6, 7, 8] };
const seasonOk = (r, g) => { const t = doc[r.i].sub[0]?.[1] ?? ''; const hit = Object.keys(SEASON).filter(k => new RegExp(`\\b${k}\\b`, 'i').test(t));
  return hit.length === 0 || hit.some(k => SEASON[k].includes(g.month)); };
for (const c of cards) { const ug = greetings.filter(g => g.name === c && !match.has(g)); const left = recs.filter(r => r.card === c && !used.has(r.i));
  if (ug.length === 1 && left.length === 1 && !left[0].date && (!ug[0].year || ug[0].year === left[0].year) && (!ug[0].month || seasonOk(left[0], ug[0]))) {
    match.set(ug[0], left[0]); used.add(left[0].i); phase[left[0].title] = 'only leftover greeting + only leftover vague-date entry'; } }
// ---- report ----
const fx = new Map(fixture.entries.map(e => [`${e.character}|${e.greeting}`, e]));
let wrong = 0; const rows = [];
for (const g of greetings) { const f = fx.get(`${g.name}|${g.idx}`); if (!f) continue; const r = match.get(g);
  const got = r ? r.title : null; const want = f.docTitle; if (got !== want) { wrong++; rows.push(`  MISMATCH ${g.name}#${g.idx}: got ${got} | fixture ${want}`); }
  if (r && g.year && r.year !== g.year) rows.push(`  YEAR conflict ${g.name}#${g.idx}: scenarios ${g.year} vs doc ${r.year}`);
  if (r && !g.year) rows.push(`  year from doc: ${g.name}#${g.idx} -> ${r.year}`);
  if (r && !g.month) rows.push(`  date from doc: ${g.name}#${g.idx} -> ${r.date ? r.date.month + '/' + r.date.day : 'fuzzy (doc order)'}`); }
const cnt = (o) => Object.entries(o.reduce((a, k) => (a[k] = (a[k] || 0) + 1, a), {})).map(([k, v]) => `${v} ${k}`).join(', ');
console.log('installed cards', cards.length, '| dated greetings', greetings.filter(g => g.month).length, '| dateless', greetings.filter(g => !g.month).map(g => `${g.name}#${g.idx}`).join(' '));
console.log('title->card:', cnt(recs.map(r => r.how.startsWith('ambiguous') ? 'ambiguous' : r.how)));
console.log('entry->greeting:', cnt(Object.values(phase)));
console.log('doc entries not matched to a greeting:', recs.filter(r => !used.has(r.i)).map(r => `${r.title} [${r.card ?? r.how}]`).join('; '));
for (const g of greetings.filter(g => g.sim)) { const r = match.get(g); console.log(`  SIM ${g.name} ${g.month ?? '-'}/${g.day ?? '-'} ${g.year ?? ''} -> ${r ? r.title + ' (' + phase[r.title] + ', year ' + (g.year || r.year) + ')' : 'no doc entry: placed by own header' + (g.year ? '' : ', year needed from scenarios.js or Not yet placed')}`); }
console.log('fixture greetings checked', fx.size, '| mismatches vs fixture', wrong); rows.forEach(r => console.log(r));

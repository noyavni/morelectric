// The daily pull of invoices, run by the assistant: takes emails that were read through the mail connector and puts their invoices in the app.
// It never touches the mailbox. The private inbox key is read from the file named in PULL_KEY_FILE and is never kept in the repository.
//   node tools/daily-pull.mjs queries                      the two Gmail searches (files, links)
//   node tools/daily-pull.mjs file <id> <index> <path>     sends one PDF attachment (index = its place among the attachments, pictures not counted)
//   node tools/daily-pull.mjs links <id> [<id>…]           downloads the invoice behind each email's link; what can't be downloaded is listed under לטיפול
// The emails themselves are taken from the session log, so long links are never retyped.
import fs from 'fs'; import os from 'os'; import path from 'path'; import vm from 'vm'; import { execFileSync } from 'child_process';
import { gmailScript, GMAIL_QUERY, NOFILE_QUERY } from '../src/gmailScript.js';
const [cmd, ...args] = process.argv.slice(2), OWN = new Set((process.env.PULL_OWN || '').toLowerCase().split(',').filter(Boolean));
if (cmd === 'queries') { console.log(`${GMAIL_QUERY}\n${NOFILE_QUERY}`); process.exit(0); }
const env = fs.readFileSync(new URL('../.env.production', import.meta.url), 'utf8'), FN = `${env.match(/https:\/\/[a-z]+\.supabase\.co/)[0]}/functions/v1/invoices-import`;
const token = fs.readFileSync(process.env.PULL_KEY_FILE, 'utf8').trim(), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pull-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const curl = a => execFileSync('curl', ['-sS', ...a], { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1e8 }).toString();
const post = b => { const f = path.join(tmp, 'body'); fs.writeFileSync(f, JSON.stringify({ token, ...b }), { mode: 0o600 }); const t = curl(['--max-time', '60', '-H', 'Content-Type: application/json', '--data-binary', `@${f}`, FN]); try { return JSON.parse(t); } catch { return { error: t.slice(0, 120) }; } };
// emails by id, from the logs of the sessions on this machine
const mails = {}, walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.jsonl') ? [path.join(d, e.name)] : []));
for (const f of walk(path.join(os.homedir(), '.claude/projects'))) for (const l of fs.readFileSync(f, 'utf8').split('\n')) {
  if (!l.includes('historyId')) continue;
  let o; try { o = JSON.parse(l); } catch { continue; }
  for (const c of [].concat(o.message?.content || [])) if (c.type === 'tool_result') try { const m = JSON.parse([].concat(c.content).map(x => x.text ?? x).join('')); if (m.id && m.sender && m.date) mails[m.id] = { plaintextBody: '', ...m };  // an email can have a file and no text } catch { /* not an email */ }
}
const box = { console, Utilities: { base64Decode: s => [...Buffer.from(s, 'base64')] }, UrlFetchApp: { fetch(u, o = {}) {
  const h = path.join(tmp, `h${n}`), b = path.join(tmp, `b${n++}`), a = ['--max-time', '25', '-D', h, '-o', b, '-w', '%{http_code}'];
  for (const [k, v] of Object.entries(o.headers || {})) if (v) a.push('-H', `${k}: ${v}`);
  for (const [k, v] of Object.entries(o.payload || {})) a.push('--data-urlencode', `${k}=${v}`);
  let code; try { code = +curl([...a, '--', u]); } catch (e) { throw new Error(String(e.stderr || e.message).slice(0, 80)); }
  const H = {}; for (const l of fs.readFileSync(h, 'utf8').split(/\r?\n/)) { const m = l.match(/^([\w-]+):\s*(.*)$/); if (m) H[m[1]] = H[m[1]] ? [].concat(H[m[1]], m[2]) : m[2]; }
  const buf = fs.existsSync(b) ? fs.readFileSync(b) : Buffer.alloc(0);
  return { getResponseCode: () => code, getAllHeaders: () => H, getContent: () => buf, getContentText: () => buf.toString('utf8') };
} } };
vm.createContext(box); vm.runInContext(gmailScript('https://none.invalid', 'none', new Date().getFullYear(), ''), box);
// who sent it first, when the email was forwarded
const about = id => {
  const m = mails[id]; if (!m) throw new Error(`${id}: the email was not read in this session`);
  const orig = OWN.has(String(m.sender).toLowerCase()) || /forwarded message|הודעה שהועברה/i.test(m.plaintextBody) ? (m.plaintextBody.match(/^[\s>*]*(?:From|מאת):[\s*]*(.+)$/m) || [])[1] : '';
  const shown = (m.addressDisplayNames || []).find(a => a.emailAddress === m.sender)?.displayName, from = orig || (shown ? `${shown} <${m.sender}>` : m.sender), subject = String(m.subject || '').replace(/^\s*(?:(?:fwd?|re)\s*:\s*)+/i, '');
  const name = String(box.nameOf_(from, subject) || from).replace(/<.*>/, '').replace(/\\/g, '').replace(/^[\s"]+|[\s"]+$/g, '').replace(/""/g, '"');
  return { m, from, subject, name };
};
const said = r => (r.saved ? 'saved' : r.duplicate ? 'already in' : r.skipped ? `skipped: ${r.skipped}` : `ERROR ${r.error}`);
if (cmd === 'file') {
  const [id, index, file] = args, { m, from, subject, name } = about(id);
  console.log(name, '|', subject, '|', said(post({ messageId: id, index: +index, from, fromName: name, subject, date: m.date, fileName: process.env.PULL_NAME || `${subject}.pdf`, data: fs.readFileSync(file).toString('base64') })));
} else if (cmd === 'links') {
  const l = args.map(id => ({ id, ...about(id) })).map(x => {
    const M = { getBody: () => x.m.plaintextBody.replace(/\[([^\]]*)\]\((https?:[^\s)]+)\)/g, '<a href="$2">$1</a>'), getPlainBody: () => x.m.plaintextBody };
    return { ...x, url: box.linkOf_(M), page: box.pageOf_(M) };
  });
  const r = post({ bills: l.map(x => ({ id: x.id, date: x.m.date.slice(0, 10), name: x.name, subject: x.subject, lost: /<[^<>\n]+\.pdf>/i.test(x.m.plaintextBody), file: (x.m.plaintextBody.match(/<([^<>\n]+\.pdf)>/i) || [])[1] || '', link: x.m.viewUrl, url: x.page })) });
  if (!r.closed) { console.log('ERROR', r.error); process.exit(1); }
  for (const x of l) {
    if (r.closed.includes(x.id)) { console.log(x.name, '| handled before'); continue; }
    const got = x.url ? box.getPdf_(x.url) : { why: 'no known link' };
    if (!got.files) { console.log(x.name, '|', x.subject, '| stays in לטיפול:', got.why); continue; }
    got.files.forEach((b, i) => console.log(x.name, '|', x.subject, '|', said(post({ messageId: x.id, index: 90 + i, from: x.from, fromName: x.name, subject: x.subject, date: x.m.date, kind: 'expense', fileName: `${x.subject.replace(/[^\wא-ת -]+/g, ' ').trim().slice(0, 80)}${i ? ` ${i + 1}` : ''}.pdf`, data: Buffer.from(b).toString('base64') }))));
  }
} else console.log('queries | file | links');

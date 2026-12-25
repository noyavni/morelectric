// Does a store's product fit an invoice item? "exact": the same catalogue number or model; "similar": the same kind of
// product with the same ratings (another brand, shown as a substitute); "": not the same thing.
const up = (s: string) => String(s || '').toUpperCase().replace(/[×*]/g, 'X').replace(/[״”“]/g, '"').replace(/[׳’`]/g, "'");
const squeeze = (s: string) => up(s).replace(/[\s\-./]/g, '');
// the code itself, not a part of a longer number
export const hasCode = (s: string, code: string) => {
  const c = squeeze(code); if (c.length < 5) return false;
  return up(s).split(/[\s,;()|:"']+/).some(w => { const k = squeeze(w), i = k.indexOf(c); return i >= 0 && !/\d/.test(k[i - 1] || '') && !/\d/.test(k[i + c.length] || ''); });
};

const KINDS: [string, RegExp][] = [
  ['rcd', /פחת/], ['breaker', /מאמ"?ת|ממ"?ט|מא"?ז|חצי[\s-]*אוט|אוטומט|MCB/], ['contactor', /מגען|קונטקטור/], ['cable', /כבל|NYY|N2XY|XLPE/], ['wire', /חוט|מוליך/],
  ['socket', /שקע|בית תקע/], ['switch', /מפסק|מתג/], ['box', /קופס|תיבת|תיבה/], ['panel', /ארון|לוח/], ['pipe', /צינור|מריכף/], ['duct', /תעלה|תעלת/],
  ['lamp', /נורה|נורת|מנורה|גוף תאורה|ספוט|LED|לד /], ['terminal', /מהדק|סופית|נעל כבל/],
];
export const kindOf = (s: string) => KINDS.find(([, re]) => re.test(up(s)))?.[0] || '';

export function specsOf(text: string) {
  let s = ' ' + up(text) + ' ';
  const kind = kindOf(s), o: Record<string, string> = {};
  const take = (re: RegExp, f: (m: RegExpMatchArray) => void) => { const m = s.match(re); if (m) { f(m); s = s.replace(m[0], ' '); } };
  take(/(\d+(?:\.\d+)?)\s*KA(?![A-Z])/, m => { o.ka = m[1]; });
  take(/(\d+)\s*MA(?![A-Z])/, m => { o.ma = m[1]; });
  if (kind === 'breaker' || kind === 'rcd' || kind === 'contactor') {
    if (/\+\s*(?:N|0)(?![A-Z\d])/.test(s)) o.n = '1';
    take(/(?<![\dA-Z.])([1-4])\s*([BCD])\s*(\d{1,3})\s*A?(?![A-Z\d])/, m => { o.poles = m[1]; o.curve = m[2]; o.amps = m[3]; });                  // 1C16A
    if (!o.amps) take(/(?<![\dA-Z.])([1-4])\s*X\s*(\d{1,3})\s*A?\s*([BCD])?(?![A-Z\d])/, m => { o.poles = m[1]; o.amps = m[2]; if (m[3]) o.curve = m[3]; });  // 1X16A, 1X16C
    if (!o.amps) take(/(?<![\dA-Z])([BCD])\s?(\d{1,3})\s*A?(?![A-Z\d])/, m => { o.curve = m[1]; o.amps = m[2]; });                            // C16
    if (!o.amps) take(/(?<![\dA-Z.])(\d{1,3})\s*A(?![A-Z\d])/, m => { o.amps = m[1]; });
    if (!o.poles) { const p = s.match(/(?<![\dA-Z])([1-4])\s*P(?![A-Z\d])/); if (p) o.poles = p[1]; else if (/חד[\s-]*פאזי/.test(s)) o.poles = '1'; else if (/תלת[\s-]*פאזי/.test(s)) o.poles = '3'; }
    if (!o.curve) { const c = s.match(/(?<![A-Z\d])([BCD])(?![A-Z\d])/); if (c) o.curve = c[1]; }
  } else {
    take(/(?<![\dA-Z.])(\d+(?:\.\d+)?)\s*X\s*(\d+(?:\.\d+)?)(?:\s*X\s*(\d+(?:\.\d+)?))?/, m => { o.size = m.slice(1).filter(Boolean).map(Number).join('x'); });
    take(/(?<![\dA-Z.])(\d+(?:\.\d+)?)\s*(?:W|וואט)(?![A-Z])/, m => { o.watt = m[1]; });
    take(/(?<![\dA-Z.])(\d{1,3})\s*A(?![A-Z\d])/, m => { o.amps = m[1]; });
    take(/(?<![\dA-Z.])(\d+(?:\.\d+)?)\s*(?:מ"מ|ממ|MM)/, m => { o.mm = m[1]; });
  }
  return { kind, o };
}

// model names written in a description (SH201, IC60N): letters and digits together, that aren't a rating
export const modelsOf = (s: string) => [...new Set(up(s).split(/[\s,;()|"'/]+/).filter(w => /^[A-Z]{1,4}\d{2,}[A-Z0-9]*$/.test(w) && !/^[BCD]\d{1,3}A?$/.test(w) && !/^IP\d\d$/.test(w)))];
const words = (s: string) => new Set(up(s).split(/[^A-Zא-ת0-9.]+/).filter(w => w.length > 2 && !/^\d/.test(w)));

// No ratings to compare (a tool, an accessory): nearly all of the name's words, and every number in it, must be in the title.
function byWords(desc: string, title: string): 'similar' | '' {
  const clean = nameOf(desc), a = [...words(clean)], b = words(title), hit = a.filter(x => b.has(x) || b.has('ה' + x)).length;
  const nums = (s: string): string[] => up(s).match(/\d+(?:\.\d+)?/g) || [], have = new Set(nums(title));
  return a.length >= 2 && hit >= 2 && hit / a.length >= 0.6 && nums(clean).every(n => have.has(n)) ? 'similar' : '';
}

// The product's name as written on the invoice, without catalogue numbers and signs.
export const nameOf = (desc: string) => String(desc || '').split(/[\s*;|]+/).filter(w => w && !/\d{5,}/.test(w) && !/^[-–.,:/\\]+$/.test(w)).join(' ').trim();
// The same product in the words stores use: "ממ"ט 1C16A 6KA" → "חצי אוטומט 1X16A C 6KA".
export function storeName(desc: string) {
  const { kind, o } = specsOf(desc);
  if ((kind !== 'breaker' && kind !== 'rcd') || !o.amps) return '';
  return [kind === 'rcd' ? 'ממסר פחת' : 'חצי אוטומט', `${o.poles || '1'}X${o.amps}A`, o.curve || '', o.ka ? `${o.ka}KA` : '', o.ma ? `${o.ma}mA` : '', o.n ? '+N' : ''].filter(Boolean).join(' ');
}

export function fits(item: { codes: string[]; desc: string }, p: { title: string; text?: string }): 'exact' | 'similar' | '' {
  if (/לבחירה/.test(p.title)) return '';                       // a page of many variants: its price isn't this item's
  if (item.codes.some(c => hasCode(p.title, c))) return 'exact';
  const a = specsOf(item.desc), b = specsOf(p.title);
  const clash = Object.keys(a.o).some(k => b.o[k] && a.o[k] !== b.o[k]) || !!(a.kind && b.kind && a.kind !== b.kind);
  if (!clash && item.codes.some(c => hasCode(p.text || '', c))) return 'exact';  // the page's text may mention other items too
  if (!a.kind) return byWords(item.desc, p.title);
  if (!a.kind || a.kind !== b.kind || (a.o.n || '') !== (b.o.n || '')) return '';
  const main = ['amps', 'size', 'watt', 'mm'].filter(k => a.o[k]);
  if (!main.length) return byWords(item.desc, p.title);
  if (main.some(k => a.o[k] !== b.o[k])) return '';
  for (const k of ['poles', 'curve', 'ka', 'ma']) if (a.o[k] && b.o[k] && a.o[k] !== b.o[k]) return '';
  { const all = `${p.title} ${p.text || ''}`; if (modelsOf(item.desc).some(m => hasCode(all, m) || up(all).split(/\s+/).includes(m))) return 'exact'; }
  if (a.kind !== 'breaker' && a.kind !== 'rcd') { const w = words(p.title); if (![...words(item.desc)].some(x => w.has(x))) return ''; }
  return 'similar';
}

// Which of the three agree with the store's product: the name (kind and ratings), the model, the catalogue number.
export function agrees(item: { codes: string[]; desc: string }, p: { title: string; text?: string }): string[] {
  const all = `${p.title} ${p.text || ''}`, out: string[] = [];
  if (fits({ codes: [], desc: item.desc }, { title: p.title })) out.push('שם');
  if (modelsOf(item.desc).some(m => hasCode(all, m) || up(all).split(/\s+/).includes(m))) out.push('דגם');
  if (item.codes.some(c => hasCode(all, c))) out.push('מק"ט');
  return out;
}

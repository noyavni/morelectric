// Store prices for comparing a supplier's invoice. "find": looks for the item's page in one store through an outside
// search engine, then reads the page. "page": reads a product page the owner pasted or that was found before.
// A price is returned only when it is above 0 and the page says whether it includes VAT (no "call for price", no guessing).
// Nothing is saved here: the app shows the results and saves them under the owner's account.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { agrees, fits, modelsOf, nameOf, storeName } from './match.ts';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

const UA = 'Mozilla/5.0 (compatible; MOR-price-check/1.0; one owner comparing their own supplier invoice)';
const key = (s: string) => String(s || '').toUpperCase().replace(/[\s\-./]/g, '');
type Hit = { store: string; domain: string; title: string; price: number; vat: 'incl' | 'excl'; url: string; via: string; ids?: string };
type Miss = { store: string; domain: string; why: string };

// The site's robots.txt rules for every robot (User-agent: *): a path it disallows is not visited.
const robotsCache = new Map<string, string[]>();
async function rulesOf(host: string): Promise<string[]> {
  if (robotsCache.has(host)) return robotsCache.get(host)!;
  const out: string[] = [];
  try {
    const r = await fetch(`https://${host}/robots.txt`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(5000) });
    if (r.ok) {
      let mine = false, inGroup = false;
      for (const raw of (await r.text()).split(/\r?\n/)) {
        const line = raw.replace(/#.*/, '').trim(), [k, ...v] = line.split(':'), val = v.join(':').trim();
        if (/^user-agent$/i.test(k)) { if (!inGroup) mine = false; inGroup = true; if (val === '*') mine = true; continue; }
        inGroup = false;
        if (mine && /^disallow$/i.test(k) && val) out.push(val);
      }
    }
  } catch { /* no robots.txt: nothing is disallowed */ }
  robotsCache.set(host, out); return out;
}
async function allowed(url: string) {
  const u = new URL(url), path = u.pathname + u.search;
  return !(await rulesOf(u.hostname)).some(rule => {
    const re = new RegExp('^' + rule.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
    return re.test(path);
  });
}

// what was tried, for the report the app shows when a store gave no price
let trace: { u: string; s: string }[] = [];
const note = (u: string, s: string) => { if (trace.length < 40) trace.push({ u: u.replace(/^https:\/\/(www\.)?/, ''), s }); };
async function get(url: string, ms = 9000): Promise<Response | null> {
  if (!(await allowed(url))) { note(url, 'חסום ב-robots.txt'); return null; }
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept': 'text/html,application/json;q=0.9,*/*;q=0.8', 'Accept-Language': 'he-IL,he;q=0.9' }, redirect: 'follow', signal: AbortSignal.timeout(ms) });
    note(url, `${r.status} ${(r.headers.get('content-type') || '').split(';')[0]}${r.redirected ? ' → ' + r.url.replace(/^https:\/\/(www\.)?/, '') : ''}`);
    return r;
  } catch (e) { note(url, `נכשל: ${String((e as Error)?.name || e).slice(0, 40)}`); return null; }
}
const text = async (r: Response | null) => (r && r.ok ? (await r.text()).slice(0, 1_500_000) : '');
const strip = (h: string) => h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&quot;|&#34;/g, '"').replace(/&amp;/g, '&').replace(/&#8362;|&#x20aa;/gi, '₪').replace(/\s+/g, ' ');

// Whether the shown price includes VAT, from the words near it on the page (or the whole page when it says it once).
const INCL = /כולל(?:ים|ת)?\s*(?:את\s*)?ה?מע["״”“„'׳’]{0,2}מ|כולל\s*מס|מחיר(?:ים)?\s*כוללי?ם?\s*מע|incl(?:uding|\.)?\s*VAT|VAT\s*incl/i;
const EXCL = /לא\s*כולל(?:ים|ת)?\s*(?:את\s*)?ה?מע["״”“„'׳’]{0,2}מ|ללא\s*מע["״”“„'׳’]{0,2}מ|לפני\s*מע["״”“„'׳’]{0,2}מ|\+\s*מע["״”“„'׳’]{0,2}מ|בתוספת\s*מע["״”“„'׳’]{0,2}מ|excl(?:uding|\.)?\s*VAT|\+\s*VAT|before\s*VAT/i;
function vatOf(page: string, near?: string): 'incl' | 'excl' | '' {
  for (const t of [near || '', page]) {
    const e = EXCL.test(t), i = INCL.test(t.replace(new RegExp(EXCL.source, 'gi'), ' '));
    if (e && !i) return 'excl';
    if (i && !e) return 'incl';
    if (t === near && (e || i)) return '';  // both next to the price: unclear
  }
  return '';
}
const money = (s: unknown) => { const n = Number(String(s ?? '').replace(/[^\d.]/g, '')); return n > 0 && n < 1e6 ? Math.round(n * 100) / 100 : 0; };
const hasSku = (s: string, sku: string) => key(s).includes(sku) && sku.length >= 4;
const hidden = /התחבר(?:ו)?\s*(?:לצפייה|כדי לראות)\s*ב?מחיר|צרו?\s*קשר\s*לקבלת\s*מחיר|מחיר\s*לפי\s*בקשה|call\s*for\s*price/i;

// The product page: JSON-LD Product offers first, then the shop's price markup.
async function readProduct(url: string, sku: string, d: { store: string; domain: string }, via: string, skuKnown = false): Promise<Hit | null> {
  const html = await text(await get(url));
  if (!html) return null;
  const plain = strip(html);
  if (!skuKnown && !hasSku(plain, sku) && !hasSku(html, sku)) return null;
  if (hidden.test(plain)) return null;
  let title = (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/<[^>]+>/g, '').trim();
  let price = 0, vatLd: 'incl' | 'excl' | '' = '';
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const all = [JSON.parse(m[1])].flat().flatMap((x: any) => x?.['@graph'] || [x]);
      for (const p of all) {
        if (!/Product/i.test(String(p?.['@type']))) continue;
        const offers = [p.offers].flat().filter(Boolean).flatMap((o: any) => o?.offers || [o]);
        const o = offers.find((o: any) => money(o?.price ?? o?.lowPrice) && (!o?.priceCurrency || /ILS|NIS/i.test(o.priceCurrency)));
        if (!o || (o.lowPrice && o.highPrice && o.lowPrice !== o.highPrice)) continue;  // a range is not a price
        price = money(o.price ?? o.lowPrice); title = p.name || title;
        const inc = o.priceSpecification?.valueAddedTaxIncluded ?? o.valueAddedTaxIncluded;
        if (inc === true || inc === 'true') vatLd = 'incl'; else if (inc === false || inc === 'false') vatLd = 'excl';
        break;
      }
    } catch { /* not JSON */ }
    if (price) break;
  }
  // Magento: the final price, and its "including / excluding tax" boxes when the shop shows them
  let vatMg: 'incl' | 'excl' | '' = '';
  {
    const inc = html.match(/price-including-tax[^>]*>[\s\S]{0,300}?data-price-amount=["']([\d.]+)/i), exc = html.match(/price-excluding-tax[^>]*>[\s\S]{0,300}?data-price-amount=["']([\d.]+)/i);
    if (inc && money(inc[1])) { price = money(inc[1]); vatMg = 'incl'; }
    else if (exc && money(exc[1])) { price = money(exc[1]); vatMg = 'excl'; }
    else if (!price) { const f = html.match(/data-price-type=["']finalPrice["'][^>]*data-price-amount=["']([\d.]+)|data-price-amount=["']([\d.]+)["'][^>]*data-price-type=["']finalPrice/i); if (f) price = money(f[1] || f[2]); }
  }
  if (!price) {  // shop markup: WooCommerce / Magento / meta tags
    const m = html.match(/<meta[^>]+(?:itemprop|property)=["'](?:price|product:price:amount)["'][^>]+content=["']([\d.,]+)/i)
      || html.match(/class=["'][^"']*(?:woocommerce-Price-amount|price-final|product-price|price)[^"']*["'][^>]*>[\s\S]{0,120}?([\d,]+\.\d{2})/i);
    price = money(m?.[1]);
  }
  if (!price) return null;
  // the words right around the price decide VAT; else structured data; else a single statement on the page
  const at = plain.search(new RegExp(String(price.toFixed(2)).replace('.', '\\.') + '|' + price.toLocaleString('en-US', { minimumFractionDigits: 2 }).replace(/[.,]/g, '\\$&')));
  const near = at >= 0 ? plain.slice(Math.max(0, at - 90), at + 120) : '';
  const vat = vatMg || vatOf('', near) || vatLd || vatOf(plain);
  if (!vat) return null;
  // the catalogue numbers and models the page itself states, for cross-checking with the invoice
  const ids = [...html.matchAll(/itemprop=["']sku["'][^>]*?(?:content=["']([^"']+)["']|>\s*([^<]+)<)/gi)].map(m => m[1] || m[2])
    .concat([...plain.matchAll(/(?:מק["״”“'׳’]{0,2}ט|דגם|SKU|MODEL)(?:\s*(?:יצרן|ספק|מוצר))?\s*[:\-–]?\s*([A-Z0-9][A-Z0-9\-./]{3,30})/gi)].slice(0, 6).map(m => m[1])).join(' ').slice(0, 300);
  return { ...d, title: title.slice(0, 160), price, vat, url, via, ids };
}

// Finding the item's page through an outside search engine (Tavily, free monthly quota; key in the TAVILY_API_KEY secret):
// by the product's name (also in the store's words), the model and the catalogue number; then the three are cross-checked on the page. The store's own search is not used; only the product page is opened,
// and only if the store's rules allow it. The search engine gets the item's number and description, nothing else.
type Found = Hit & { match: 'exact' | 'similar'; by: string[] };
async function webFind(d: { store: string; domain: string }, codes: string[], desc: string): Promise<Found | Miss> {
  const apiKey = Deno.env.get('TAVILY_API_KEY');
  if (!apiKey) return { ...d, why: 'צריך להגדיר את מפתח החיפוש החינמי (TAVILY_API_KEY) ב-Supabase' };
  const host = d.domain.replace(/^www\./, '');
  const queries = [...new Set([nameOf(desc), codes[codes.length > 1 ? 1 : 0], modelsOf(desc)[0], storeName(desc)].filter(q => q && q.length >= 4))];
  let similar: Found | null = null, priceless = false, pages = 0;
  const seen = new Set<string>();
  for (const query of queries) {
    let list: any[] = [];
    try {
      const r = await fetch('https://api.tavily.com/search', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ query, search_depth: 'basic', max_results: 10, include_domains: [host] }), signal: AbortSignal.timeout(15000) });
      note(`חיפוש: ${query}`, String(r.status));
      if (r.status === 401 || r.status === 403) return { ...d, why: 'מפתח החיפוש לא תקין' };
      if (r.status === 429 || r.status === 432 || r.status === 433) return similar || { ...d, why: 'נגמרה מכסת החיפוש החינמית, אפשר לנסות שוב מאוחר יותר' };
      if (!r.ok) continue;
      list = (await r.json())?.results || [];
      for (const x of list.slice(0, 5)) note(`· ${String(x.title || x.url).slice(0, 70)}`, fits({ codes, desc }, { title: String(x.title || ''), text: String(x.content || '') }) || 'לא מתאים');
    } catch (e) { note(`חיפוש: ${query}`, String((e as Error)?.name || e).slice(0, 40)); continue; }
    const cand = list.flatMap(x => {
      let u: URL; try { u = new URL(x.url); } catch { return []; }
      if (u.protocol !== 'https:' || u.hostname.replace(/^www\./, '') !== host) return [];
      u.search = ''; u.hash = '';
      if (seen.has(u.href)) return [];
      seen.add(u.href);
      const match = fits({ codes, desc }, { title: String(x.title || ''), text: String(x.content || '') });
      return match ? [{ url: u.href, match }] : [];
    }).sort((a, b) => Number(b.match === 'exact') - Number(a.match === 'exact'));
    for (const c of cand.slice(0, 3)) {
      if (pages >= 6) break;
      pages++;
      const h = await readProduct(c.url, codes[0] || 'X', d, 'web', true);
      if (!h) { priceless = true; continue; }
      // the page's own title, number and model decide, not the search engine's words
      const page = { title: h.title, text: h.ids }, match = fits({ codes, desc }, page), by = agrees({ codes, desc }, page);
      note(`· ${h.title.slice(0, 60)}`, `${match || 'לא מתאים'}: ${by.join(', ') || '-'}`);
      if (match === 'exact') return { ...h, match, by };
      if (match === 'similar' && (!similar || by.length > similar.by.length)) similar = { ...h, match, by };
    }
  }
  return similar || { ...d, why: priceless ? 'נמצא דף מתאים, אבל בלי מחיר עם מע"מ ברור' : 'לא נמצא מוצר זהה או תחליף מתאים' };
}

const okDomain = (s: string) => /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(s) && !/^(localhost|.*\.local|.*\.internal)$/i.test(s) && !/^\d+\.\d+\.\d+\.\d+$/.test(s);

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: { user } } = await db.auth.getUser(token);
  if (!user) return json({ error: 'צריך להיות מחובר' }, 401);
  const body = await req.json().catch(() => ({}));
  // A product page the owner found in the store's own search and pasted: read its price and VAT (product pages are open
  // to tools in the store's rules; searching may not be). The address must be on the store's own site.
  if (body.action === 'page') {
    let u: URL;
    try { u = new URL(String(body.url || '')); } catch { return json({ error: 'זה לא קישור תקין' }, 400); }
    const domain = String(body.domain || '').toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (u.protocol !== 'https:' || !okDomain(u.hostname) || !okDomain(domain) || u.hostname.replace(/^www\./, '') !== domain.replace(/^www\./, ''))
      return json({ error: 'הקישור לא מהאתר של החנות' }, 400);
    u.search = ''; u.hash = '';  // the page itself, without the tracking part after "?"
    trace = [];
    const h = await readProduct(u.href, key(body.sku || 'X'), { store: String(body.store || '').slice(0, 60), domain }, 'link', true);
    if (h) return json({ found: h });
    const blocked = trace.some(t => /robots/.test(t.s)), status = trace[0]?.s || '';
    return json({ error: blocked ? 'החנות לא מאפשרת לקרוא את הדף הזה אוטומטית'
      : /^200/.test(status) ? 'לא מצאתי בדף מחיר שכתוב לידו אם הוא כולל מע"מ' : `הדף לא נפתח (${status || 'אין תשובה'})`, trace }, 422);
  }
  if (body.action === 'find') {
    const codes = (Array.isArray(body.codes) ? body.codes : []).map((c: unknown) => key(String(c)).slice(0, 40)).filter((c: string) => c.length >= 4).slice(0, 4);
    const domain = String(body.domain || '').toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''), desc = String(body.desc || '').slice(0, 120);
    if (!okDomain(domain) || (!codes.length && desc.length < 4)) return json({ error: 'חסרים פרטים לחיפוש' }, 400);
    trace = [];
    const r = await webFind({ store: String(body.store || '').slice(0, 60), domain }, codes, desc);
    return json('price' in r ? { found: r } : { missed: { ...r, trace } });
  }
  return json({ error: 'צריך לרענן את האפליקציה' }, 400);
});

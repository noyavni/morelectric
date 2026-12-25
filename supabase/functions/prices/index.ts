// Store prices by catalogue number (מק"ט), for comparing a supplier's invoice.
// For each store the function tries the common shop systems in turn: the WooCommerce Store API, Shopify's search,
// and the shop's own search page, then reads the product page's structured data (JSON-LD) and its text.
// A price is returned only when the item number appears on the product exactly, the price is above 0, and the page says
// whether it includes VAT. Anything uncertain is left out (no "call for price", no "from", no guessing about VAT).
// Nothing is saved here: the app shows the results and saves them under the owner's account.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { fits, modelsOf } from './match.ts';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

const UA = 'Mozilla/5.0 (compatible; MOR-price-check/1.0; one owner comparing their own supplier invoice)';
const key = (s: string) => String(s || '').toUpperCase().replace(/[\s\-./]/g, '');
type Hit = { store: string; domain: string; title: string; price: number; vat: 'incl' | 'excl'; url: string; via: string };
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
const INCL = /כולל(?:ים|ת)?\s*(?:את\s*)?ה?מע["״'׳]?מ|כולל\s*מס|מחיר(?:ים)?\s*כוללי?ם?\s*מע|incl(?:uding|\.)?\s*VAT|VAT\s*incl/i;
const EXCL = /לא\s*כולל(?:ים|ת)?\s*(?:את\s*)?ה?מע["״'׳]?מ|ללא\s*מע["״'׳]?מ|לפני\s*מע["״'׳]?מ|\+\s*מע["״'׳]?מ|בתוספת\s*מע["״'׳]?מ|excl(?:uding|\.)?\s*VAT|\+\s*VAT|before\s*VAT/i;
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
  return { ...d, title: title.slice(0, 160), price, vat, url, via };
}

async function searchStore(d: { store: string; domain: string }, sku: string, desc: string): Promise<Hit | Miss> {
  const base = `https://${d.domain}`, q = encodeURIComponent(sku);
  // 1. WooCommerce Store API (JSON, has the SKU field)
  for (const path of [`/wp-json/wc/store/v1/products?search=${q}&per_page=5`, `/wp-json/wc/store/products?search=${q}&per_page=5`]) {
    const r = await get(base + path);
    if (!r?.ok || !/json/.test(r.headers.get('content-type') || '')) continue;
    const list = await r.json().catch(() => null);
    if (!Array.isArray(list)) continue;
    const p = list.find((p: any) => key(p.sku) === sku) || list.find((p: any) => hasSku(`${p.sku} ${p.name}`, sku));
    if (!p) return { ...d, why: 'לא נמצא באתר' };
    // the Store API shows the price as the shop displays it: the product page says whether that includes VAT
    const same = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, '') === d.domain.replace(/^www\./, ''); } catch { return false; } };
    const viaPage = p.permalink && same(p.permalink) ? await readProduct(p.permalink, sku, d, 'woocommerce') : null;
    if (viaPage) return viaPage;
    return { ...d, why: 'לא כתוב באתר אם המחיר כולל מע"מ' };
  }
  // 2. Shopify search
  {
    const r = await get(`${base}/search/suggest.json?q=${q}&resources[type]=product&resources[limit]=5`);
    if (r?.ok && /json/.test(r.headers.get('content-type') || '')) {
      const j = await r.json().catch(() => null), list = j?.resources?.results?.products || [];
      for (const p of list.slice(0, 3)) { const h = await readProduct(new URL(p.url, base).href, sku, d, 'shopify'); if (h) return h; }
      if (j?.resources) return { ...d, why: list.length ? 'לא נמצא מחיר ברור' : 'לא נמצא באתר' };
    }
  }
  // 3. Magento: the store code and the search form's address come from the home page (e.g. /b2c/catalogsearch/result/)
  const home = await text(await get(base + '/'));
  const action = home.match(/<form[^>]+action=["']([^"']*catalogsearch\/result[^"']*)["']/i)?.[1];
  const magento = !!action || /Magento|mage\/|requirejs-config|data-mage-init/i.test(home);
  if (magento) {
    const searchUrl = action ? new URL(action, base) : new URL('/catalogsearch/result/', base);
    const prefix = searchUrl.pathname.replace(/catalogsearch\/result\/?$/, '');  // e.g. /b2c/
    const code = prefix.replace(/\//g, '');
    const gq = `{products(search:${JSON.stringify(sku)},pageSize:5){items{sku name url_key url_suffix}}}`;
    for (const gpath of [`${prefix}graphql`, '/graphql']) {
      const r = await get(`${base}${gpath}?query=${encodeURIComponent(gq)}`);
      if (!r?.ok || !/json/.test(r.headers.get('content-type') || '')) continue;
      const items = (await r.json().catch(() => null))?.data?.products?.items;
      if (!Array.isArray(items)) continue;
      const exact = items.find((p: any) => key(p.sku) === sku), p = exact || items.find((p: any) => hasSku(`${p.sku} ${p.name}`, sku));
      if (!p) break;  // the shop answered: try its search page too (another number field may hold it)
      for (const u of [`${base}${prefix}${p.url_key}${p.url_suffix ?? '.html'}`, `${base}/${p.url_key}${p.url_suffix ?? '.html'}`]) {
        const h = await readProduct(u, sku, d, 'magento', !!exact); if (h) return h;
      }
      return { ...d, why: 'נמצא באתר, אבל לא כתוב בו אם המחיר כולל מע"מ' };
    }
    if (code) note(`${d.domain}`, `Magento, קוד חנות ${code}`);
  }
  // 4. the shop's search page: product links from the results, then each product page
  const formPath = action ? new URL(action, base).pathname + `?q=${q}` : '';
  for (const path of [...(formPath ? [formPath] : []), `/?s=${q}&post_type=product`, `/search?q=${q}`, `/catalogsearch/result/?q=${q}`, `/search/?q=${q}`, `/?s=${q}`]) {
    const r = await get(base + path), html = await text(r);
    if (!html) continue;
    if (r?.url && new URL(r.url).pathname !== new URL(base + path).pathname && hasSku(html, sku)) {  // redirected straight to the product
      const h = await readProduct(r.url, sku, d, 'search'); if (h) return h;
    }
    const links = [...new Set([...html.matchAll(/href=["']([^"'#]+)["']/gi)].map(m => m[1])
      .filter(u => /\/(product|products|item|p|catalog|shop)\/|[?&](product|p|id)=|\.html(?:\?|$)/i.test(u) && !/catalogsearch|\/customer\/|\/checkout\/|\/cms\//i.test(u)).map(u => { try { return new URL(u, base).href; } catch { return ''; } })
      .filter(u => u && new URL(u).hostname.replace(/^www\./, '') === d.domain.replace(/^www\./, '')))];
    // links whose text or address carries the item number come first
    links.sort((a, b) => Number(hasSku(b, sku)) - Number(hasSku(a, sku)));
    for (const u of links.slice(0, 4)) { const h = await readProduct(u, sku, d, 'search'); if (h) return h; }
    if (links.length) return { ...d, why: 'לא נמצא מוצר עם המק"ט הזה ומחיר ברור' };
  }
  const r = await rulesOf(d.domain);
  const blocked = r.some(x => x === '/') || trace.filter(t => /robots/.test(t.s)).length >= 3;
  return { ...d, why: blocked ? 'החנות לא מאפשרת חיפוש אוטומטי: מחפשים בעצמכם ומדביקים קישור למוצר' : 'לא זמין לבדיקה (לא הצלחתי לחפש באתר)' };
}

// Finding the item's page through an outside search engine (Tavily, free monthly quota; key in the TAVILY_API_KEY secret):
// by catalogue number, then by model, then by name. The store's own search is not used; only the product page is opened,
// and only if the store's rules allow it. The search engine gets the item's number and description, nothing else.
type Found = Hit & { match: 'exact' | 'similar' };
async function webFind(d: { store: string; domain: string }, codes: string[], desc: string): Promise<Found | Miss> {
  const apiKey = Deno.env.get('TAVILY_API_KEY');
  if (!apiKey) return { ...d, why: 'צריך להגדיר את מפתח החיפוש החינמי (TAVILY_API_KEY) ב-Supabase' };
  const host = d.domain.replace(/^www\./, ''), name = desc.replace(/\s+/g, ' ').trim(), models = modelsOf(desc);
  const queries = [...new Set([codes[codes.length > 1 ? 1 : 0], models[0] ? `${models[0]} ${name}` : '', name].filter(q => q && q.length >= 4))].slice(0, 3);
  let similar: Found | null = null, priceless = false;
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
      if (c.match === 'similar' && similar) continue;
      const h = await readProduct(c.url, codes[0] || 'X', d, 'web', true);
      if (!h) { priceless = true; continue; }
      const match = fits({ codes, desc }, { title: h.title }) || (c.match === 'exact' ? 'exact' : '');  // the page's own title decides
      if (match === 'exact') return { ...h, match };
      if (match === 'similar') similar = { ...h, match };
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
  const sku = key(body.sku), desc = String(body.desc || '').slice(0, 120);
  const stores = (Array.isArray(body.stores) ? body.stores : []).slice(0, 8)
    .map((s: any) => ({ store: String(s?.[0] || s?.store || '').slice(0, 60), domain: String(s?.[1] || s?.domain || '').toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '') }))
    .filter((s: any) => s.store && okDomain(s.domain));
  if (sku.length < 4) return json({ error: 'צריך מק"ט של 4 תווים לפחות' }, 400);
  if (!stores.length) return json({ error: 'אין חנויות לחיפוש' }, 400);
  // one store at a time, so each store's report holds only its own addresses
  const res: any[] = [];
  for (const d of stores) {
    trace = [];
    const r: any = await searchStore(d, sku, desc).catch(() => ({ ...d, why: 'שגיאה בחיפוש' }));
    if (!('price' in r)) r.trace = trace;
    res.push(r);
  }
  return json({ sku, found: res.filter((r: any) => 'price' in r), missed: res.filter((r: any) => !('price' in r)) });
});

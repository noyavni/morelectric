import { useEffect, useState } from 'react';
import * as store from './store.js';
import { useToast } from './components.jsx';

// The picture of an item in the price list, in this order: the owner's own photo, the maker's picture (matched by catalogue
// number), or a drawing of the kind of item. A maker's picture is loaded from the maker's own site.
const HG = 'https://assets.hager.com/step-content/P/', GE3 = 'https://abb-empower-ecatalog-prod.s3.amazonaws.com/sys-master/ecimages/h5f/ha7/8800357187614/Images_Original_Product%20Image/7729s_1gepo_400Wx400H.jpg';
const hg = (id, n) => `${HG}${id}/09/std.lang.all/${n}.webp`;
// number → [picture, true when it is this very item; false when it is the same series in another size]
const MAKERS = {
  ESC125: [hg('HA_16203353', 'ESC125'), true], ESC225: [hg('HA_16203359', 'ESC225'), true], SBN332: [hg('HA_16159451', 'SBN332'), true],
  VF112P: [hg('HA_39285511', 'VF112PF3'), false], VF212P: [hg('HA_39285810', 'VF212PF3'), false], VF318P: [hg('HA_39286071', 'VF318PF3'), false], VB418L: [hg('HA_16279240', 'VB418B'), false],
  674653: [GE3, false], 674654: [GE3, false], 674655: [GE3, false], 674656: [GE3, false], 674657: [GE3, false],
  72540640100: ['https://adaplast.co.il/wp-content/uploads/2023/07/%D7%9C%D7%95%D7%97-72-AH.png', true],
};
// the shop puts up to two small letters before the maker's number
const bare = sku => String(sku || '').replace(/^[a-z]{1,2}(?=[A-Z0-9])/, '');
export const makerOf = sku => MAKERS[bare(sku)] || null;

const P = {  // 48×48 line drawings
  cable: 'M6 34c8 0 8-20 18-20s10 20 18 20M6 39c10 0 10-20 18-20s8 20 18 20', wire: 'M24 8a16 16 0 100 32 16 16 0 000-32zM24 15a9 9 0 100 18 9 9 0 000-18zM40 24v14',
  pipe: 'M8 18h32v12H8zM14 18v12M20 18v12M26 18v12M32 18v12', join: 'M6 19h12v10H6zM30 19h12v10H30zM17 15h14v18H17z', box: 'M9 9h30v30H9zM15 15h18v18H15zM12 12h.1M36 12h.1M12 36h.1M36 36h.1',
  board: 'M9 6h30v36H9zM14 13h20v7H14zM14 26h20v7H14zM19 13v7M24 13v7M29 13v7M19 26v7M24 26v7M29 26v7', breaker: 'M15 5h18v38H15zM15 14h18M15 34h18M21 19h6v10h-6zM24 9.500h.1M24 38.500h.1',
  contactor: 'M12 6h24v36H12zM12 15h24M12 33h24M18 10.500h.1M24 10.500h.1M30 10.500h.1M18 37.500h.1M24 37.500h.1M30 37.500h.1M19 21h10v6H19z', socket: 'M8 8h32v32H8zM24 14a10 10 0 100 20 10 10 0 000-20zM20 22v4M28 22v4M24 28v2',
  sw: 'M8 8h32v32H8zM16 14h16v20H16zM16 24h16', frame: 'M6 12h36v24H6zM13 18h22v12H13z', lamp: 'M24 6a12 12 0 00-6 22v5h12v-5a12 12 0 00-6-22zM19 38h10M21 42h6', strip: 'M5 18h38v12H5zM12 24h.1M20 24h.1M28 24h.1M36 24h.1',
  clamp: 'M10 14h28v20H10zM17 14v20M31 14v20M24 24h.1M13.500 24h.1M34.500 24h.1', tray: 'M6 14v18h36V14M6 32l5-6h26l5 6M16 32v-6M24 32v-6M32 32v-6', support: 'M10 6v36M10 14h28M10 24l22-10', power: 'M8 12h32v24H8zM26 15l-7 10h6l-3 8 8-11h-6z',
  tape: 'M24 9a15 15 0 100 30 15 15 0 000-30zM24 18a6 6 0 100 12 6 6 0 000-12zM24 39h17', tool: 'M8 24h12l16-9v18l-16-9M36 24h6', bell: 'M12 33h24c-4-4-3-8-3-13a9 9 0 00-18 0c0 5 1 9-3 13zM21 37a3 3 0 006 0', other: 'M24 6l16 9v18l-16 9-16-9V15zM8 15l16 9 16-9M24 24v18',
};
const KINDS = [['tool', /מקדח|ידית ל/], ['tape', /חוט משיכה|סרט משיכה/], ['pipe', /צי?נור|שרוול/], ['lamp', /דוקרן/], ['clamp', /נעל כבל/], ['cable', /כבל(?!י)|פנדל/], ['bell', /פעמון|גונג/], ['power', /ספק|שנאי/], ['contactor', /מגען|שעון שבת/], ['breaker', /ממ"?ט|פחת|מפ"?ז|מנתק|פקט/], ['tray', /תעל/], ['support', /תומך|פלטת ראש|ברזל|פרופיל|תליי?ה/],
  ['board', /לוח|ארון/], ['tape', /סרט (?:בדוד|הילטי|הארקה|משיכה)|בדוד|חוט משיכה|חבל|סטלבנד/], ['strip', /סרט|פס צבירה|פס גישור|פס הארק/], ['lamp', /לד|נור|מנורה|גרלנדה|גוף|ארמטורה|דוקרן|הרמטי|LED/i], ['frame', /מסגרת|מס' מוגן|מתאם|דמי|בלנק/],
  ['socket', /שקע/], ['sw', /מפסק/], ['clamp', /מהדק|סופי|נעל כבל|מחבר|חבק|שלה|ג'ל/], ['join', /מופה|קשת/], ['wire', /חוט|נחושת/], ['box', /קופ|קופסא|קופסת|מכסה/]];
export const kindOf = desc => (KINDS.find(k => k[1].test(desc || '')) || ['other'])[0];

// a photo from the phone, made small: 700 pixels is enough for the largest view
async function shrink(file) {
  const img = await createImageBitmap(file, { imageOrientation: 'from-image' }), k = Math.min(1, 700 / Math.max(img.width, img.height)), c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((ok, no) => c.toBlob(b => (b ? ok(b) : no(new Error('התמונה לא נקראה'))), 'image/jpeg', 0.82));
}

// the owner's photos: item key → address. One list for the whole screen.
let cache = null; const subs = new Set(), tell = () => subs.forEach(f => f(n => n + 1));
const load = () => (cache ||= { map: {}, wait: store.itemPhotos().then(m => { cache.map = { ...m, ...cache.map }; cache.known = true; tell(); }).catch(e => { cache.err = e; }) });
export function useItemPhotos() {
  const [, bump] = useState(0);
  useEffect(() => { subs.add(bump); load(); return () => subs.delete(bump); }, []);
  return cache?.map || {};
}

export function ItemPic({ item, big }) {
  const mine = useItemPhotos()[item.key], maker = makerOf(item.sku), [bad, setBad] = useState('');
  const src = mine || (maker && maker[0]), cls = `item-pic${big ? ' big' : ''}`;
  if (src && bad !== src) return <span className={cls}><img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(src)} /></span>;
  return <span className={`${cls} drawn`} aria-hidden="true"><svg viewBox="0 0 48 48"><path d={P[kindOf(item.desc)]} /></svg></span>;
}

// In the item's own page: the picture, what it is, and changing it.
export function ItemPhoto({ item }) {
  const toast = useToast(), mine = useItemPhotos()[item.key], maker = makerOf(item.sku), [busy, setBusy] = useState(false);
  const run = async (f, said) => { setBusy(true); try { await f(); toast(said); } catch (e) { toast(e.message || 'השמירה נכשלה'); } setBusy(false); };
  const put = e => { const f = e.target.files[0]; e.target.value = ''; if (f) run(async () => { cache.map = { ...cache.map, [item.key]: await store.saveItemPhoto(item.key, await shrink(f)) }; tell(); }, 'התמונה נשמרה'); };
  const drop = () => run(async () => { await store.deleteItemPhoto(item.key); const { [item.key]: _, ...rest } = cache.map; cache.map = rest; tell(); }, 'התמונה הוסרה');
  return <div className="item-photo"><ItemPic item={item} big /><div>
    <p className="small muted">{mine ? 'תמונה שהוספת' : maker ? (maker[1] ? 'תמונת היצרן לפי המק"ט' : 'תמונת היצרן מאותה סדרה. ייתכן הבדל קטן בדגם.') : 'איור לפי סוג הפריט. עוד אין תמונה.'}</p>
    <label className="btn">{busy ? 'שומר…' : mine ? 'החלפת תמונה' : 'הוספת תמונה'}<input type="file" accept="image/*" disabled={busy} onChange={put} /></label>
    <a className="linklike" href={`https://www.google.com/search?udm=2&q=${encodeURIComponent(`${bare(item.sku)} ${item.desc}`.trim())}`} target="_blank" rel="noopener noreferrer">חיפוש תמונה ברשת</a>
    {mine && <button className="linklike" disabled={busy} onClick={drop}>הסרת התמונה</button>}</div></div>;
}

// Many pictures at once: { morPictures: 1, pictures: { item number: JPEG in base64 } }. Only items that have no photo yet
// are filled, so the owner's own photos are never replaced.
// The full number is looked up first: two suppliers' items can share the number that follows the letters.
const picOf = (pack, sku) => (sku ? [sku, bare(sku)].map(k => Object.hasOwn(pack.pictures, k) && pack.pictures[k]).find(Boolean) : null);
const bytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
let filling = false, left = 0;
async function fill(pack, items) {
  await load().wait;
  if (!cache.known) { const e = cache.err; cache = null; throw e || new Error('התמונות השמורות לא נקראו'); }  // not knowing what is saved, nothing is written
  if (filling) return 0;
  filling = true;
  const todo = items.filter(i => picOf(pack, i.sku) && !cache.map[i.key]); let done = 0, at = 0, bad = null;
  left = todo.length; tell();
  const work = async () => { while (at < todo.length && !bad) { const i = todo[at++]; try {
    const url = await store.saveItemPhoto(i.key, new Blob([bytes(picOf(pack, i.sku))], { type: 'image/jpeg' }));
    cache.map = { ...cache.map, [i.key]: url }; done++; left--; tell(); } catch (e) { bad = e; } } };
  await Promise.all([work(), work(), work(), work()]);
  filling = false; left = 0; tell();
  if (bad) throw new Error(`${done ? `נוספו ${done} תמונות, ואז: ` : ''}${bad.message || 'הטעינה נכשלה'}`);
  return done;
}
const added = n => (n === 1 ? 'נוספה תמונה אחת' : `נוספו ${n} תמונות`);

// The owner's ready-made pictures wait on the site as a locked file; its key is kept only in the owner's own settings.
// They are filled in once, by itself, and the settings remember it, so a photo that was removed does not come back.
const READY = '1', KEY = 'pictures:key', DONE = 'pictures:done';
let tried = false;
async function fillReady(items, rules) {
  const key = rules[KEY]?.name; if (tried || !key || rules[DONE]?.name === READY) return 0;
  tried = true;
  const r = await fetch(`${import.meta.env.BASE_URL}pictures.bin`); if (!r.ok) throw new Error('קובץ התמונות לא נמצא');
  const box = new Uint8Array(await r.arrayBuffer()), k = await crypto.subtle.importKey('raw', bytes(key), 'AES-GCM', false, ['decrypt']);
  const pack = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.slice(0, 12) }, k, box.slice(12))));
  if (items.filter(i => picOf(pack, i.sku)).length * 2 < Object.keys(pack.pictures).length) { tried = false; return 0; }  // another supplier's list
  const n = await fill(pack, items); await store.saveSupplierRules([DONE], { name: READY });
  return n;
}

export function PhotoPack({ items, rules }) {
  const toast = useToast(); useItemPhotos();
  useEffect(() => { fillReady(items, rules).then(n => n && toast(added(n))).catch(e => toast(`טעינת התמונות נעצרה: ${e.message || 'הקובץ לא נפתח'}`)); }, [items]); // eslint-disable-line
  const put = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      let pack; try { pack = JSON.parse(await f.text()); } catch { /* not such a file */ }
      if (pack?.morPictures !== 1 || !pack.pictures) throw new Error('זה לא קובץ תמונות למחירון');
      const n = await fill(pack, items); toast(n ? added(n) : 'אין בקובץ תמונות לפריטים שחסרה להם תמונה');
    } catch (err) { toast(err.message || 'הטעינה נכשלה'); }
  };
  return <label className="btn pack-btn">{left ? `שומר תמונות… נשארו ${left}` : 'טעינת קובץ תמונות'}<input type="file" accept=".json,application/json" disabled={!!left} onChange={put} /></label>;
}

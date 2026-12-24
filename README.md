# יומן לבעלי מקצוע

אפליקציית רשת (PWA) לבעלי מקצוע עצמאיים: יומן עבודות, קישור אישי שבו לקוחות בוחרים יום ושעה פנויים, ואישור של בעל המקצוע לכל בקשה.

## מה יש בגרסה הזו
- **יומן:** פס של שבועיים, סדר יום לפי שעות, הוספת עבודה או חסימת זמן בלחיצה, ופרטי עבודה עם ניווט ב-Waze והודעה ללקוח.
- **בקשות:** אישור, שינוי יום, שעה ומשך, או דחייה. אחרי האישור מוכנה הודעת וואטסאפ ללקוח.
- **לקוחות:** רשימה שנבנית מהיומן, עם חיפוש, היסטוריה, חיוג ווואטסאפ.
- **הגדרות:** פרטי העסק, שעות עבודה לכל יום ושיתוף הקישור ללקוחות.
- **עמוד הלקוח** (`#/book/<כתובת>`): בלי הרשמה. הלקוח רואה רק שעות פנויות ותפוסות ושולח בקשה.

## הרצה מקומית
```bash
npm install
```
```bash
npm run dev
```
בלי הגדרת שרת, האפליקציה רצה **במצב הדגמה** עם נתוני דוגמה שנשמרים בדפדפן.

## חיבור ל-Supabase (נתונים אמיתיים ולקוחות מבחוץ)
1. פותחים פרויקט חינמי ב-supabase.com.
2. ב-SQL Editor מריצים את הקובץ `supabase/schema.sql`.
3. ב-Authentication → Providers מוודאים שכניסה עם אימייל פעילה. בתבנית המייל (Magic Link) מציגים את `{{ .Token }}`, כדי שיישלח קוד.
4. מעתיקים את `.env.example` ל-`.env.local` וממלאים את ה-URL וה-anon key מ-Project Settings → API.
5. בונים ומעלים לאחסון סטטי, למשל Vercel או Netlify:
```bash
npm run build
```

## מורנינג (חשבונית ירוקה): הצעות מחיר מהבקשות
1. מתקינים את Supabase CLI ומעלים את הפונקציה:
```bash
supabase functions deploy morning
```
2. באפליקציה: הגדרות ← מורנינג, מדביקים מזהה מפתח וסוד מתוך מורנינג (הגדרות ← כלים למפתחים). הסוד נשמר רק בשרת. כדאי להתחיל עם מפתח של סביבת הבדיקות (sandbox).
3. **לבדוק מול התיעוד של מורנינג** לפני שימוש אמיתי: כתובות ה-API, סוג מסמך 10 (הצעת מחיר), קודי המע״מ ושמות השדות שבקובץ `supabase/functions/morning/index.ts`. הם נכתבו בלי גישה לתיעוד הרשמי. גישה ל-API של מורנינג דורשת מסלול שכולל API.

## חשבוניות מהמייל
1. פותחים שרת דואר נכנס (נכתב עבור Postmark Inbound) ומקבלים כתובת, למשל `abc123@inbound.postmarkapp.com`. רושמים אותה ב-`VITE_INBOUND_EMAIL`.
2. מעלים את הפונקציה ומגדירים מפתח סודי:
```bash
supabase functions deploy invoices-inbound --no-verify-jwt
```
```bash
supabase secrets set INBOUND_KEY=<טקסט אקראי ארוך>
```
3. ב-Postmark מגדירים webhook לכתובת `https://<project>.supabase.co/functions/v1/invoices-inbound?key=<INBOUND_KEY>`.
4. כל בעל מקצוע רואה בלשונית "חשבוניות" כתובת העברה אישית, ומגדיר בג׳ימייל מסנן שמעביר אליה מיילים עם חשבוניות.
5. תאריך החשבונית נקרא מה-PDF באפליקציה. החשבוניות ממוספרות לפי התאריך בתוך כל חודש, ובסוף החודש נשלחות כקובץ ZIP בוואטסאפ.

## העלאה ל-Vercel
הגדרות השרת לבנייה נמצאות ב-`.env.production` (כתובת הפרויקט ומפתח ה-publishable, שמותר לפרסם).
1. ב-vercel.com: Add New ← Project, בוחרים את הריפו `work` ולוחצים Deploy. Vercel מזהה Vite לבד.
2. ב-Supabase: Authentication ← URL Configuration. ב-Site URL שמים את כתובת האתר מ-Vercel.
3. ב-Supabase: Authentication ← Emails ← Magic Link. מוסיפים לתבנית את `{{ .Token }}`, כדי שיישלח קוד בן 6 ספרות.

`npm run build:demo` בונה גרסת הדגמה בלי שרת.

## מבנה
- `src/store.js` שכבת הנתונים: Supabase או מצב הדגמה מקומי, עם אותו API לשניהם.
- `src/util.js` תאריכים, חישוב שעות פנויות ונוסחי הודעות.
- `src/screens/` המסכים.
- `supabase/schema.sql` הטבלאות, הרשאות RLS ושלוש פונקציות ציבוריות לעמוד הלקוח. הן חושפות רק שם עסק, שעות עבודה ושעות תפוסות.

## וואטסאפ אוטומטי (WhatsApp Business Platform של Meta)

כשמחובר, הבקשה לקולגה בהעברת עבודה יוצאת לבד, ורואים ביומן כשההודעה נמסרה ונקראה.
ההודעות יוצאות ממספר עסקי שמחובר ל-API, לא מהוואטסאפ האישי.

1. **חשבון ומספר:** ב-https://business.facebook.com יוצרים חשבון עסקי. ב-https://developers.facebook.com יוצרים אפליקציה מסוג Business ומוסיפים לה את המוצר WhatsApp. מוסיפים מספר טלפון לשליחה ומאמתים אותו ב-SMS או בשיחה.
2. **תבנית:** ב-WhatsApp Manager ← Message templates יוצרים תבנית בשם `job_transfer`, קטגוריה **Utility**, שפה **Hebrew**, עם הנוסח שמופיע במערכת ב"הגדרות ← וואטסאפ אוטומטי ← נוסח התבנית". מחכים לאישור של Meta.
3. **טוקן קבוע:** ב-Business Settings ← System users יוצרים משתמש מערכת, נותנים לו גישה לאפליקציה ולחשבון הוואטסאפ, ויוצרים טוקן עם ההרשאות `whatsapp_business_messaging` ו-`whatsapp_business_management`.
4. **הפונקציה:** ב-Supabase ← Edge Functions יוצרים פונקציה בשם `whatsapp` עם הקוד מ-`supabase/functions/whatsapp/index.ts`. בהגדרות שלה מכבים את **Verify JWT**.
   ב-Edge Functions ← Secrets מוסיפים `WA_VERIFY_TOKEN` (מילה סודית שתבחרו) ו-`WA_APP_SECRET` (App secret מהגדרות האפליקציה ב-Meta).
5. **אישורי קריאה:** באפליקציה ב-Meta ← WhatsApp ← Configuration ← Webhook: בכתובת שמים `https://<project>.supabase.co/functions/v1/whatsapp`, וב-Verify token את אותה מילה מ-`WA_VERIFY_TOKEN`. לוחצים Verify and save ומסמנים את השדה `messages`.
6. **חיבור:** במערכת ← הגדרות ← וואטסאפ אוטומטי מדביקים את Phone number ID ואת הטוקן ולוחצים "חיבור ובדיקה".

## חשבוניות וקבצי PDF מה-Gmail (סקריפט בחשבון שלך, קריאה בלבד)

1. ב-Supabase ← Edge Functions יוצרים פונקציה בשם `invoices-import` עם הקוד מ-`supabase/functions/invoices-import/index.ts`, ומכבים בה את **Verify JWT**.
2. מריצים שוב את `supabase/schema.sql`.
3. במערכת ← חשבוניות ← "חיבור ה-Gmail שלי" יש סקריפט מוכן עם המפתח הפרטי שלך, וההוראות להדבקה ב-script.google.com.
   ההגדרות (`appsscript.json`) מגבילות את הסקריפט לקריאת מיילים בלבד.
4. הקבצים נכנסים פעם ביום, בלי כפילויות, ומסודרים לפי חודש, לפי שולח ולפי נושא. אפשר לתקן שולח או נושא ידנית.

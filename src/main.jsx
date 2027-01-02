import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';
import './design.css';
import { framed } from './util.js';

// Inside a framed preview (the demo inside Claude), links that open a new tab can end up inside the frame,
// where WhatsApp and Waze refuse to load. There a plain link is opened outside by the host, so drop the target.
if (framed) {
  document.addEventListener('click', e => {
    const a = e.target.closest?.('a[target="_blank"]');
    if (a && /^https?:/.test(a.href)) a.removeAttribute('target');
  }, true);
}

// the service worker shows push notifications (outside the demo preview)
if ('serviceWorker' in navigator && !framed) navigator.serviceWorker.register('./sw.js').catch(() => {});

// A phone keeps the page it loaded (an app on the home screen too): when it opens or comes back, check the site
// for a newer version and load it. The address gets ?v=… so no cache can hand back the old page.
async function checkUpdate() {
  if (framed || location.protocol === 'file:') return;
  try {
    const { v } = await (await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' })).json();
    if (v && v !== __BUILD__ && sessionStorage.getItem('mor-upd') !== v) {
      sessionStorage.setItem('mor-upd', v);
      location.replace(`${location.pathname}?v=${encodeURIComponent(v)}${location.hash}`);
    }
  } catch { /* offline, or no version file: keep this one */ }
}
checkUpdate();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(); });

window.splash?.(40);  // the app's code has arrived
createRoot(document.getElementById('root')).render(<App />);

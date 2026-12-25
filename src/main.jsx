import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';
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

window.splash?.(40);  // the app's code has arrived
createRoot(document.getElementById('root')).render(<App />);

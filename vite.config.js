import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// __BUILD__: when this version was built (Israel time), shown in Settings to tell which version a phone runs
const stamp = new Date().toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
export default defineConfig({ base: './', plugins: [react(), { name: 'version', generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ v: stamp }) }); } }], define: { __BUILD__: JSON.stringify(stamp) } });

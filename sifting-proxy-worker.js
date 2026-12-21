// Tiny Cloudflare Worker that lets the app (on GitHub Pages) read Sifting.io candles.
// Sifting.io only allows its own website to call the API from a browser (CORS), so the app asks this
// Worker, and the Worker asks Sifting.io. Your API key stays in the app and is only passed through.
// Setup (free): dash.cloudflare.com > Workers & Pages > Create > Worker > Deploy > Edit code >
// paste this file > Deploy. Copy the worker address (https://<name>.<you>.workers.dev) into the app:
// Settings > Sifting.io > Proxy address.
const APP = 'https://syafiqfikri4.github.io';

export default {
  async fetch(req) {
    const cors = {
      'Access-Control-Allow-Origin': APP,
      'Access-Control-Allow-Headers': 'X-API-Key, Accept',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'GET' || req.headers.get('Origin') !== APP) return new Response('Forbidden', { status: 403, headers: cors });
    const u = new URL(req.url);
    if (!u.pathname.startsWith('/v1/hist/')) return new Response('Not found', { status: 404, headers: cors });
    const r = await fetch('https://api.sifting.io' + u.pathname + u.search, {
      headers: { 'X-API-Key': req.headers.get('X-API-Key') || '', Accept: 'application/json', 'Accept-Encoding': 'gzip' },
    });
    const h = new Headers({ 'Content-Type': r.headers.get('Content-Type') || 'application/json', 'Cache-Control': 'no-store' });
    for (const k in cors) h.set(k, cors[k]);
    return new Response(await r.text(), { status: r.status, headers: h });
  },
};

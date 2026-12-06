// 網站唯一的 Worker：public/ 的網頁由 Cloudflare 直接提供（wrangler.jsonc 的 assets），
// 只有 /api/* 會進到這裡：/api/room/<代碼> 的 WebSocket 轉給該房間的 Durable Object（src/room.js）。
export { Room } from './room.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const m = url.pathname.match(/^\/api\/room\/([^/]*)$/);
    if (!m) return env.ASSETS.fetch(request);
    const code = m[1].toUpperCase();
    if (!/^[A-Z0-9]{4,8}$/.test(code)) return new Response('bad room code', { status: 400 });
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
    // 只接受本站網頁發出的連線（其他網站的網頁不能代替訪客加入房間）
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) return new Response('forbidden', { status: 403 });
    return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(request);
  },
};

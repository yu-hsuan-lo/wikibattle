// /api/room/<代碼>：把瀏覽器的 WebSocket 轉給 wikibattle-rooms 裡對應的房間
export async function onRequest({ request, env, params }) {
  const code = String(params.code || '').toUpperCase();
  if (!/^[A-Z0-9]{4,8}$/.test(code)) return new Response('bad room code', { status: 400 });
  if (request.headers.get('Upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
  const origin = request.headers.get('Origin') || '';
  if (origin && !/^https:\/\/([\w-]+\.)?wikibattle\.pages\.dev$/.test(origin)) return new Response('forbidden', { status: 403 });
  return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(request);
}

// 維基百科對戰：一個 Durable Object 就是一個房間，最多 MAX 人。
// 流程：lobby（指定題目、準備）→ play（倒數後開始）→ over（結算）→ again 回到 lobby，輪替出題者。
// 出題：每局由兩位玩家出題（ps 指定起點、pt 指定終點）。第一局隨機排序，之後依序輪替；兩人時即互換。
// 「步數少者勝」為同步進行：客戶端在自己步數超過其他進行中的玩家時鎖住點擊；這裡負責判定「已不可能獲勝」並結算。
import { DurableObject } from 'cloudflare:workers';

const IDLE = 12 * 3600e3; // 無人連線超過這麼久，房間代碼即可重新使用
const COUNTDOWN = 3500;
const MAX = 8;
const txt = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n);
const page = v => {
  if (!v || typeof v !== 'object') return null;
  const title = txt(v.title, 255);
  return title ? { id: Math.max(0, Math.floor(Number(v.id) || 0)), title, disp: txt(v.disp, 255) || title } : null;
};
const route = v => (Array.isArray(v) ? v.slice(0, 300).map(x => txt(x, 120)) : []);
const count = v => Math.max(0, Math.min(9999, Math.floor(Number(v) || 0)));
const byResult = (x, y) => x.steps - y.steps || x.ms - y.ms;

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.s = null;
    ctx.blockConcurrencyWhile(async () => {
      const s = (await ctx.storage.get('s')) || null;
      this.s = s && Array.isArray(s.order) ? s : null; // 舊版（兩人房）格式直接捨棄
    });
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  online(pid) { return this.ctx.getWebSockets(pid).some(w => w.readyState === 1); }

  async fetch(req) {
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
    const u = new URL(req.url);
    const code = txt(u.pathname.split('/').pop(), 8).toUpperCase();
    const pid = txt(u.searchParams.get('pid'), 64);
    const name = txt(u.searchParams.get('name'), 16) || '玩家';
    const create = u.searchParams.get('create') === '1';
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    const fail = why => {
      server.accept();
      server.send(JSON.stringify({ t: 'error', code: why }));
      server.close(4001, why);
      return new Response(null, { status: 101, webSocket: client });
    };
    if (!/^[\w-]{8,64}$/.test(pid)) return fail('badpid');
    if (this.s && Date.now() - this.s.updated > IDLE && !this.ctx.getWebSockets().length) this.s = null;
    if (create && this.s) {
      if (this.s.players.some(p => p.pid !== pid && !p.left)) return fail('taken');
      this.s = null;
    }
    if (!create && !this.s) return fail('noroom');
    if (!this.s) {
      this.s = {
        code, players: [], order: [], k: 0, shuffled: false, ps: '', pt: '',
        phase: 'lobby', mode: 'steps', rules: { noBack: false, noFind: true },
        start: null, target: null, round: 0, startAt: 0, winner: '', updated: Date.now(),
      };
    }
    const s = this.s;
    let me = s.players.find(p => p.pid === pid);
    if (me) {
      me.name = name;
      me.left = false;
    } else {
      if (s.players.length >= MAX) {
        const gone = s.phase === 'lobby' && s.players.find(p => !this.online(p.pid));
        if (!gone) return fail('full');
        this.remove(gone);
      }
      // 比賽進行中加入的玩家先觀戰（st: idle），下一局一起參加
      me = { pid, uid: crypto.randomUUID().slice(0, 8), name, ready: false, st: 'idle', steps: 0, ms: 0, cur: null, path: [], left: false };
      s.players.push(me);
      s.order.push(pid);
      if (s.phase === 'lobby') for (const p of s.players) p.ready = false;
      this.fix();
    }
    for (const old of this.ctx.getWebSockets(pid)) { try { old.close(4000, 'replaced'); } catch {} }
    this.ctx.acceptWebSocket(server, [pid]);
    await this.save();
    this.push();
    return new Response(null, { status: 101, webSocket: client });
  }

  remove(p) {
    const s = this.s;
    s.players = s.players.filter(x => x !== p);
    s.order = s.order.filter(id => id !== p.pid);
    if (s.phase === 'lobby') for (const x of s.players) x.ready = false;
    this.fix();
  }

  // 出題者仍在房內就維持不變，否則重新指派
  fix() {
    const s = this.s;
    const here = id => s.players.some(p => p.pid === id && !p.left);
    if (s.ps && s.pt && s.ps !== s.pt && here(s.ps) && here(s.pt)) return;
    this.assign();
  }

  assign() {
    const s = this.s;
    const ids = s.order.filter(id => s.players.some(p => p.pid === id && !p.left));
    const had = !!(s.ps && s.pt);
    if (ids.length < 2) { s.ps = s.pt = ''; return; }
    // a fresh random draw the first time two players are present, and again whenever the room had dropped below two;
    // clients animate the draw when drawAt is new
    if (!s.shuffled || !had) {
      for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [ids[i], ids[j]] = [ids[j], ids[i]];
      }
      s.order = ids.concat(s.order.filter(id => !ids.includes(id)));
      s.shuffled = true;
      s.k = 0;
      s.drawAt = Date.now();
    }
    s.ps = ids[s.k % ids.length];
    s.pt = ids[(s.k + 1) % ids.length];
  }

  async webSocketMessage(ws, raw) {
    const s = this.s;
    if (!s || typeof raw !== 'string' || raw.length > 30000) return;
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    const me = s.players.find(p => p.pid === this.ctx.getTags(ws)[0]);
    if (!me || !m || typeof m !== 'object') return;
    const now = Date.now();
    const unready = () => { for (const p of s.players) p.ready = false; };
    switch (m.t) {
      case 'pick': {
        const pg = page(m.page);
        const role = me.pid === s.ps ? 's' : me.pid === s.pt ? 't' : '';
        if (s.phase !== 'lobby' || !role || !pg) return;
        if (role === 's') s.start = pg; else s.target = pg;
        unready();
        break;
      }
      case 'opts':
        if (s.phase !== 'lobby') return;
        if (m.mode === 'steps' || m.mode === 'race') s.mode = m.mode;
        if (m.rules && typeof m.rules === 'object') s.rules = { noBack: !!m.rules.noBack, noFind: !!m.rules.noFind };
        unready();
        break;
      case 'ready':
        if (s.phase !== 'lobby') return;
        me.ready = !!m.v && s.players.length >= 2 && !!s.start && !!s.target && s.start.id !== s.target.id;
        if (s.players.length >= 2 && s.players.every(p => p.ready)) this.begin(now);
        break;
      case 'prog':
        if (s.phase !== 'play' || me.st !== 'play' || now < s.startAt) return;
        me.steps = count(m.steps);
        me.cur = page(m.cur) || me.cur;
        me.path = route(m.path);
        this.check(now);
        break;
      case 'done':
      case 'quit':
        if (s.phase !== 'play' || me.st !== 'play' || now < s.startAt) return;
        me.steps = count(m.steps);
        me.path = route(m.path);
        me.ms = now - s.startAt;
        me.st = m.t;
        if (m.t === 'done') me.cur = s.target;
        this.check(now);
        break;
      case 'drop': { // 移除離線玩家：大廳中直接移出；比賽中判定棄權
        const t = s.players.find(p => p.uid === m.uid);
        if (!t || t === me || this.online(t.pid)) return;
        if (s.phase === 'lobby') this.remove(t);
        else if (s.phase === 'play' && t.st === 'play') {
          t.st = 'left';
          t.left = true;
          t.ms = now - s.startAt;
          this.check(now);
        } else return;
        break;
      }
      case 'again':
        if (s.phase !== 'over') return;
        this.lobby();
        break;
      case 'leave':
        if (s.phase === 'lobby') this.remove(me);
        else {
          me.left = true;
          if (s.phase === 'play' && me.st === 'play') {
            me.st = 'quit';
            me.ms = now - s.startAt;
            this.check(now);
          }
        }
        try { ws.close(4002, 'left'); } catch {}
        break;
      default:
        return;
    }
    await this.save();
    this.push();
  }

  begin(now) {
    const s = this.s;
    s.phase = 'play';
    s.round += 1;
    s.startAt = now + COUNTDOWN;
    s.winner = '';
    for (const p of s.players) Object.assign(p, { ready: false, st: 'play', steps: 0, ms: 0, cur: s.start, path: [s.start.disp] });
  }

  check(now) {
    const s = this.s, ps = s.players;
    const live = ps.filter(p => p.st === 'play');
    const done = ps.filter(p => p.st === 'done');
    if (s.mode === 'race') { // 搶先抵達：最先抵達者獲勝；其他人都放棄時，留下的玩家獲勝
      if (done.length) return this.over([...done].sort((x, y) => x.ms - y.ms)[0], now);
      if (live.length === 1) return this.over(live[0], now);
      if (!live.length) return this.over(null, now);
      return;
    }
    // 步數少者勝：已不可能少於最佳步數的玩家直接判定無法獲勝
    const best = [...done].sort(byResult)[0];
    if (best) for (const p of live) if (p.steps >= best.steps - 1) { p.st = 'out'; p.ms = now - s.startAt; }
    if (ps.some(p => p.st === 'play')) return;
    const fin = [...done].sort(byResult);
    this.over(fin.length >= 2 && !byResult(fin[0], fin[1]) ? null : fin[0] || null, now);
  }

  over(winner, now) {
    const s = this.s;
    s.phase = 'over';
    s.winner = winner ? winner.pid : '';
    for (const p of s.players) if (p.st === 'play') { p.st = 'lost'; p.ms = now - s.startAt; }
  }

  lobby() {
    const s = this.s;
    s.players = s.players.filter(p => !p.left);
    s.order = s.order.filter(id => s.players.some(p => p.pid === id));
    for (const p of s.players) Object.assign(p, { ready: false, st: 'idle', steps: 0, ms: 0, cur: null, path: [] });
    Object.assign(s, { phase: 'lobby', start: null, target: null, winner: '', startAt: 0 });
    s.k += 1;
    this.assign();
  }

  // 每個人收到自己的視角（me 標記）；其他玩家只以 uid 識別，pid 不外流以免被冒用
  view(pid) {
    const s = this.s;
    const byPid = id => s.players.find(p => p.pid === id);
    let next = null;
    if (s.phase === 'over') {
      const ids = s.order.filter(id => s.players.some(p => p.pid === id && !p.left));
      if (ids.length >= 2) next = { s: byPid(ids[(s.k + 1) % ids.length]).uid, t: byPid(ids[(s.k + 2) % ids.length]).uid };
    }
    return {
      t: 'state', code: s.code, max: MAX, phase: s.phase, mode: s.mode, rules: s.rules, start: s.start, target: s.target,
      round: s.round, startAt: s.startAt, now: Date.now(), next, drawAt: s.drawAt || 0,
      players: s.players.map(p => ({
        uid: p.uid, me: p.pid === pid, name: p.name, role: p.pid === s.ps ? 's' : p.pid === s.pt ? 't' : '',
        ready: p.ready, st: p.st, steps: p.steps, ms: p.ms, online: this.online(p.pid), left: !!p.left,
        win: !!s.winner && s.winner === p.pid, cur: p.cur, path: p.path,
      })),
    };
  }

  push() {
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== 1) continue;
      try { ws.send(JSON.stringify(this.view(this.ctx.getTags(ws)[0]))); } catch {}
    }
  }

  async save() {
    this.s.updated = Date.now();
    await this.ctx.storage.put('s', this.s);
    await this.ctx.storage.setAlarm(Date.now() + 2 * IDLE);
  }

  async alarm() {
    if (this.ctx.getWebSockets().length) { await this.ctx.storage.setAlarm(Date.now() + IDLE); return; }
    await this.ctx.storage.deleteAll();
    this.s = null;
  }

  async webSocketClose(ws, code, reason) {
    try { ws.close(code, reason); } catch {}
    if (this.s) this.push();
  }

  async webSocketError() {
    if (this.s) this.push();
  }
}

export default { fetch: () => new Response('Not found', { status: 404 }) };

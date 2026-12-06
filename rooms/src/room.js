// 維基百科對戰：一個 Durable Object 就是一個房間，最多 MAX 人。
// 流程：lobby（指定題目、準備）→ play（倒數後開始）→ over（結算）→ again 回到 lobby，輪替出題者。
// 出題：每局由兩位玩家出題（ps 指定起點、pt 指定終點）。第一局隨機排序，之後依序輪替；兩人時即互換。
// 聊天：chat 訊息另外廣播（{t:'chat', m}），剛連上時送出最近的紀錄（{t:'chat', list}），不放進每次的 state。
// 房主（host）：建立房間的人，只有房主能變更勝負模式與規則、移出玩家；房主離線超過 HOST_GRACE 即交給下一位在線玩家。
// 防作弊：每一步由伺服器自行記錄（moves），並向維基百科核對「上一頁確實連到下一頁」；不合格者判定 dq。
//   抵達終點時先進入 chk（驗證中），驗證完才算 done。維基百科連不上時不判定違規（寧可放過，不可錯殺）。
// 「步數少者勝」為同步進行：客戶端在自己步數超過其他進行中的玩家時鎖住點擊；這裡負責判定「已不可能獲勝」並結算。
// 用時不計載入與同步等待：客戶端點選連結時送 ld，載入完成送出該步（mv）時，兩者之間的時間不計（每步最多 LOAD_MAX）；
//   起點條目的載入由開賽時起算，到客戶端送 in 為止。同步等待的時間由伺服器依各玩家的步數自行記錄（wt）。
//   因此較晚抵達的玩家仍可能以較短的用時獲勝：有人抵達後，等到其他玩家確定無法更快（floor）才結算，必要時以 alarm 喚醒。
import { DurableObject } from 'cloudflare:workers';

const IDLE = 12 * 3600e3; // 無人連線超過這麼久，房間代碼即可重新使用
const COUNTDOWN = 3500;
const MAX = 8;
const HOST_GRACE = 30e3; // 房主離線超過這麼久才換人，避免網路短暫中斷就失去房主
const STEP_MIN = 350; // 網頁每換一頁至少 420 毫秒；比這更快抵達第 n 步就不可能是正常點擊
const LOAD_MAX = 5000; // 每一步最多扣除這麼多載入時間（載入時間由客戶端的 ld 與 mv 界定，設上限以免被濫用）
const MAX_MOVES = 300;
const RATE = 8, BURST = 30; // 每個連線每秒 RATE 則訊息，最多累積 BURST 則
const CHAT_RATE = 0.7, CHAT_BURST = 5, CHAT_KEEP = 40; // 聊天另有較嚴的頻率限制；房間保留最近 CHAT_KEEP 則
const WIKI = 'https://zh.wikipedia.org/w/api.php';
const UA = 'WikiBattle/1.0 (https://wikibattle.pages.dev/)';
const NS = /^(File|Image|Media|Category|Template|Wikipedia|WP|Help|Portal|Special|Talk|User|Module|Draft|MediaWiki|WikiProject|TimedText|Gadget|Topic|Book|Event|.+ talk|檔案|文件|圖像|图像|分類|分类|模板|樣板|幫助|帮助|主題|主题|特殊|使用者|用户|維基百科|维基百科|草稿|模組|模块|討論|讨论)\s*:/i;

// 控制字元、零寬字元與雙向文字控制字元一律去除，避免名稱偽裝或版面錯亂
const txt = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u115f\u1160\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\u3164\ufeff\uffa0\ufff9-\ufffb]/g, '').replace(/\s+/g, ' ').trim().slice(0, n);
const page = v => {
  if (!v || typeof v !== 'object') return null;
  const title = txt(v.title, 255);
  return title ? { id: Math.max(0, Math.floor(Number(v.id) || 0)), title, disp: txt(v.disp, 120) || title } : null;
};
const byResult = (x, y) => x.steps - y.steps || x.ms - y.ms;
const stackOf = p => { const st = []; for (const m of p.moves || []) { if (m.back) st.pop(); else st.push(m); } return st; };
const topOf = p => { const st = stackOf(p); return st[st.length - 1] || null; };
const stepsOf = p => Math.max(0, (p.moves || []).length - 1);
const pg = m => (m ? { id: m.id, title: m.title, disp: m.disp } : null);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const norm = t => { t = String(t).replace(/_/g, ' ').replace(/\s+/g, ' ').trim(); return t.charAt(0).toUpperCase() + t.slice(1); };
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const plain = h => String(h || '').replace(/<[^>]*>/g, '').replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) =>
  e[0] === '#' ? String.fromCodePoint(parseInt(e[1] === 'x' || e[1] === 'X' ? e.slice(2) : e.slice(1), e[1] === 'x' || e[1] === 'X' ? 16 : 10) || 32) : ENT[e.toLowerCase()] ?? m);

async function wiki(params) {
  const u = new URL(WIKI);
  for (const [k, v] of Object.entries({ ...params, format: 'json', formatversion: 2 })) u.searchParams.set(k, v);
  const r = await fetch(u, { headers: { 'User-Agent': UA, 'Api-User-Agent': UA }, signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error('wiki ' + r.status);
  const d = await r.json();
  if (d.error) { const e = new Error(d.error.info); e.code = d.error.code; throw e; }
  return d;
}

// 出題者指定的條目：以維基百科的資料為準（標題、繁體顯示名稱），並排除消歧義頁與非條目頁面
// 回傳 { ok: true, page } / { ok: false }；維基百科連不上時 { ok: null }
async function checkPage(id) {
  try {
    const p = (await wiki({ action: 'parse', pageid: id, prop: 'displaytitle|properties', variant: 'zh-tw', redirects: 1 })).parse;
    if (!p || !p.pageid || NS.test(p.title) || (p.properties && typeof p.properties === 'object' && 'disambiguation' in p.properties)) return { ok: false };
    return { ok: true, page: { id: p.pageid, title: p.title, disp: txt(plain(p.displaytitle), 120) || p.title } };
  } catch (e) {
    return { ok: e.code ? false : null };
  }
}

// 「從條目 from 點選連結 via，抵達條目 to」是否成立。回傳 true / false / null（無法確認）
async function checkLink(from, via, to) {
  try {
    // 1. from 的連結中有 via，而且 via（可能是重新導向）通往 to
    const a = await wiki({ action: 'query', pageids: from, generator: 'links', gpltitles: via, gpllimit: 'max', redirects: 1, converttitles: 1 });
    if (((a.query && a.query.pages) || []).some(p => p.pageid === to)) return true;
    // 2. 連結表可能尚未更新，或連結經過繁簡轉換：改用玩家實際看到的頁面（zh-tw）重新比對
    const [b, c] = await Promise.all([
      wiki({ action: 'parse', pageid: from, prop: 'links', variant: 'zh-tw' }),
      wiki({ action: 'query', titles: via, redirects: 1, converttitles: 1 }),
    ]);
    const q = c.query || {}, dest = (q.pages || [])[0];
    if (!dest || dest.missing || dest.pageid !== to) return false;
    const want = new Set([norm(via), dest.title, ...[...(q.normalized || []), ...(q.converted || [])].map(x => norm(x.to)), ...(q.redirects || []).map(x => norm(x.from))]);
    return ((b.parse && b.parse.links) || []).some(l => want.has(norm(l.title)));
  } catch {
    return null;
  }
}

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.s = null;
    this.jobs = new Map(); // 進行中的連結驗證
    this.settling = new Set();
    this.bucket = new WeakMap();
    this.chatBucket = new WeakMap();
    ctx.blockConcurrencyWhile(async () => {
      const s = (await ctx.storage.get('s')) || null;
      this.s = s && Array.isArray(s.order) ? s : null; // 舊版（兩人房）格式直接捨棄
      if (this.s) {
        this.s.banned = this.s.banned || [];
        this.s.chat = this.s.chat || [];
        for (const p of this.s.players) {
          p.moves = p.moves || []; delete p.steps; delete p.cur; delete p.path;
          Object.assign(p, { ld: p.ld || 0, ldAt: p.ldAt || 0, ldStep: p.ldStep ?? -2, wt: p.wt || 0, wtAt: p.wtAt || 0 });
        }
        if (!this.s.host) this.s.host = (this.s.players.find(p => !p.left) || {}).pid || '';
        if (!this.s.hostOff) this.s.hostOff = Date.now(); // 重新啟動（例如部署）後，房主重新連線前也有寬限時間
      }
    });
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  online(pid) { return this.ctx.getWebSockets(pid).some(w => w.readyState === 1); }

  // 同一房間內名稱不可重複，重複時加上編號
  unique(name, pid) {
    const taken = new Set(this.s.players.filter(p => p.pid !== pid).map(p => p.name));
    if (!taken.has(name)) return name;
    for (let i = 2; ; i++) { const n = name.slice(0, 16 - String(i).length) + i; if (!taken.has(n)) return n; }
  }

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
    if (this.s && this.s.banned.includes(pid)) return fail('kicked');
    if (create && this.s) {
      if (this.s.players.some(p => p.pid !== pid && !p.left)) return fail('taken');
      this.s = null;
    }
    if (!create && !this.s) return fail('noroom');
    if (!this.s) {
      this.s = {
        code, players: [], order: [], k: 0, shuffled: false, ps: '', pt: '', host: pid, hostOff: 0, banned: [], chat: [], chatN: 0,
        phase: 'lobby', mode: 'steps', rules: { noBack: false, noFind: true },
        start: null, target: null, round: 0, startAt: 0, winner: '', updated: Date.now(),
      };
    }
    const s = this.s;
    let me = s.players.find(p => p.pid === pid);
    if (me) {
      me.name = this.unique(name, pid);
      me.left = false;
    } else {
      if (s.players.length >= MAX) {
        const gone = s.phase === 'lobby' && s.players.find(p => !this.online(p.pid));
        if (!gone) return fail('full');
        this.remove(gone);
      }
      // 比賽進行中加入的玩家先觀戰（st: idle），下一局一起參加
      me = { pid, uid: crypto.randomUUID().slice(0, 8), name: this.unique(name, pid), ready: false, st: 'idle', ms: 0, moves: [], left: false };
      s.players.push(me);
      s.order.push(pid);
      if (s.phase === 'lobby') for (const p of s.players) p.ready = false;
      this.fix();
    }
    for (const old of this.ctx.getWebSockets(pid)) { try { old.close(4000, 'replaced'); } catch {} }
    this.ctx.acceptWebSocket(server, [pid]);
    try { server.send(JSON.stringify({ t: 'chat', list: s.chat })); } catch {}
    if (pid === s.host) s.hostOff = 0;
    this.fixHost();
    this.resumeChecks();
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
    this.fixHost();
  }

  // 出題者仍在房內就維持不變，否則重新指派
  fix() {
    const s = this.s;
    const here = id => s.players.some(p => p.pid === id && !p.left);
    if (s.ps && s.pt && s.ps !== s.pt && here(s.ps) && here(s.pt)) return;
    this.assign();
  }

  // 房主仍在房內、在線（或離線未滿 HOST_GRACE）就不變；否則交給最早加入且在線的玩家
  fixHost() {
    const s = this.s;
    const h = s.players.find(p => p.pid === s.host && !p.left);
    if (h && (this.online(h.pid) || Date.now() - (s.hostOff || 0) < HOST_GRACE)) return;
    const next = s.players.find(p => !p.left && p !== h && this.online(p.pid)) || (h ? null : s.players.find(p => !p.left));
    if (next) { s.host = next.pid; s.hostOff = 0; }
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

  // 每個連線的訊息頻率上限（token bucket）
  allow(ws, map = this.bucket, rate = RATE, burst = BURST) {
    const now = Date.now();
    let b = map.get(ws);
    if (!b) map.set(ws, b = { n: burst, t: now });
    b.n = Math.min(burst, b.n + ((now - b.t) * rate) / 1000);
    b.t = now;
    if (b.n < 1) return false;
    b.n -= 1;
    return true;
  }

  async webSocketMessage(ws, raw) {
    const s = this.s;
    if (!s || typeof raw !== 'string' || raw.length > 30000) return;
    if (!this.allow(ws)) {
      try { ws.send(JSON.stringify({ t: 'error', code: 'rate' })); ws.close(4008, 'rate'); } catch {}
      return;
    }
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    const me = s.players.find(p => p.pid === this.ctx.getTags(ws)[0]);
    if (!me || !m || typeof m !== 'object') return;
    const now = Date.now();
    const unready = () => { for (const p of s.players) p.ready = false; };
    this.fixHost();
    this.resumeChecks();
    const host = me.pid === s.host;
    switch (m.t) {
      case 'pick': {
        let p = page(m.page);
        const role = me.pid === s.ps ? 's' : me.pid === s.pt ? 't' : '';
        if (s.phase !== 'lobby' || !role || !p || !p.id) return;
        const r = await checkPage(p.id);
        if (r.ok === false) { try { ws.send(JSON.stringify({ t: 'note', code: 'badpage' })); } catch {} return; }
        if (r.ok) p = r.page;
        // 等待維基百科回應期間，房間狀態可能已改變
        if (this.s !== s || s.phase !== 'lobby' || (role === 's' ? s.ps : s.pt) !== me.pid) return;
        if (role === 's') s.start = p; else s.target = p;
        unready();
        break;
      }
      case 'opts':
        if (s.phase !== 'lobby' || !host) return;
        if (m.mode === 'steps' || m.mode === 'race') s.mode = m.mode;
        if (m.rules && typeof m.rules === 'object') s.rules = { noBack: !!m.rules.noBack, noFind: !!m.rules.noFind };
        unready();
        break;
      case 'ready':
        if (s.phase !== 'lobby') return;
        me.ready = !!m.v && s.players.length >= 2 && !!s.start && !!s.target && s.start.id !== s.target.id;
        if (s.players.length >= 2 && s.players.every(p => p.ready)) this.begin(now);
        break;
      case 'ld': // 點選了連結，開始載入下一頁；每一步只能開始一次，同步等待中不受理
        if (s.phase !== 'play' || me.st !== 'play' || now < s.startAt || me.wtAt) return;
        if (me.ldAt && me.ldStep === -1) this.loaded(me, now); // 未送 in 的客戶端：起點的載入到此為止
        if (me.ldAt || me.ldStep === stepsOf(me)) return;
        me.ldAt = now;
        me.ldStep = stepsOf(me);
        await this.save();
        return;
      case 'in': // 起點條目已顯示
        if (s.phase !== 'play' || me.st !== 'play' || !me.ldAt || me.ldStep !== -1) return;
        this.loaded(me, now);
        await this.save();
        return;
      case 'mv':
      case 'done':
      case 'quit': {
        if (s.phase !== 'play' || me.st !== 'play' || now < s.startAt) return;
        if (me.ldAt) this.loaded(me, now);
        const r = this.append(me, m.at, m.add, now);
        if (r === 'gap') return; // 中間有遺漏，等客戶端收到最新狀態後補送
        const top = topOf(me);
        if (r === 'bad') this.end(me, 'dq', now);
        else if (top && top.id === s.target.id) this.end(me, 'chk', now);
        else if (m.t === 'quit') this.end(me, 'quit', now);
        else if (m.t === 'done') this.end(me, 'dq', now);
        this.check(now);
        break;
      }
      case 'drop': { // 離線玩家：大廳中由房主移出；比賽中任何人都可判定其棄權，免得大家卡住
        const t = s.players.find(p => p.uid === m.uid);
        if (!t || t === me || this.online(t.pid)) return;
        if (s.phase === 'lobby') { if (!host) return; this.remove(t); }
        else if (s.phase === 'play' && t.st === 'play') {
          this.end(t, 'left', now);
          t.left = true;
          this.check(now);
        } else return;
        break;
      }
      case 'kick': { // 房主移出玩家，該分頁不得再加入此房間
        const t = s.players.find(p => p.uid === m.uid);
        if (!host || !t || t === me) return;
        s.banned = [...s.banned, t.pid].slice(-50);
        for (const w of this.ctx.getWebSockets(t.pid)) { try { w.send(JSON.stringify({ t: 'error', code: 'kicked' })); w.close(4003, 'kicked'); } catch {} }
        if (s.phase === 'lobby') this.remove(t);
        else {
          if (s.phase === 'play' && t.st === 'play') this.end(t, 'left', now);
          t.left = true;
          if (s.phase === 'play') this.check(now);
          this.fixHost();
        }
        break;
      }
      case 'chat': {
        const text = txt(m.text, 200);
        if (!text || me.left) return;
        if (!this.allow(ws, this.chatBucket, CHAT_RATE, CHAT_BURST)) { try { ws.send(JSON.stringify({ t: 'note', code: 'slow' })); } catch {} return; }
        const msg = { n: (s.chatN = (s.chatN || 0) + 1), u: me.uid, name: me.name, text, at: now };
        s.chat = [...s.chat, msg].slice(-CHAT_KEEP);
        await this.save();
        const out = JSON.stringify({ t: 'chat', m: msg });
        for (const w of this.ctx.getWebSockets()) { if (w.readyState === 1) try { w.send(out); } catch {} }
        return;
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
            this.end(me, 'quit', now);
            this.check(now);
          }
          this.fixHost();
        }
        try { ws.close(4002, 'left'); } catch {}
        break;
      default:
        return;
    }
    await this.save();
    this.push();
    if (me.st === 'chk') await this.settle(me);
  }

  // 收下客戶端送來的步驟。at 是 add[0] 的序號（0 為起點）；已收過的步驟略過。
  // 回傳 'ok'、'gap'（序號跳號，忽略）或 'bad'（不可能是正常操作）
  append(p, at, add, now) {
    const s = this.s;
    at = Math.floor(Number(at));
    if (!Array.isArray(add) || !(at >= 1)) return 'ok';
    const have = p.moves.length;
    if (at > have) return 'gap';
    add = add.slice(have - at, have - at + 50);
    const stk = stackOf(p);
    for (const raw of add) {
      const i = p.moves.length, top = stk[stk.length - 1];
      if (i > MAX_MOVES || now - s.startAt < STEP_MIN * i || !top || top.id === s.target.id || !raw || typeof raw !== 'object') return 'bad';
      if (raw.back) {
        if (s.rules.noBack || stk.length < 2) return 'bad';
        stk.pop();
        const prev = stk[stk.length - 1];
        if (Number(raw.id) !== prev.id) return 'bad';
        p.moves.push({ ...pg(prev), back: true, ok: true });
      } else {
        const next = page(raw), via = txt(raw.via, 255);
        if (!next || !next.id || !via || next.id === top.id) return 'bad';
        const mv = { ...next, via, from: top.id };
        p.moves.push(mv);
        stk.push(mv);
        this.verify(p, i);
      }
    }
    return 'ok';
  }

  // 向維基百科核對第 i 步；結果記在該步的 ok（true / false / null 無法確認）
  verify(p, i) {
    const mv = p.moves[i];
    if (!mv || mv.back || mv.ok !== undefined) return null;
    const key = p.pid + ':' + this.s.round + ':' + i;
    if (this.jobs.has(key)) return this.jobs.get(key);
    const s = this.s;
    const job = checkLink(mv.from, mv.via, mv.id).then(async ok => {
      this.jobs.delete(key);
      if (this.s !== s || p.moves[i] !== mv) return;
      mv.ok = ok;
      if (ok === null) console.log('link check unavailable', mv.from, mv.via, mv.id);
      if (ok === false && (p.st === 'play' || p.st === 'chk') && s.phase === 'play') {
        console.log('dq', s.code, p.name, mv.from, mv.via, mv.id);
        this.end(p, 'dq', Date.now());
        this.check(Date.now());
        await this.save();
        this.push();
      }
    });
    this.jobs.set(key, job);
    return job;
  }

  // 抵達終點的玩家（chk）等全部步驟驗證完再判定；逾時仍無結果就視為通過
  async settle(p) {
    if (this.settling.has(p.pid)) return;
    this.settling.add(p.pid);
    const s = this.s, round = s.round;
    try {
      const jobs = p.moves.map((_, i) => this.verify(p, i)).filter(Boolean);
      await Promise.race([Promise.all(jobs), sleep(9000)]);
    } finally {
      this.settling.delete(p.pid);
    }
    if (this.s !== s || s.round !== round || s.phase !== 'play' || p.st !== 'chk') return;
    p.st = p.moves.some(m => m.ok === false) ? 'dq' : 'done';
    this.check(Date.now());
    await this.save();
    this.push();
  }

  // 房間重新啟動（例如部署新版）後，接續尚未完成的驗證
  resumeChecks() {
    const s = this.s;
    if (s && s.phase === 'play') for (const p of s.players) if (p.st === 'chk' && !this.settling.has(p.pid)) this.settle(p);
  }

  // 載入結束：扣除這段載入時間（最多 LOAD_MAX）
  loaded(p, now) {
    const a = Math.max(p.ldAt, this.s.startAt);
    p.ld += Math.min(LOAD_MAX, Math.max(0, now - a));
    p.ldAt = 0;
  }

  end(p, st, now) {
    if (p.ldAt) this.loaded(p, now);
    if (p.wtAt) { p.wt += Math.max(0, now - p.wtAt); p.wtAt = 0; }
    p.st = st;
    p.ms = Math.max(0, now - this.s.startAt - p.ld - p.wt);
  }

  // 這位玩家最後的用時至少是多少：同步等待中不會增加；載入中的這一步最多再扣 LOAD_MAX
  floor(p, now) {
    const base = this.s.startAt + p.ld + p.wt;
    if (p.wtAt) return p.wtAt - base;
    if (p.ldAt) { const a = Math.max(p.ldAt, this.s.startAt); return a - base + Math.max(0, now - a - LOAD_MAX); }
    return now - base;
  }

  // floor(p) 何時達到 ms；同步等待中的玩家要等別人前進，回傳 0
  when(p, ms) {
    const base = this.s.startAt + p.ld + p.wt;
    if (p.wtAt) return 0;
    if (p.ldAt) { const a = Math.max(p.ldAt, this.s.startAt); return a + LOAD_MAX + Math.max(0, ms - (a - base)); }
    return base + ms;
  }

  // 步數少者勝：步數多於其他進行中玩家的人須等候，等候的時間不計
  relock(now) {
    const s = this.s;
    for (const p of s.players) {
      const lock = s.phase === 'play' && s.mode === 'steps' && p.st === 'play' && s.players.some(q => q !== p && q.st === 'play' && stepsOf(q) < stepsOf(p));
      if (lock && !p.wtAt) p.wtAt = now;
      else if (!lock && p.wtAt) { p.wt += Math.max(0, now - p.wtAt); p.wtAt = 0; }
    }
  }

  // 仍在進行的玩家中，最早可能無法勝過 ms 的時間；到時由 alarm 重新判定
  wake(live, ms) {
    const ts = live.map(p => this.when(p, ms)).filter(Boolean);
    this.s.due = ts.length ? Math.min(...ts) + 50 : 0;
  }

  begin(now) {
    const s = this.s;
    s.phase = 'play';
    s.round += 1;
    s.startAt = now + COUNTDOWN;
    s.winner = '';
    s.due = 0;
    // 起點條目的載入由開賽時起算（ldStep -1），客戶端顯示起點後送 in
    for (const p of s.players) Object.assign(p, { ready: false, st: 'play', ms: 0, moves: [{ ...pg(s.start), ok: true }], ld: 0, ldAt: s.startAt, ldStep: -1, wt: 0, wtAt: 0 });
  }

  check(now) {
    const s = this.s, ps = s.players;
    s.due = 0;
    this.relock(now);
    const playing = () => ps.filter(p => p.st === 'play');
    const chk = ps.filter(p => p.st === 'chk');
    const done = ps.filter(p => p.st === 'done');
    const out = p => { this.end(p, 'out', now); this.relock(now); };
    if (s.mode === 'race') { // 搶先抵達：用時最短者獲勝（驗證中的玩家若用時較短，先等驗證結果）；其他人都放棄時，留下的玩家獲勝
      const lead = [...done].sort((x, y) => x.ms - y.ms)[0];
      if (lead) for (const p of playing()) if (this.floor(p, now) >= lead.ms) out(p);
      const first = [...done, ...chk].sort((x, y) => x.ms - y.ms)[0];
      if (first) {
        if (first.st !== 'done') return;
        if (playing().length) return this.wake(playing(), first.ms);
        return this.over(first, now);
      }
      const live = playing();
      if (live.length === 1) return this.over(live[0], now);
      if (!live.length) return this.over(null, now);
      return;
    }
    // 步數少者勝：步數已不可能少於最佳成績，或同步數但用時已不可能更短的玩家，判定無法獲勝
    const res = p => ({ p, steps: stepsOf(p), ms: p.ms });
    const best = done.map(res).sort(byResult)[0];
    if (best) {
      for (const p of playing()) {
        const n = stepsOf(p);
        if (n >= best.steps || (n === best.steps - 1 && this.floor(p, now) >= best.ms)) out(p);
      }
      const tie = playing().filter(p => stepsOf(p) === best.steps - 1);
      if (tie.length) this.wake(tie, best.ms);
    }
    if (ps.some(p => p.st === 'play' || p.st === 'chk')) return;
    const fin = done.map(res).sort(byResult);
    this.over(fin.length >= 2 && !byResult(fin[0], fin[1]) ? null : fin[0] ? fin[0].p : null, now);
  }

  over(winner, now) {
    const s = this.s;
    s.phase = 'over';
    s.winner = winner ? winner.pid : '';
    s.due = 0;
    for (const p of s.players) {
      if (p.st === 'play') this.end(p, 'lost', now);
      else if (p.st === 'chk') p.st = 'done'; // 已抵達但比獲勝者晚，不必再等驗證
    }
  }

  lobby() {
    const s = this.s;
    s.players = s.players.filter(p => !p.left);
    s.order = s.order.filter(id => s.players.some(p => p.pid === id));
    for (const p of s.players) Object.assign(p, { ready: false, st: 'idle', ms: 0, moves: [] });
    Object.assign(s, { phase: 'lobby', start: null, target: null, winner: '', startAt: 0 });
    s.k += 1;
    this.assign();
    this.fixHost();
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
      players: s.players.map(p => {
        const me = p.pid === pid;
        return {
          uid: p.uid, me, name: p.name, host: p.pid === s.host, role: p.pid === s.ps ? 's' : p.pid === s.pt ? 't' : '',
          ready: p.ready, st: p.st, steps: stepsOf(p), ms: p.ms, online: this.online(p.pid), left: !!p.left,
          win: !!s.winner && s.winner === p.pid, cur: pg(topOf(p)), path: p.moves.map(m => (m.back ? '↩ ' : '') + m.disp),
          ...(me && s.phase === 'play' ? { moves: p.moves.map(m => ({ ...pg(m), back: !!m.back })), pz: (p.ld || 0) + (p.wt || 0) } : {}),
        };
      }),
    };
  }

  push() {
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== 1) continue;
      try { ws.send(JSON.stringify(this.view(this.ctx.getTags(ws)[0]))); } catch {}
    }
  }

  async save() {
    if (!this.s) return;
    this.s.updated = Date.now();
    await this.ctx.storage.put('s', this.s);
    const due = this.due(), cur = await this.ctx.storage.getAlarm();
    if (!cur || (due && cur > due)) await this.ctx.storage.setAlarm(due || Date.now() + IDLE);
  }

  // 等候中的勝負判定時間（沒有時為 0）
  due() {
    const s = this.s;
    return s && s.phase === 'play' && s.due ? s.due : 0;
  }

  async alarm() {
    const s = this.s;
    if (!s) { await this.ctx.storage.deleteAll(); return; }
    const later = at => { const d = this.due(); return d && d < at ? Math.max(d, Date.now() + 50) : at; };
    if (s.phase === 'play' && this.due() && Date.now() >= this.due() - 100) { // 等候中的勝負判定
      this.check(Date.now());
      await this.ctx.storage.put('s', s);
      this.push();
    }
    if (this.ctx.getWebSockets().length) {
      const before = s.host;
      this.fixHost();
      this.resumeChecks();
      if (s.host !== before) { await this.ctx.storage.put('s', s); this.push(); }
      await this.ctx.storage.setAlarm(later(Date.now() + IDLE));
      return;
    }
    if (Date.now() - s.updated < IDLE) { await this.ctx.storage.setAlarm(later(s.updated + IDLE + 1000)); return; }
    await this.ctx.storage.deleteAll();
    this.s = null;
  }

  async webSocketClose(ws, code, reason) {
    try { ws.close(code, reason); } catch {}
    const s = this.s;
    if (!s) return;
    const pid = this.ctx.getTags(ws)[0];
    if (pid === s.host && !this.online(pid)) {
      s.hostOff = Date.now();
      await this.ctx.storage.put('s', s);
      const at = Date.now() + HOST_GRACE + 1000, cur = await this.ctx.storage.getAlarm();
      if (!cur || cur > at) await this.ctx.storage.setAlarm(at);
    }
    this.push();
  }

  async webSocketError() {
    if (this.s) this.push();
  }
}

export default { fetch: () => new Response('Not found', { status: 404 }) };

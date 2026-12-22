import { SessionBusyError } from './errors.js';

const fail = message => { throw new Error(message); };
const clean = value => String(value ?? '').replace(/[\r\n\t<>[\]`]/g, ' ').trim().slice(0, 85);
const keyOf = (scope, peer) => scope + ':' + peer;
const idText = id => String(id).slice(-12);

export class Takeover {
  constructor(manager) {
    this.manager = manager;
    this.pins = new Map();
    this.listings = new Map();
    this.active = new Map();
    this.pending = new Set();
  }
  allowed(scope, peer, sender) {
    const access = this.manager.accountAccess?.currentAccess?.();
    return scope === 'c2c' && !!peer && peer === sender &&
      access?.c2cMode === 'allowlist' && access.groupMode === 'disabled' &&
      Array.isArray(access.c2cAllow) && access.c2cAllow.length === 1 &&
      access.c2cAllow[0] === sender && !this.manager.accountAccess.commandAccessError(sender);
  }
  pinned(scope, peer) { return this.pins.get(keyOf(scope, peer)); }
  byId(id) {
    return [...this.active.values()].find(r => r.sessionId === id && !r.ended);
  }
  byAgent(agent) {
    return [...this.active.values()].find(r => r.agent === agent && !r.ended && r.qqTurn === true);
  }
  ownsTurn(id) { return this.byId(id)?.qqTurn === true; }
  hasActive(scope, peer) {
    const key = keyOf(scope, peer);
    return this.active.has(key) || this.pending.has(key);
  }
  async eligible(filter = '') {
    const host = this.manager.host;
    const ws = host.globalService('workspaceRegistry');
    const store = host.globalService('sessionPersistence');
    if (typeof ws?.list !== 'function' || typeof store?.list !== 'function') fail('本机不支持读取工作区列表');
    const stored = new Map((await store.list()).map(s => [String(s.header.id), s]));
    const rows = [];
    const seen = new Set();
    for (const w of ws.list()) {
      const name = clean(w.title) || clean(w.path);
      if (!name || name.toLowerCase() === 'qqbot' || (filter && !name.toLowerCase().includes(filter.toLowerCase()))) continue;
      for (const sid of w.sessionIds ?? []) {
        const id = String(sid);
        const snap = stored.get(id);
        if (!snap || seen.has(id) || this.manager.isSessionArchived(id) || this.manager.modelResolver?.findSessionKey(id) !== undefined) continue;
        rows.push({ id, workspace: name, snap });
        seen.add(id);
      }
    }
    return rows;
  }
  async title(row) {
    const mgr = this.manager;
    try {
      const live = mgr.agents.get(row.id);
      const svc = mgr.host.globalService('sessionTitle');
      const name = live && svc?.get?.(live.session)?.title;
      if (name) return clean(name);
      const store = mgr.host.globalService('sessionPersistence');
      if (typeof store?.open !== 'function') return idText(row.id);
      const handle = await store.open(row.id, 'read');
      try {
        const count = row.snap.eventCount;
        if (!Number.isSafeInteger(count)) return idText(row.id);
        const offset = Math.max(0, count - 512);
        const { events } = await handle.read(offset, Math.min(count, 512));
        for (let i = events.length - 1; i >= 0; i--) {
          if (events[i].type === 'session/title' && typeof events[i].data?.title === 'string') return clean(events[i].data.title);
        }
      } finally { await handle.close(); }
    } catch { /* no private message content is used as a fallback */ }
    return idText(row.id);
  }
  async list(scope, peer, sender, raw) {
    if (!this.allowed(scope, peer, sender)) return '接管功能仅限单一私聊白名单管理员，且群聊关闭。';
    const filter = raw.trim().replace(/^all$/i, '');
    const rows = await this.eligible(filter);
    const items = rows.slice(0, 20);
    if (!items.length) return '没有可接管的已保存工作区会话。';
    const lines = ['可接管会话（仅显示标题，5 分钟内有效）'];
    for (let i = 0; i < items.length; i++) {
      const r = items[i];
      lines.push((i+1) + '. [' + r.workspace + '] ' + await this.title(r) + (this.pinned(scope, peer) === r.id ? '（已选择）' : ''));
    }
    if (rows.length > items.length) lines.push('更多会话请使用 /sessions 工作区名 筛选。');
    this.listings.set(keyOf(scope,peer), { rows: items, expires: Date.now() + 300000 });
    lines.push('发送 /switch 1 接管第 1 个会话；/switch main 回到原 QQ 会话。');
    return lines.join('\n');
  }
  async select(scope, peer, sender, raw) {
    if (!this.allowed(scope, peer, sender)) return '接管功能仅限单一私聊白名单管理员，且群聊关闭。';
    const key = keyOf(scope, peer);
    if (this.hasActive(scope,peer) || this.manager.getSessionRecord(scope,peer)?.agent?.status === 'running') return '当前任务尚未结束；请完成后再切换。';
    const arg = raw.trim().replace(/^pick\s+/i, '');
    if (/^(main|0)$/i.test(arg)) { this.pins.delete(key); return '已回到原 QQ 会话。'; }
    if (!arg) return this.pinned(scope,peer) ? '当前接管会话：' + idText(this.pinned(scope,peer)) + '；/switch main 返回。' : '请先发送 /sessions，再发送 /switch 序号。';
    const listing = this.listings.get(key);
    const n = Number(arg);
    if (!listing || Date.now() > listing.expires || !/^\d+$/.test(arg) || !Number.isSafeInteger(n) || n < 1 || n > listing.rows.length) return '列表已失效或序号不正确，请重新发送 /sessions。';
    const chosen = listing.rows[n-1];
    if (!(await this.eligible()).some(r => r.id === chosen.id)) return '会话已不可接管，请重新查看列表。';
    this.pins.set(key, chosen.id);
    return '已选择 [' + chosen.workspace + '] ' + await this.title(chosen) + '。下一条消息将在原会话执行；不会创建新会话。';
  }
  async acquire(scope, peer, sender, replyTarget) {
    const key = keyOf(scope,peer);
    const id = this.pins.get(key);
    if (!id || !this.allowed(scope,peer,sender)) fail('接管授权失效');
    if (this.hasActive(scope,peer) || this.byId(id)) throw new SessionBusyError(id);
    this.pending.add(key);
    let handle;
    try {
      if (!(await this.eligible()).some(r => r.id === id)) fail('所选会话已归档或不存在');
      if (!this.allowed(scope,peer,sender) || this.pins.get(key) !== id) fail('会话选择已变更');
      const m = this.manager;
      let agent = m.agents.get(id);
      if (!agent) {
        const preset = await m.resolvePersistedPreset(id);
        if (!preset) fail('不能确认原会话的 Agent 预设');
        const composed = await m.composePreset(preset);
        handle = await m.resumeWithOwnershipRetry({ resumeSessionId: id, ...(composed.setup ? { setup: composed.setup } : {}) });
        agent = handle.agent;
      }
      if (!agent || agent.id !== id || agent.status !== 'idle') throw new SessionBusyError(id);
      if (!this.allowed(scope,peer,sender) || this.pins.get(key) !== id) fail('接管授权已变更');
      const record = { takeover:true, key, sessionKey:m.sessionKey(scope,peer), sessionId:id, scope, peerId:peer, senderId:sender, replyTarget, agent, handle, lastActivity:Date.now(), qqTurn:false, ended:false };
      this.active.set(key,record);
      return record;
    } catch (e) {
      if (handle && handle.agent?.status === 'idle') await handle.dispose().catch(()=>{});
      throw e;
    } finally { this.pending.delete(key); }
  }
  mark(id, messageId) {
    const r = this.byId(id);
    if (r && r.messageId === messageId && this.allowed(r.scope,r.peerId,r.senderId)) r.qqTurn = true;
  }
  finish(id) {
    const r = this.byId(id);
    if (r?.qqTurn) r.ended = true;
  }
  async release(record) {
    record.ended = true;
    if (this.active.get(record.key) === record) this.active.delete(record.key);
    if (record.handle && record.agent.status === 'idle') await record.handle.dispose().catch(()=>{});
  }
  async dispose() {
    this.pins.clear(); this.listings.clear();
    for (const r of [...this.active.values()]) {
      r.ended = true;
      if (r.agent.status === 'idle') await this.release(r);
      else if (r.handle) void r.agent.whenIdle().then(()=>this.release(r)).catch(()=>{});
    }
  }
}

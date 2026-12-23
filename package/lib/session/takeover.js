import { readTail } from './tail.js';
import { SessionBusyError } from './errors.js';
import { resume } from './resume.js';

const fail = message => { throw new Error(message); };
const clean = value => String(value ?? '').replace(/[\r\n\t<>[\]`]/g, ' ').trim().slice(0, 85);
const keyOf = (scope, peer) => scope + ':' + peer;
const idText = id => String(id).slice(-12);

export class Takeover {
  constructor(manager) {
    this.manager = manager;
    this.pins = new Map();
    this.listings = new Map();
    this.resumeLists = new Map();
    this.workspaces = new Map();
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
        rows.push({ id, workspace: name, workspaceId:w.id ?? w.path ?? name, snap });
        seen.add(id);
      }
    }
    return rows;
  }
  async title(row, projected) {
    if (typeof projected === 'string' && clean(projected)) return clean(projected);
    const mgr = this.manager;
    try {
      const live = mgr.agents.get(row.id);
      const svc = mgr.host.globalService('sessionTitle');
      const name = live && svc?.get?.(live.session)?.title;
      if (name) return clean(name);
      const store = mgr.host.globalService('sessionPersistence');
      if (typeof store?.open !== 'function') return idText(row.id);
      const events = await readTail(store,row);
      for (let i = events.length - 1; i >= 0; i--) {
        if (events[i].type === 'session/title' && typeof events[i].data?.title === 'string') return clean(events[i].data.title);
      }
    } catch { /* no private message content is used as a fallback */ }
    return idText(row.id);
  }
  resume(scope, peer, sender, raw) {
    return resume(this, scope, peer, sender, raw, keyOf(scope,peer));
  }
  async workspace(scope, peer, sender, raw) {
    if (!this.allowed(scope,peer,sender)) return '接管仅限单一白名单私聊且群聊关闭。';
    const key = keyOf(scope,peer);
    let state = this.workspaces.get(key);
    if (/^[1-9]\d{0,5}$/.test(raw)) {
      const project = state?.projects[Number(raw)-1];
      if (!project || !state.shown.has(Number(raw))) return '请先发送 /workspace 并选择已展示的编号。';
      state.chosen = project;
      return this.threads(scope,peer,sender,'1');
    }
    const match = /^page\s+([1-9]\d{0,5})$/i.exec(raw);
    if (raw && !match) return '用法 /workspace、/workspace 2、/workspace page 2';
    if (!match || !state) {
      this.listings.delete(key);
      this.workspaces.delete(key);
      const projects = new Map();
      for (const row of await this.eligible()) {
        if (!projects.has(row.workspaceId)) projects.set(row.workspaceId,{id:row.workspaceId,name:row.workspace,count:0});
        projects.get(row.workspaceId).count++;
      }
      if (!this.allowed(scope,peer,sender)) return '接管授权已变更。';
      state = {projects:[...projects.values()],shown:new Set()};
      this.workspaces.set(key,state);
    }
    const page = Number(match?.[1] ?? 1), start = (page-1)*8;
    const items = state.projects.slice(start,start+8);
    if (!items.length) return '这一页没有工作区。';
    const lines = ['工作区 · /workspace ' + (start+1) + ' 查看会话'];
    items.forEach((project,i) => {
      state.shown.add(start+i+1);
      lines.push((start+i+1)+'. '+project.name+' · '+project.count+' 个会话');
    });
    if (start+8<state.projects.length) lines.push('下一页 /workspace page '+(page+1));
    return lines.join('\n');
  }
  async threads(scope, peer, sender, raw) {
    if (!this.allowed(scope,peer,sender)) return '接管仅限单一白名单私聊且群聊关闭。';
    const key = keyOf(scope,peer);
    const project = this.workspaces.get(key)?.chosen;
    if (!project) return '请先发送 /workspace，再选择工作区编号。';
    if (raw && !/^[1-9]\d{0,5}$/.test(raw)) return '用法 /threads 2';
    const page = Number(raw || 1), start = (page-1)*8;
    let listing = this.listings.get(key);
    if (listing?.project !== project || Date.now() >= listing.expires) {
      this.listings.delete(key);
      const rows = (await this.eligible()).filter(r=>r.workspaceId===project.id);
      listing = {project,rows,shown:new Set(),expires:Date.now()+300000};
    }
    const items = listing.rows.slice(start,start+8);
    if (!items.length) return '这一页没有会话。';
    const lines = [project.name+' · /switch '+(start+1)+' 接管 · 编号有效 5 分钟'];
    for (const [i,row] of items.entries()) lines.push((start+i+1)+'. '+await this.title(row));
    if (!this.allowed(scope,peer,sender) || this.workspaces.get(key)?.chosen !== project) return '选择已发生变化，请重新发送 /workspace。';
    if (start+8<listing.rows.length) lines.push('下一页 /threads '+(page+1));
    items.forEach((_,i)=>listing.shown.add(start+i+1));
    this.listings.set(key,listing);
    return lines.join('\n');
  }
  async list(scope, peer, sender, raw) {
    if (!this.allowed(scope, peer, sender)) return '接管功能仅限单一私聊白名单管理员，且群聊关闭。';
    this.listings.delete(keyOf(scope,peer));
    const filter = raw.trim().replace(/^all$/i, '');
    const rows = await this.eligible(filter);
    const items = rows.slice(0, 20);
    if (!items.length) return '没有可接管的已保存工作区会话。';
    const lines = ['可接管会话（仅显示标题，5 分钟内有效）'];
    for (let i = 0; i < items.length; i++) {
      const r = items[i];
      lines.push((i+1) + '. [' + r.workspace + '] ' + await this.title(r) + (this.pinned(scope, peer) === r.id ? '（已选择）' : ''));
    }
    if (rows.length > items.length) lines.push('更多会话请使用 /sessions name 筛选。');
    if (!this.allowed(scope,peer,sender)) return '接管授权已变更。';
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
    if (!arg) return this.pinned(scope,peer) ? '当前接管会话：' + idText(this.pinned(scope,peer)) + '；/switch main 返回。' : '请先发送 /sessions，再发送 /switch 1。';
    const listing = this.listings.get(key);
    const n = Number(arg);
    if (!listing || Date.now() > listing.expires || !/^\d+$/.test(arg) || !Number.isSafeInteger(n) || n < 1 || n > listing.rows.length) return '列表已失效或序号不正确，请重新发送 /sessions。';
    if (listing.shown && !listing.shown.has(n)) return '请选择已展示的编号。';
    const chosen = listing.rows[n-1];
    return this.choose(scope,peer,sender,chosen.id,await this.title(chosen),
      () => this.listings.get(key) === listing && Date.now() < listing.expires);
  }
  async choose(scope, peer, sender, id, title, valid) {
    const row = (await this.eligible()).find(r => r.id === id);
    if (!this.allowed(scope,peer,sender)) return '接管授权已变更。';
    if (!valid()) return '列表已失效，请重新查看列表。';
    if (!row) return '会话已不可接管，请重新查看列表。';
    if (this.hasActive(scope,peer) || this.manager.getSessionRecord(scope,peer)?.agent?.status === 'running')
      return '当前任务尚未结束，请完成后再切换。';
    const agent = this.manager.agents.get(id);
    if (this.byId(id) || (agent && agent.status !== 'idle')) return '目标会话忙碌，原选择未变。请稍后重试。';
    this.pins.set(keyOf(scope,peer), id);
    return '已选择 [' + row.workspace + '] ' + title + '。下一条消息将在原会话执行。发送 /exit 返回。';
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
        // Ordinary QQ sessions may use host defaults. A takeover must never
        // substitute the bot's preset or an unresolved host default.
        const composed = preset && await m.composePreset(preset);
        if (!composed || composed.agentPreset !== preset || typeof composed.setup !== 'function')
          throw Object.assign(new Error('不能确认原会话的 Agent 预设'), { code:'takeover-preset' });
        if (!this.allowed(scope,peer,sender) || this.pins.get(key) !== id) fail('接管授权已变更');
        handle = await m.resumeWithOwnershipRetry({ resumeSessionId: id, setup: composed.setup });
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
    this.pins.clear(); this.listings.clear(); this.resumeLists.clear(); this.workspaces.clear();
    for (const r of [...this.active.values()]) {
      r.ended = true;
      if (r.agent.status === 'idle') await this.release(r);
      else if (r.handle) void r.agent.whenIdle().then(()=>this.release(r)).catch(()=>{});
    }
  }
}

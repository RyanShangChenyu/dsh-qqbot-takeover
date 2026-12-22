import { commandHelp } from '../commands/command-help.js';
import { randomBytes } from 'node:crypto';
import { formatRelativeTime } from '../shared/utils.js';

const pageSize = 10;
const lifetime = 30 * 60_000;
const denied = '接管功能仅限单一私聊白名单管理员，且群聊关闭。';
const expired = '列表已失效，请发送 /resume 获取最新会话列表，编号有效 30 分钟。';
const help = commandHelp('resume');
const normalize = s => s.normalize('NFKC').toLowerCase();
const label = s => s.replace(/([\\*_~|])/g, '\\$1');

// QQ fills in the command on tap. Bind these shortcuts to the original list,
// while keeping a manually typed "/resume 2" relative to the newest list.
function shortcut(list, arg) {
  return '<qqbot-cmd-input text="/resume ' + arg + ' #' + list.token + '" show="/resume ' + arg + '"/>';
}

function show(list, page, pinned) {
  const pages = Math.ceil(list.rows.length / pageSize);
  if (page < 0 || page >= pages) return page < 0 ? '已经是第一页。' : '已经是最后一页。';
  const start = page * pageSize;
  const lines = ['**最近会话** · 第 ' + (page + 1) + '/' + pages + ' 页 · 共 ' + list.rows.length + ' 条'];
  for (const [index, row] of list.rows.slice(start, start + pageSize).entries()) {
    const n = start + index + 1;
    const mark = pinned === row.id ? ' 📌 当前' : '';
    lines.push(shortcut(list,n) + ' · ' + label(row.title) + mark + '  \n' +
      label(row.workspace) + ' · ' + formatRelativeTime(row.updated));
    list.shown.add(n);
  }
  list.page = page;
  const nav = [];
  if (page > 0) nav.push(shortcut(list,'prev'));
  if (page + 1 < pages) nav.push(shortcut(list,'next'));
  if (nav.length) lines.push(nav.join(' · '));
  lines.push('点选或发送 /resume ' + (start + 1) + ' 接管 · 编号有效 30 分钟\n/resume keyword 筛选 · /exit 退出');
  return lines.join('\n\n');
}

async function recent(t, terms) {
  const rows = await t.eligible();
  // DSH Desktop computes updatedAt from lastPromptAt, falling back to createdAt.
  const controller = t.manager.host.globalService('sessionController');
  const summaries = typeof controller?.list === 'function'
    ? new Map((await controller.list({}, AbortSignal.timeout(15000))).items.map(item => [String(item.sessionId), item]))
    : undefined;
  const result = [];
  for (const row of rows) {
    const item = summaries?.get(row.id);
    if (summaries && !item) continue;
    if (['side','subagent'].includes(row.snap.header.origin) || item?.formatStatus === 'migration-required') continue;
    const title = await t.title(row, item?.projections?.values?.title);
    const haystack = normalize(row.workspace + ' ' + title);
    if (!terms.every(term => haystack.includes(term))) continue;
    result.push({id:row.id, workspace:row.workspace, title, updated:item?.updatedAt ?? row.snap.header.createdAt});
  }
  return result.sort((a,b) => (b.updated ?? 0) - (a.updated ?? 0) || a.id.localeCompare(b.id));
}

export async function resume(t, scope, peer, sender, raw, key) {
  const allowed = () => t.allowed(scope,peer,sender);
  if (!allowed()) return denied;
  const arg = raw.trim();
  const pinned = t.pinned(scope,peer);
  if (/^help$/i.test(arg)) return help;
  if (/^current$/i.test(arg)) {
    if (!pinned) return '当前为普通 QQ 会话。发送 /resume 选择已有会话。';
    const row = (await t.eligible()).find(r => r.id === pinned);
    if (!row) return '所选会话已不可用。发送 /exit 返回或 /resume 重选。';
    const title = await t.title(row);
    if (!allowed()) return denied;
    if (pinned !== t.pinned(scope,peer)) return '当前选择已变化，请重新发送 /resume current。';
    return '当前接管 · ' + label(row.workspace) + '\n' + label(title) + '\n/exit 退出接管';
  }

  const command = /^(\d+|next|prev)(?:\s+#([0-9a-f]{10}))?$/i.exec(arg);
  if (command) {
    const list = t.resumeLists.get(key);
    const valid = () => list?.expires > Date.now() && list === t.resumeLists.get(key);
    if (!valid() || (command[2] && command[2] !== list.token)) return expired;
    const op = command[1].toLowerCase();
    if (op === 'next' || op === 'prev') return show(list, list.page + (op === 'next' ? 1 : -1), pinned);
    const n = Number(op);
    if (!list.shown.has(n)) return '请选择已展示的编号。发送 /resume 刷新，或 /resume next 翻页。';
    const row = list.rows[n-1];
    return t.choose(scope,peer,sender,row.id,label(row.title),valid);
  }

  const terms = normalize(arg.replace(/^"(.+)"$/, '$1').replace(/^“(.+)”$/, '$1')).split(/\s+/).filter(Boolean);
  const list = {token:randomBytes(5).toString('hex'), shown:new Set(), expires:0};
  t.resumeLists.set(key,list);
  const rows = await recent(t,terms);
  if (!allowed()) return denied;
  if (t.resumeLists.get(key) !== list) return '列表已更新，请使用最新列表。';
  if (!rows.length) {
    t.resumeLists.delete(key);
    return arg ? '没有匹配会话，请换个关键词或发送 /resume 查看全部。' : '没有可接管的已保存工作区会话。';
  }
  list.rows = rows;
  list.expires = Date.now() + lifetime;
  return show(list,0,t.pinned(scope,peer));
}

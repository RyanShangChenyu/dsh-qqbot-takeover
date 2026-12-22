import { readTail } from '../session/tail.js';
import { getScopePeer } from '../shared/index.js';
import { mediaKind, readPresentedMedia } from '../transport/presented-media.js';

const definitions = [
  ['sync', '查看接管会话的最近对话和附件'],
  ['media', '查看附件，例如 /media 2'],
  ['images', '查看图片，例如 /images 2'],
  ['videos', '查看视频，例如 /videos 2']
];

function visible(blocks) {
  if (!Array.isArray(blocks)) return '';
  return blocks.filter(b=>b?.type==='text' && typeof b.text==='string').map(b=>b.text).join('')
    .replace(/<environment_context>[\s\S]*?<\/environment_context>/gi,'')
    .replace(/(?:sk-[A-Za-z0-9_-]{18,}|Bearer\s+\S+|(?:api[_-]?key|password|secret|token)\s*[:=]\s*\S+)/gi,'[已隐藏]')
    .replace(/[<>]/g, c => c==='<' ? '&lt;' : '&gt;').trim().slice(0,200);
}

// Only complete turns of the chosen session. Never replay inherited events,
// partial generations, reasoning, tool output, or arbitrary paths in chat.
async function completedTurns(manager, row) {
  const store = manager.host.globalService('sessionPersistence');
  const events=await readTail(store,row);
  const turns=[];
  let turn;
  for (const {type,data} of events) {
    if (type==='turn/start') turn = {id:data.turn,user:'',answer:'',files:[]};
    if (!turn || (data?.turn != null && data.turn!==turn.id)) continue;
    if (type==='user/message' && data.source?.kind==='user') turn.user=visible(data.content);
    if (type==='tool/call') turn.answer='';
    if (type==='assistant/message') turn.answer=data.interrupted ? '' : visible(data.message?.content);
    if (type==='deliverables/presented' && Array.isArray(data.files)) {
      for (const file of data.files) {
        if (typeof file?.path==='string' && mediaKind(file.path)) turn.files.push(file.path);
      }
    }
    if (type==='turn/end') {
      if (data.reason?.kind==='completed') turns.push(turn);
      turn=undefined;
    }
  }
  return turns.slice(-6);
}

async function recent(ctx, manager, name) {
  const {scope,peerId} = getScopePeer(ctx);
  const t=manager.takeover;
  const allowed=()=>t.allowed(scope,peerId,ctx.message.senderId);
  if (!allowed()) return '仅限单一白名单私聊且群聊关闭。';
  const id=t.pinned(scope,peerId);
  if (!id) return '请先发送 /resume 选择已有会话。';
  const arg=(ctx.command?.raw ?? '').trim();
  if (arg && (name==='sync' || !/^[1-9]\d{0,5}$/.test(arg))) return '请用 /help '+name+' 查看用法。';
  const valid=()=>allowed() && t.pinned(scope,peerId)===id && !manager.isSessionArchived(id)
    && manager.modelResolver?.findSessionKey(id)===undefined;
  const row=(await t.eligible()).find(r=>r.id===id);
  if (!row || !valid()) return '会话不可用，请重新发送 /resume。';
  const turns=await completedTurns(manager,row);
  const lines=[];
  if (name==='sync') {
    for (const turn of turns.slice(-3)) {
      if (turn.user) lines.push('**你**\n'+turn.user);
      if (turn.answer) lines.push('**DSH**\n'+turn.answer);
    }
  }
  const kind = {images:'image',videos:'video'}[name];
  const files=[...new Set(turns.flatMap(turn=>turn.files))].filter(path=>!kind || mediaKind(path)===kind);
  const page=Number(arg || 1);
  const selected=files.slice((page-1)*3,page*3);
  if (files.length>page*3) lines.push('下一页 /'+(name==='sync'?'media':name)+' '+(page+1));
  if (!valid()) return '接管状态已变化，请重试。';
  if (lines.length) await ctx.bot.sendMarkdown(ctx.replyTarget,lines.join('\n\n'));
  if (!lines.length && !selected.length) return '暂无可发送的最近记录或附件。';
  let failed=0;
  for (const path of selected) {
    if (!valid()) break;
    try {
      const file=await readPresentedMedia(row.snap.header.cwd,path);
      if (!valid()) break;
      const fn=file.kind==='image'?'sendImage':'sendVideo';
      await ctx.bot[fn](ctx.replyTarget,{buffer:file.bytes});
    } catch { failed++; }
  }
  if (failed && valid()) return '部分附件不可发送，请检查文件路径、格式或大小。';
  return {kind:'noop'};
}

export function recentCommands({manager}) {
  return definitions.map(([name,description])=>({
    name, description, scope:'c2c', category:'agent',
    handler:ctx=>recent(ctx,manager,name).catch(()=>'无法读取最近记录，请检查原会话后重试。')
  }));
}

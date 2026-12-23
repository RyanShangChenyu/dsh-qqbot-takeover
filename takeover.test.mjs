import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Takeover } from './package/lib/session/takeover.js';
import { buildCommandList } from './package/lib/commands/index.js';
import { readTail } from './package/lib/session/tail.js';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TurnTracker } from './package/lib/transport/turn-tracker.js';
const scope='c2c', owner='fake-owner', peer=owner;
const target={scope,targetId:owner,msgId:'remote-msg'};
function controller(f) {
  const commands=buildCommandList({manager:f.manager,config:{textChunkLimit:3500}});
  const sent=[];
  const send=async (name,raw='')=>{
    const cmd=commands.find(c=>[c.name].flat().includes(name));
    const response=await cmd.handler({message:{kind:scope,senderId:owner},command:{raw},replyTarget:target,
      bot:{sendMarkdown:async(_,text)=>sent.push(text),
        sendImage:async()=>sent.push('IMAGE'),sendVideo:async()=>sent.push('VIDEO')}});
    if(typeof response==='string')sent.push(response);
    return sent.splice(0).join('\n');
  };
  return send;
}
test('help uses the shared English command catalog, aliases, filters and pinned routing',async()=>{
  const f=fixture(), send=controller(f);
  const menu=await send('help');
  assert.doesNotMatch(menu,/\/\p{Script=Han}/u);
  assert.equal(await send('bot-help'),menu);
  assert.match(await send('help','push'),/\/push all confirm/);
  assert.match(await send('help','视频'),/\/videos/);
  assert.match(await send('help','nonesuch'),/没有匹配/);
  assert.match(await send('workspace'),/Project B/);
  assert.match(await send('workspace','2'),/Desktop title B/);
  assert.match(await send('threads','1'),/Desktop title B/);
  await send('switch','1');
  assert.match(await send('status'),/Desktop title B/);
  assert.match(await send('bot-status'),/Desktop title B/);
  assert.match(await send('help','/RESUME'),/\/resume next/);
  assert.equal(f.t.pinned(scope,peer),'session-two');
  await send('exit');
  assert.equal(f.t.pinned(scope,peer),undefined);
});
test('stop only cancels a verified QQ turn of the selected session',async()=>{
  const f=fixture(), send=controller(f);
  await send('sessions','Project A');
  await send('switch','1');
  const record=await f.t.acquire(scope,peer,owner,target);
  let calls=0;
  f.agent.cancel=()=>calls++;
  f.agent.status='running';
  await send('stop');
  assert.equal(calls,0);
  record.qqTurn=true;
  await send('stop');
  assert.equal(calls,1);
  f.setAccess({c2cMode:'disabled'});
  await send('stop');
  assert.equal(calls,1);
});
test('readTail handles missing counts and skips inherited records',async()=>{
  const all=Array.from({length:1120},(_,i)=>i);
  let closed=0;
  const store={open:async()=>({inheritedEventCount:2,close:async()=>closed++,
    read:async(i,n)=>({events:all.slice(i,i+n)})})};
  assert.deepEqual(await readTail(store,{snap:{}}),all.slice(-512));
  all.length=6;
  assert.deepEqual(await readTail(store,{snap:{}}),[2,3,4,5]);
  assert.equal(closed,2);
});
test('manual history and media are private, scoped and restricted to completed turns',async t=>{
  const f=fixture(), send=controller(f);
  const dir=await mkdtemp(join(tmpdir(),'dsh-history-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  await writeFile(join(dir,'pic.png'),Buffer.from('89504e470d0a1a0a','hex'));
  const events=[
    {type:'turn/start',data:{turn:1}},
    {type:'user/message',data:{source:{kind:'user'},content:[{type:'text',text:'question'}]}},
    {type:'assistant/message',data:{message:{content:[{type:'text',text:'reply'},{type:'reasoning',text:'SECRET'}]}}},
    {type:'deliverables/presented',data:{files:[{path:'pic.png'}]}},
    {type:'turn/end',data:{reason:{kind:'completed'}}},
    {type:'turn/start',data:{turn:2}},
    {type:'assistant/message',data:{message:{content:[{type:'text',text:'PRIVATE'}]}}},
    {type:'turn/end',data:{reason:{kind:'aborted'}}}
  ];
  const rows=await f.services.sessionPersistence.list();
  rows[0].header.cwd=dir;
  rows[0].eventCount=events.length;
  await send('sessions','Project A');
  await send('switch','1');
  f.services.sessionPersistence.open=async()=>({read:async()=>({events}),close:async()=>{}});
  const sync=await send('sync');
  assert.match(sync,/question[\s\S]*reply[\s\S]*IMAGE/);
  assert.doesNotMatch(sync,/SECRET|PRIVATE/);
  assert.equal(await send('images'),'IMAGE');
  assert.doesNotMatch(await send('videos'),/IMAGE/);
  f.setAccess({c2cMode:'disabled'});
  assert.doesNotMatch(await send('sync'),/question|reply|IMAGE/);
});
function fixture(){
 let access={c2cMode:'allowlist',c2cAllow:[owner],groupMode:'disabled'};
 let disposed=0, resumes=0, closed=0;
 const agent={id:'session-one',status:'idle'};
 const rows=[
  {header:{id:'session-one'}, eventCount:1},
  {header:{id:'session-two'}, eventCount:1},
  {header:{id:'archived'}, eventCount:1},
  {header:{id:'qq-session'}, eventCount:1},
  {header:{id:'mapped'}, eventCount:1},
 ];
 const services={
 workspaceRegistry:{list:()=>[{title:'Project A',path:'C:/test-a',sessionIds:['session-one','archived','mapped']},{title:'Project B',path:'C:/test-b',sessionIds:['session-two']},{title:'QQBot',path:'C:/scratch',sessionIds:['qq-session']}]},
 sessionPersistence:{list:async()=>rows,open:async(id,mode)=>{assert.equal(mode,'read');return {read:async()=>({events:[{type:'session/title',data:{title:id==='session-one'?'Desktop title A':'Desktop title B'}},{type:'user/message',data:{content:'UNSHARED PRIVATE CHAT'}}]}),close:async()=>{closed++}}}},
 };
 const manager={
  accountAccess:{currentAccess:()=>access,commandAccessError:()=>undefined},
  host:{globalService:n=>services[n]},
  modelResolver:{findSessionKey:id=>id==='mapped'?'qqbot:other':undefined},
  isSessionArchived:id=>id==='archived',
  agents:{get:id=>id===agent.id?agent:undefined},getSessionRecord:()=>undefined,
  sessionKey:()=> 'original-qq-key',
  resolvePersistedPreset:async id=>id==='session-two'?'original-custom-preset':undefined,
  composePreset:async id=>{assert.equal(id,'original-custom-preset');return {agentPreset:id,setup:()=>{}}},
  resumeWithOwnershipRetry:async opts=>{resumes++;assert.equal(opts.resumeSessionId,'session-two');assert.ok(opts.setup);assert.equal('agentOptions' in opts,false);return {agent:{id:opts.resumeSessionId,status:'idle'},dispose:async()=>{disposed++}}}
 };
 const t=new Takeover(manager); manager.takeover=t; manager.findBySessionId=id=>t.byId(id);
 return {t,agent,manager,services,stats:()=>({resumes,disposed,closed}),setAccess:a=>{access=a}};
}

test('closed takeover never substitutes a missing or different preset',async()=>{
  for (const invalid of [{},{agentPreset:'original-custom-preset'},{agentPreset:'default',setup:()=>{}}]) {
    const f=fixture();
    await f.t.list(scope,peer,owner,'Project B');
    await f.t.select(scope,peer,owner,'1');
    f.manager.composePreset=async()=>invalid;
    await assert.rejects(f.t.acquire(scope,peer,owner,target),{code:'takeover-preset'});
    assert.equal(f.stats().resumes,0);
    assert.equal(f.t.hasActive(scope,peer),false);
  }
});
test('revoking the owner while resolving a preset prevents opening a handle',async()=>{
  const f=fixture();
  await f.t.list(scope,peer,owner,'Project B');
  await f.t.select(scope,peer,owner,'1');
  f.manager.composePreset=async id=>{
    f.setAccess({c2cMode:'allowlist',groupMode:'disabled',c2cAllow:['other']});
    return {agentPreset:id,setup:()=>{}};
  };
  await assert.rejects(f.t.acquire(scope,peer,owner,target),/授权/);
  assert.equal(f.stats().resumes,0);
});

function picker() {
  const f = fixture();
  const now = Date.now();
  const items = ['session-one','session-two','archived','mapped','qq-session'].map((sessionId,i)=>({
    sessionId, updatedAt:now-(10-i)*60000,
    projections:{values:{title:i===1?'2026 *Beta* <qqbot-cmd-input>':'Alpha '+sessionId}}
  }));
  f.services.sessionController = {list:async()=>({items})};
  return {...f, items, resume:(arg='')=>f.t.resume(scope,peer,owner,arg)};
}

test('resume orders by desktop activity, limits visibility and searches titles and workspaces only', async()=>{
  const f = picker();
  const page = await f.resume();
  assert.match(page,/第 1\/1 页 · 共 2 条/);
  assert.ok(page.indexOf('2026') < page.indexOf('Alpha'));
  assert.doesNotMatch(page,/archived|mapped|qq-session|UNSHARED|<qqbot-cmd-input>/);
  assert.equal(f.stats().closed,0);
  assert.match(await f.resume('ｂＥＴａ project B'),/共 1 条/);
  assert.match(await f.resume('"2026"'),/Project B/);
  assert.equal(f.t.pinned(scope,peer),undefined);
  assert.match(await f.resume('UNSHARED'),/没有匹配/);
  assert.match(await f.resume('1'),/失效/);
});

test('resume freezes numbers between pages and rejects unseen, stale and expired choices',async()=>{
  const f=picker();
  const rows=await f.services.sessionPersistence.list();
  const workspaces=f.services.workspaceRegistry.list();
  f.services.workspaceRegistry.list=()=>workspaces;
  for(let i=0;i<10;i++){
    const id='extra-'+i;
    rows.push({header:{id}});
    workspaces[0].sessionIds.push(id);
    f.items.push({sessionId:id,updatedAt:10000-i,projections:{values:{title:id}}});
  }
  const first=await f.resume();
  const button=first.match(/text="\/resume (1 #[a-f0-9]+)"/)[1];
  assert.match(first,/第 1\/2 页/);
  assert.match(await f.resume('11'),/已展示/);
  f.items[0].updatedAt=Date.now();
  assert.match(await f.resume('next'),/resume 11 .*extra-8/);
  assert.match(await f.resume('next'),/最后一页/);
  assert.match(await f.resume('prev'),/第 1\/2 页/);
  assert.match(await f.resume('11'),/extra-8/);
  await f.t.list(scope,peer,owner,'Project A');
  assert.match(await f.resume(button),/Project B/);
  assert.match(await f.resume(),/📌 当前/);
  assert.match(await f.resume(button),/失效/);
  assert.equal(f.t.pinned(scope,peer),'session-two');
  assert.match(await f.t.select(scope,peer,owner,'1'),/Project A/);
  f.t.resumeLists.get(scope+':'+peer).expires=Date.now();
  assert.match(await f.resume('1'),/失效/);
  assert.match(await f.resume('next'),/失效/);
});

test('resume routes the next turn to the original session, rejects busy and archived choices',async()=>{
  const f=picker();
  await f.resume();
  await f.resume('1');
  const r=await f.t.acquire(scope,peer,owner,target);
  assert.equal(r.sessionId,'session-two');
  assert.match(await f.resume('2'),/尚未结束/);
  await f.t.release(r);
  f.agent.status='running';
  assert.match(await f.resume('2'),/忙碌/);
  f.agent.status='idle';
  f.manager.isSessionArchived=id=>id==='session-one';
  assert.match(await f.resume('2'),/不可接管/);
  assert.equal(f.t.pinned(scope,peer),'session-two');
});

test('resume denies groups, other peers, revoked access and racing refreshes',async()=>{
  const f=picker();
  assert.match(await f.t.resume('group',peer,owner,''),/仅限/);
  assert.match(await f.t.resume(scope,'other',owner,''),/仅限/);
  await f.resume();
  const selecting=f.resume('1');
  await f.resume('Alpha');
  assert.match(await selecting,/失效/);
  const changed=f.resume('1');
  f.setAccess({c2cMode:'disabled'});
  assert.match(await changed,/授权/);
  assert.equal(f.t.pinned(scope,peer),undefined);
  const g=picker();
  const reading=g.resume();
  g.setAccess({c2cMode:'disabled'});
  assert.match(await reading,/仅限/);
});

test('commands deliver markdown, stay accessible while pinned, and exit to QQ',async()=>{
  const f=fixture();
  const sent=[];
  const commands=buildCommandList({manager:f.manager,config:{textChunkLimit:3500}});
  async function send(name,raw=''){
    const cmd=commands.find(c=>c.name===name);
    return cmd.handler({message:{kind:scope,senderId:owner},command:{raw},replyTarget:target,
      bot:{sendMarkdown:async(_,text)=>sent.push(text)}});
  }
  assert.deepEqual(await send('resume'),{kind:'noop'});
  assert.match(sent.pop(),/Desktop title A/);
  await send('resume','2');
  assert.equal(f.t.pinned(scope,peer),'session-two');
  await send('resume','current');
  assert.match(sent.pop(),/Desktop title B/);
  assert.match(await send('model'),/先 \/exit/);
  await send('resume','1');
  assert.equal(f.t.pinned(scope,peer),'session-one');
  assert.match(await send('exit'),/已回到/);
  assert.equal(f.t.pinned(scope,peer),undefined);
  await send('resume','current');
  assert.match(sent.pop(),/普通 QQ/);
});
test('only exact single owner, private, group disabled',async()=>{const f=fixture();assert.equal(f.t.allowed(scope,peer,owner),true);assert.equal(f.t.allowed('group',peer,owner),false);assert.equal(f.t.allowed(scope,'outsider','outsider'),false);f.setAccess({c2cMode:'open',c2cAllow:[owner],groupMode:'disabled'});assert.equal(f.t.allowed(scope,peer,owner),false);assert.match(await f.t.list(scope,peer,owner,''),/仅限/);});
test('list registered eligible titles only, excludes QQBot, archived, mappings, private text',async()=>{const f=fixture();const answer=await f.t.list(scope,peer,owner,'all');assert.match(answer,/Desktop title A/);assert.match(answer,/Desktop title B/);assert.doesNotMatch(answer,/UNSHARED|archived|qq-session|mapped/);assert.equal(f.stats().closed,2);assert.match(await f.t.list(scope,peer,owner,'Project B'),/Desktop title B/);});
test('validate selection, route to real live agent, never create new, clear on return',async()=>{const f=fixture();assert.match(await f.t.select(scope,peer,owner,'1'),/失效/);await f.t.list(scope,peer,owner,'');assert.match(await f.t.select(scope,peer,owner,'1'),/已选择/);const r=await f.t.acquire(scope,peer,owner,target);assert.equal(r.agent,f.agent);assert.equal(f.stats().resumes,0);assert.equal(f.t.byId('session-one'),r);assert.equal(f.t.byAgent(f.agent),undefined);assert.match(await f.t.select(scope,peer,owner,'main'),/尚未结束/);await f.t.release(r);assert.equal(f.stats().disposed,0);assert.equal(f.t.byId('session-one'),undefined);assert.match(await f.t.select(scope,peer,owner,'main'),/已回到/);assert.equal(f.t.pinned(scope,peer),undefined);});
test('resumes exact closed session, preserves preset, releases only owned idle handle',async()=>{const f=fixture();await f.t.list(scope,peer,owner,'Project B');await f.t.select(scope,peer,owner,'1');const r=await f.t.acquire(scope,peer,owner,target);assert.equal(r.agent.id,'session-two');assert.equal(f.stats().resumes,1);await f.t.release(r);assert.equal(f.stats().disposed,1);});
test('busy or deleted target rejects without fallback',async()=>{const f=fixture();await f.t.list(scope,peer,owner,'Project A');await f.t.select(scope,peer,owner,'1');f.agent.status='running';await assert.rejects(f.t.acquire(scope,peer,owner,target),error=>error.code==='session-busy');f.agent.status='idle';f.services.workspaceRegistry.list=()=>[];await assert.rejects(f.t.acquire(scope,peer,owner,target));assert.equal(f.stats().resumes,0);});
test('only exact QQ remote turn delivered; no desktop turn, no stale route',async()=>{const f=fixture();await f.t.list(scope,peer,owner,'Project A');await f.t.select(scope,peer,owner,'1');const r=await f.t.acquire(scope,peer,owner,target);r.messageId='inbound-id';const inputs={has:id=>id==='inbound-id',release:()=>{}};const tracker=new TurnTracker(f.manager,inputs,{externalTurns:'all'},{info:()=>{}});assert.equal(tracker.begin(r.sessionId,1),true);assert.equal(tracker.planFor(r.sessionId),undefined);tracker.note(r.sessionId,{id:'desktop-id',source:{kind:'user'}});assert.equal(tracker.planFor(r.sessionId),undefined);tracker.end(r.sessionId);tracker.begin(r.sessionId,2);tracker.note(r.sessionId,{id:'inbound-id',source:{kind:'user'}});assert.equal(tracker.planFor(r.sessionId)?.target,target);assert.equal(f.t.byAgent(f.agent),r);f.setAccess({c2cMode:'disabled',groupMode:'disabled',c2cAllow:[owner]});assert.equal(tracker.planFor(r.sessionId),undefined);f.t.finish(r.sessionId);assert.equal(f.t.byId(r.sessionId),undefined);await f.t.release(r);});
test('deny revoked owner before acquire; no credential or session mutation',async()=>{const f=fixture();await f.t.list(scope,peer,owner,'');await f.t.select(scope,peer,owner,'1');f.setAccess({c2cMode:'allowlist',groupMode:'disabled',c2cAllow:['new-owner']});await assert.rejects(f.t.acquire(scope,peer,owner,target));assert.equal(f.stats().resumes,0);});

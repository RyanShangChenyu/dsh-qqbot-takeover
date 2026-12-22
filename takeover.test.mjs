import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Takeover } from './package/lib/session/takeover.js';
import { TurnTracker } from './package/lib/transport/turn-tracker.js';
const scope='c2c', owner='fake-owner', peer=owner;
const target={scope,targetId:owner,msgId:'remote-msg'};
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
  composePreset:async id=>{assert.equal(id,'original-custom-preset');return {setup:()=>{}}},
  resumeWithOwnershipRetry:async opts=>{resumes++;assert.equal(opts.resumeSessionId,'session-two');assert.ok(opts.setup);assert.equal('agentOptions' in opts,false);return {agent:{id:opts.resumeSessionId,status:'idle'},dispose:async()=>{disposed++}}}
 };
 const t=new Takeover(manager); manager.takeover=t; manager.findBySessionId=id=>t.byId(id);
 return {t,agent,manager,services,stats:()=>({resumes,disposed,closed}),setAccess:a=>{access=a}};
}
test('only exact single owner, private, group disabled',async()=>{const f=fixture();assert.equal(f.t.allowed(scope,peer,owner),true);assert.equal(f.t.allowed('group',peer,owner),false);assert.equal(f.t.allowed(scope,'outsider','outsider'),false);f.setAccess({c2cMode:'open',c2cAllow:[owner],groupMode:'disabled'});assert.equal(f.t.allowed(scope,peer,owner),false);assert.match(await f.t.list(scope,peer,owner,''),/仅限/);});
test('list registered eligible titles only, excludes QQBot, archived, mappings, private text',async()=>{const f=fixture();const answer=await f.t.list(scope,peer,owner,'all');assert.match(answer,/Desktop title A/);assert.match(answer,/Desktop title B/);assert.doesNotMatch(answer,/UNSHARED|archived|qq-session|mapped/);assert.equal(f.stats().closed,2);assert.match(await f.t.list(scope,peer,owner,'Project B'),/Desktop title B/);});
test('validate selection, route to real live agent, never create new, clear on return',async()=>{const f=fixture();assert.match(await f.t.select(scope,peer,owner,'1'),/失效/);await f.t.list(scope,peer,owner,'');assert.match(await f.t.select(scope,peer,owner,'1'),/已选择/);const r=await f.t.acquire(scope,peer,owner,target);assert.equal(r.agent,f.agent);assert.equal(f.stats().resumes,0);assert.equal(f.t.byId('session-one'),r);assert.equal(f.t.byAgent(f.agent),undefined);assert.match(await f.t.select(scope,peer,owner,'main'),/尚未结束/);await f.t.release(r);assert.equal(f.stats().disposed,0);assert.equal(f.t.byId('session-one'),undefined);assert.match(await f.t.select(scope,peer,owner,'main'),/已回到/);assert.equal(f.t.pinned(scope,peer),undefined);});
test('resumes exact closed session, preserves preset, releases only owned idle handle',async()=>{const f=fixture();await f.t.list(scope,peer,owner,'Project B');await f.t.select(scope,peer,owner,'1');const r=await f.t.acquire(scope,peer,owner,target);assert.equal(r.agent.id,'session-two');assert.equal(f.stats().resumes,1);await f.t.release(r);assert.equal(f.stats().disposed,1);});
test('busy or deleted target rejects without fallback',async()=>{const f=fixture();await f.t.list(scope,peer,owner,'Project A');await f.t.select(scope,peer,owner,'1');f.agent.status='running';await assert.rejects(f.t.acquire(scope,peer,owner,target),error=>error.code==='session-busy');f.agent.status='idle';f.services.workspaceRegistry.list=()=>[];await assert.rejects(f.t.acquire(scope,peer,owner,target));assert.equal(f.stats().resumes,0);});
test('only exact QQ remote turn delivered; no desktop turn, no stale route',async()=>{const f=fixture();await f.t.list(scope,peer,owner,'Project A');await f.t.select(scope,peer,owner,'1');const r=await f.t.acquire(scope,peer,owner,target);r.messageId='inbound-id';const inputs={has:id=>id==='inbound-id',release:()=>{}};const tracker=new TurnTracker(f.manager,inputs,{externalTurns:'all'},{info:()=>{}});assert.equal(tracker.begin(r.sessionId,1),true);assert.equal(tracker.planFor(r.sessionId),undefined);tracker.note(r.sessionId,{id:'desktop-id',source:{kind:'user'}});assert.equal(tracker.planFor(r.sessionId),undefined);tracker.end(r.sessionId);tracker.begin(r.sessionId,2);tracker.note(r.sessionId,{id:'inbound-id',source:{kind:'user'}});assert.equal(tracker.planFor(r.sessionId)?.target,target);assert.equal(f.t.byAgent(f.agent),r);f.setAccess({c2cMode:'disabled',groupMode:'disabled',c2cAllow:[owner]});assert.equal(tracker.planFor(r.sessionId),undefined);f.t.finish(r.sessionId);assert.equal(f.t.byId(r.sessionId),undefined);await f.t.release(r);});
test('deny revoked owner before acquire; no credential or session mutation',async()=>{const f=fixture();await f.t.list(scope,peer,owner,'');await f.t.select(scope,peer,owner,'1');f.setAccess({c2cMode:'allowlist',groupMode:'disabled',c2cAllow:['new-owner']});await assert.rejects(f.t.acquire(scope,peer,owner,target));assert.equal(f.stats().resumes,0);});

import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {AutoPush} from './package/lib/transport/auto-push.js';
const A='session-a',B='session-b',Q='qq-session',owner='mock-owner';
function fixture(dir=mkdtempSync(join(tmpdir(),'autopush-'))){
 let access={c2cMode:'allowlist',c2cAllow:[owner],groupMode:'disabled'};
 const sent=[],pins=new Map(),active=new Set();
 const ws=[{title:'QQ-DSH-Takeover-Test',sessionIds:[A]},{title:'Other',sessionIds:[B]},{title:'QQBot',sessionIds:[Q]}];
 const manager={config:{appId:'mock-app'},accountAccess:{currentAccess:()=>access},
 takeover:{allowed:(s,p,u)=>s==='c2c'&&p===u&&access.c2cMode==='allowlist'&&access.groupMode==='disabled'&&access.c2cAllow.length===1&&access.c2cAllow[0]===u,hasActive:()=>false,eligible:async()=>[{id:A},{id:B}],pins},
 isSessionArchived:()=>false,modelResolver:{findSessionKey:id=>id===Q?'qqbot:owner':undefined},findBySessionId:id=>active.has(id)?{}:undefined,getSessionRecord:()=>undefined,
 host:{globalService:n=>n==='workspaceRegistry'?{list:()=>ws}:n==='sessionTitle'?{get:s=>({title:s.header.id+' title'})}:undefined}};
 const bot={sendMarkdown:async(target,text)=>{sent.push({target,text});return {id:'m'+sent.length,ext_info:{ref_idx:'r'+sent.length}}}};
 const inputs={has:id=>id==='remote-message'};
 const push=new AutoPush(manager,bot,inputs,dir,{warn:()=>{}});
 const ev=(id,type,data)=>push.observe({header:{id}},{type,data});
 const start=id=>ev(id,'turn/start',{turn:1});
 const answer=(id,text)=>ev(id,'assistant/message',{turn:1,message:{content:[{type:'reasoning',text:'PRIVATE REASONING'},{type:'text',text}]}});
 const end=(id,reason='completed')=>ev(id,'turn/end',{turn:1,reason:{kind:reason}});
 const set=arg=>push.command('c2c',owner,owner,arg);
 const quote=(ref,text,sender=owner)=>push.quote('c2c',sender,sender,{refMsgIdx:ref},{rawContent:text});
 return {push,manager,bot,inputs,dir,ws,sent,active,pins,start,answer,end,set,quote,ev,setAccess:a=>{access=a}};
}
test('off by default, all requires explicit confirm, exact private owner',async()=>{const f=fixture();f.start(A);f.answer(A,'example');f.end(A);await f.push.queue;assert.equal(f.sent.length,0);assert.match(f.set('all'),/确认/);assert.equal(f.push.state.mode,'off');assert.match(f.push.command('group',owner,owner,'all confirm'),/仅限/);assert.match(f.push.command('c2c','stranger','stranger','all confirm'),/仅限/);});
test('test mode only pushes test workspace, final visible text, never intermediate or reasoning',async()=>{const f=fixture();f.set('test');for(const id of [A,B,Q]){f.start(id);f.answer(id,'INTERMEDIATE');f.ev(id,'tool/call',{turn:1});f.answer(id,'FINAL '+id);f.end(id);}await f.push.queue;assert.equal(f.sent.length,1);assert.match(f.sent[0].text,/FINAL session-a/);assert.doesNotMatch(f.sent[0].text,/INTERMEDIATE|PRIVATE REASONING|session-b/);assert.equal(f.sent[0].target.targetId,owner);});
test('all mode interleaved sessions map exact ref independently and quote changes target',async()=>{const f=fixture();f.set('all confirm');f.start(A);f.start(B);f.answer(B,'world B');f.answer(A,'world A');f.end(B);f.end(A);await f.push.queue;assert.equal(f.sent.length,2);assert.equal((await f.quote('r1')).id,B);assert.equal(f.pins.get('c2c:'+owner),B);assert.equal((await f.quote('r2')).id,A);assert.equal(f.pins.get('c2c:'+owner),A);assert.equal((await f.quote('m1')).id,B);});
test('fallback reference token works only on known push; unrecognized/forged tags are rejected',async()=>{const f=fixture();f.set('test');f.start(A);f.answer(A,'hello');f.end(A);await f.push.queue;const quoted=f.sent[0].text;assert.equal((await f.quote('unknown-ref',quoted)).id,A);assert.ok((await f.quote('unknown-ref','DSH-0000000000000000')).error);assert.equal((await f.quote('unrelated','some other chat')).handled,false);});
test('no duplicate push for QQ-origin, active takeover, QQBot or error/aborted turn',async()=>{const f=fixture();f.set('all confirm');f.start(A);f.ev(A,'user/message',{id:'remote-message'});f.answer(A,'remote');f.end(A);f.active.add(B);f.start(B);f.answer(B,'remote takeover');f.end(B);f.active.delete(B);f.start(Q);f.answer(Q,'QQ only');f.end(Q);f.start(A);f.answer(A,'partial');f.end(A,'aborted');await f.push.queue;assert.equal(f.sent.length,0);});
test('revocation, off and workspace changes suppress future push and quote',async()=>{const f=fixture();f.set('all confirm');f.start(A);f.answer(A,'yes');f.end(A);await f.push.queue;f.setAccess({c2cMode:'open',c2cAllow:[owner],groupMode:'disabled'});assert.ok((await f.quote('r1')).error);f.start(B);f.answer(B,'not authorized');f.end(B);await f.push.queue;assert.equal(f.sent.length,1);f.setAccess({c2cMode:'allowlist',c2cAllow:[owner],groupMode:'disabled'});f.ws.splice(0,1);assert.ok((await f.quote('r1')).error);f.set('off');assert.ok((await f.quote('r1',f.sent[0].text)).error);});
test('mode and metadata-only reference index survive restart, no assistant text on disk',async()=>{const f=fixture();f.set('all confirm');f.start(A);f.answer(A,'PRIVATE MODEL CONTENT');f.end(A);await f.push.queue;const file=join(f.dir,'qq-takeover-autopush.json');assert.doesNotMatch(readFileSync(file,'utf8'),/PRIVATE MODEL CONTENT/);const p2=new AutoPush(f.manager,f.bot,f.inputs,f.dir,{warn:()=>{}});assert.equal(p2.state.mode,'all');assert.equal((await p2.quote('c2c',owner,owner,{refMsgIdx:'r1'},{})).id,A);});
test('suppress late queued push after immediate off and unknown reference cross-user',async()=>{const f=fixture();f.set('all confirm');f.start(B);f.answer(B,'pending');f.end(B);f.set('off');await f.push.queue;assert.equal(f.sent.length,0);f.set('test');f.start(A);f.answer(A,'one');f.end(A);await f.push.queue;assert.ok((await f.quote('r1',f.sent[0].text,'not-owner')).error);});

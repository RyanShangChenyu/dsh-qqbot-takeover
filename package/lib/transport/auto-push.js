import { readPresentedMedia, mediaKind } from './presented-media.js';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

const MAX_MAP=1200, TTL=7*24*60*60*1000, MAX_CHARS=24000, CHUNK=2200;
const testWorkspace='qq-dsh-takeover-test';
const label=s=>String(s??'').replace(/[\r\n\t<>]/g,' ').trim().slice(0,90);
const tokenOf=text=>String(text??'').match(/DSH-([A-F0-9]{16})/i)?.[1]?.toUpperCase();
const safeText=s=>s.replace(/<\/?qqbot-[^>\r\n]{0,1000}>/gi, x=>x.replaceAll('<','&lt;').replaceAll('>','&gt;'));
export class AutoPush {
  constructor(manager,bot,inputs,profileDir,logger){
    this.manager=manager;this.bot=bot;this.inputs=inputs;this.logger=logger;
    this.file=profileDir?join(profileDir,'qq-takeover-autopush.json'):undefined;
    this.turns=new Map();this.state={v:1,mode:'off',owner:'',appId:String(manager.config?.appId??''),entries:[]};
    this.queue=Promise.resolve();this.pending=0;this.disposed=false;this.generation=0;
    if(this.file) try {
      const raw=JSON.parse(readFileSync(this.file,'utf8'));
      if(raw.v===1&&raw.appId===this.state.appId&&raw.owner===this.owner()&&['off','test','all'].includes(raw.mode)&&Array.isArray(raw.entries)){
        this.state={v:1,mode:raw.mode,owner:raw.owner,appId:raw.appId,entries:raw.entries.filter(e=>typeof e?.id==='string'&&typeof e?.token==='string'&&Array.isArray(e?.refs)&&Number.isFinite(e?.at)).slice(-MAX_MAP)};
        this.prune();
      }
    } catch { /* fail closed; no config means off */ }
  }
  owner(){
    try {
      const a=this.manager.accountAccess?.currentAccess?.();
      if(a?.c2cMode!=='allowlist'||a?.groupMode!=='disabled'||!Array.isArray(a.c2cAllow)||a.c2cAllow.length!==1)return undefined;
      const p=a.c2cAllow[0];
      return this.manager.takeover.allowed('c2c',p,p)?p:undefined;
    }catch{return undefined}
  }
  authorized(){return !this.disposed&&this.state.mode!=='off'&&this.owner()===this.state.owner&&!!this.state.owner}
  prune(){const now=Date.now();this.state.entries=this.state.entries.filter(e=>now-e.at<TTL&&now-e.at>=0).slice(-MAX_MAP)}
  save(){
    if(!this.file)throw Error('Profile directory is unavailable');
    this.prune(); const tmp=this.file+'.tmp-'+randomBytes(6).toString('hex');
    try{writeFileSync(tmp,JSON.stringify(this.state),{encoding:'utf8',mode:0o600,flag:'wx'});renameSync(tmp,this.file);}catch(e){try{unlinkSync(tmp)}catch{};throw e}
  }
  command(scope,peer,sender,raw){
    if(!this.manager.takeover.allowed(scope,peer,sender))return '推送仅限私聊单一白名单，且群聊关闭。';
    const arg=raw.trim().replace(/\s+/g,' ').toLowerCase();
    if(!arg||arg==='status')return '自动推送状态：'+(this.authorized()?(this.state.mode==='all'?'全部工作区':'仅验收工作区'):'关闭')+'。/push test 仅验收；/push all confirm 开启全部工作区；/push off 关闭。';
    if(arg==='all')return '这会把所有已登记的非 QQ 工作区未来完成的可见文字回复及明确交付的图片、视频发送到你的私人 QQ，可能包含工作内容。确认请发 /push all confirm；仅验收用 /push test。';
    const mode=arg==='test'?'test':arg==='all confirm'?'all':arg==='off'?'off':undefined;
    if(!mode)return '用法：/push status | /push test | /push all confirm | /push off';
    const previous=this.state;
    this.state={...previous,owner:sender,mode,entries:mode==='off'?[]:previous.owner===sender?previous.entries:[]};
    try{this.save()}catch{this.state=previous;return '无法安全保存推送设置，未变更。'}
    this.generation++;this.turns.clear();
    return mode==='off'?'已关闭自动推送和旧引用路由。':mode==='test'?'已开启仅验收工作区的新回复推送。':'已开启所有工作区的新回复推送（推送已完成的文字回复及明确交付的图片、视频，不含工具日志或其他文件）。';
  }
  workspaceFor(id){
    try {
      if(this.manager.isSessionArchived(id)||this.manager.modelResolver?.findSessionKey(id)!==undefined)return undefined;
      const ws=this.manager.host.globalService('workspaceRegistry');
      for(const w of ws?.list?.()??[]){
        const name=label(w.title)||label(w.path);
        if(name.toLowerCase()==='qqbot'||!w.sessionIds?.some(s=>String(s)===id))continue;
        if(this.state.mode==='test'&&name.toLowerCase()!==testWorkspace)continue;
        if(this.state.mode==='all'||this.state.mode==='test')return name;
      }
    }catch{}
  }
  observe(session,raw){
    try{
      const id=String(session?.header?.id??'');
      const seq=raw?.data?.turn;
      if(!id||(!Number.isSafeInteger(seq)&&raw.type!=='user/message'))return;
      if(raw.type==='turn/start'){
        this.turns.delete(id);
        if(!this.authorized()||!this.workspaceFor(id)||this.manager.findBySessionId(id))return;
        if(this.turns.size>=300)return;
        this.turns.set(id,{seq,text:'',files:[],cwd:session.header.cwd,remote:false,generation:this.generation,owner:this.state.owner});
        return;
      }
      const t=this.turns.get(id);
      if(!t||(Number.isSafeInteger(seq)&&t.seq!==seq))return;
      if(this.manager.findBySessionId(id))t.remote=true;
      if(raw.type==='user/message'){
        const mid=raw.data?.id??raw.data?.message?.id;
        if(typeof mid==='string'&&this.inputs.has(mid))t.remote=true;
      }
      if(raw.type==='deliverables/presented'&&Array.isArray(raw.data?.files)){
        for(const f of raw.data.files){if(typeof f?.path==='string'&&mediaKind(f.path)&&!t.files.includes(f.path)&&t.files.length<20)t.files.push(f.path)}
      }
      if(raw.type==='tool/call')t.text='';
      if(raw.type==='assistant/message'&&Array.isArray(raw.data?.message?.content)&&!raw.data.interrupted){
        const s=raw.data.message.content.filter(b=>b?.type==='text'&&typeof b.text==='string').map(b=>b.text).join('');
        t.text=s.trim().slice(0,MAX_CHARS+1);
      }
      if(raw.type==='turn/end'){
        this.turns.delete(id);
        if(t.remote||(!t.text&&!t.files.length)||raw.data?.reason?.kind!=='completed'||!this.authorized()||t.generation!==this.generation||!this.workspaceFor(id))return;
        let title='会话 '+id.slice(-8);
        try{title=label(this.manager.host.globalService('sessionTitle')?.get?.(session)?.title)||title}catch{}
        if(this.pending>=30){this.logger.warn('QQ push queue full; skipped one completed reply');return;}
        this.pending++;
        this.queue=this.queue.then(()=>this.push(id,title,t)).catch(()=>{this.logger.warn('QQ proactive reply failed (no message content logged)')}).finally(()=>{this.pending--});
      }
    }catch{this.logger.warn('QQ proactive observer skipped an event')}
  }
  async push(id,title,t){
    if(!this.authorized()||this.generation!==t.generation||t.owner!==this.state.owner||!this.workspaceFor(id))return;
    const token=randomBytes(8).toString('hex').toUpperCase();
    const chars=Array.from(safeText(t.text||'已生成媒体交付物。'));
    const truncated=chars.length>MAX_CHARS;
    const p=chars.slice(0,MAX_CHARS);
    const parts=[];
    for(let i=0;i<p.length;i+=CHUNK)parts.push(p.slice(i,i+CHUNK).join(''));
    if(truncated)parts[parts.length-1]+='\n（此回复较长，QQ 推送已截断，可引用继续提问。）';
    for(let i=0;i<parts.length;i++){
      const workspace=this.workspaceFor(id);
      if(!this.authorized()||this.generation!==t.generation||t.owner!==this.state.owner||!workspace)return;
      const header='【DSH 新回复｜'+workspace+'｜'+title+'】'+(parts.length>1?' '+(i+1)+'/'+parts.length:'')+'\n引用本条即可接管 · DSH-'+token+'\n\n';
      const response=await this.bot.sendMarkdown({scope:'c2c',targetId:t.owner},header+parts[i]);
      if(this.generation!==t.generation||!this.authorized())return;
      const refs=[response?.id,response?.ext_info?.ref_idx].filter(x=>typeof x==='string'&&x);
      this.remember(id,token,refs,t);
    }
    let missed=0;
    for(const [index,path] of t.files.entries()){
      if(!this.authorized()||this.generation!==t.generation||t.owner!==this.state.owner||!this.workspaceFor(id))return;
      if(index>=4){missed++;continue;}
      try{
        const file=await readPresentedMedia(t.cwd,path);
        if(!this.authorized()||this.generation!==t.generation||t.owner!==this.state.owner||!this.workspaceFor(id))return;
        const caption='【DSH 媒体｜'+label(file.name)+'】 DSH-'+token;
        const fn=file.kind==='image'?'sendImage':'sendVideo';
        const result=await this.bot[fn]({scope:'c2c',targetId:t.owner},{buffer:file.bytes},{content:caption});
        if(!this.authorized()||this.generation!==t.generation)return;
        if(!result?.message){missed++;continue;}
        const refs=[result.message.id,result.message.ext_info?.ref_idx].filter(x=>typeof x==='string'&&x);
        this.remember(id,token,refs,t);
      }catch{missed++;this.logger.warn('QQ presented media not delivered (no file path or contents logged)');}
    }
    if(missed&&this.authorized()&&this.generation===t.generation&&this.workspaceFor(id)){
      const notice=await this.bot.sendMarkdown({scope:'c2c',targetId:t.owner},'有 '+missed+' 个交付媒体未发送（格式、路径、大小或平台限制）。引用本条继续原会话：DSH-'+token);
      if(this.authorized()&&this.generation===t.generation)this.remember(id,token,[notice?.id,notice?.ext_info?.ref_idx].filter(x=>typeof x==='string'&&x),t);
    }
  }
  remember(id,token,refs,t){
    this.state.entries.push({id,token,refs,owner:t.owner,at:Date.now()});this.prune();
    try{this.save()}catch{this.logger.warn('QQ push delivered; local reference index could not be saved')}
  }
  async quote(scope,peer,sender,msg,quote){
    const ref=msg?.refMsgIdx??quote?.refKey;
    const token=tokenOf(quote?.rawContent??quote?.text);
    if(!ref&&!token)return {handled:false};
    this.prune();
    const matches=this.state.entries.filter(e=>e.owner===sender&&((ref&&e.refs.includes(ref))||(token&&e.token===token)));
    if(!matches.length){if(token)return {handled:true,error:'此回复的会话关联已过期或未开启，请使用 /sessions 手动选择。'};return {handled:false}}
    if(!this.authorized()||!this.manager.takeover.allowed(scope,peer,sender)||sender!==this.state.owner)return {handled:true,error:'引用接管授权已失效。'};
    const ids=[...new Set(matches.map(e=>e.id))];
    if(ids.length!==1)return {handled:true,error:'引用关联不唯一，为防止串线请手动选择会话。'};
    const id=ids[0];
    if(!this.workspaceFor(id))return {handled:true,error:'该会话已不在授权推送范围内。'};
    if(this.manager.takeover.hasActive(scope,peer)||this.manager.getSessionRecord(scope,peer)?.agent?.status==='running')return {handled:true,error:'当前 QQ 任务尚未完成，请稍后再次引用。'};
    const rows=await this.manager.takeover.eligible();
    if(!rows.some(r=>r.id===id)||!this.authorized()||!this.workspaceFor(id))return {handled:true,error:'原会话不可接管。请重新 /sessions。'};
    this.manager.takeover.pins.set(scope+':'+peer,id);
    return {handled:true,id};
  }
  dispose(){this.disposed=true;this.generation++;this.turns.clear()}
}

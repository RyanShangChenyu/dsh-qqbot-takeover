import { getScopePeer, sendMarkdownChunked } from "../shared/index.js";
export function takeoverCommands({manager,config}) {
  const action = (method, arg) => async ctx => {
    const {scope,peerId}=getScopePeer(ctx);
    try { return await manager.takeover[method](scope,peerId,ctx.message.senderId,arg ?? (ctx.command?.raw??'').trim()); }
    catch { return '无法安全完成操作。请重新发送 /resume 或检查电脑上的会话状态。'; }
  };
  return [
    {name:'resume',category:'agent',scope:'c2c',description:'按最近活动查找并接管会话（/resume keyword 或 /resume 2）',handler:async ctx=>{
      const text = await action('resume')(ctx);
      await sendMarkdownChunked(ctx, text, config.textChunkLimit);
      return {kind:'noop'};
    }},
    {name:'exit',category:'agent',scope:'c2c',description:'退出接管，返回原 QQ 会话',handler:action('select','main')},
    {name:'push',category:'qqbot',scope:'all',description:'管理自动回复推送（/push status | test | all | off）',handler:async(ctx)=>{
      const {scope,peerId}=getScopePeer(ctx);
      return manager.autoPush?.command(scope,peerId,ctx.message.senderId,(ctx.command?.raw??'').trim())??'推送功能未初始化。';
    }},
    {name:'workspace',category:'agent',scope:'c2c',description:'列出工作区，/workspace 2 查看会话',handler:action('workspace')},
    {name:'threads',category:'agent',scope:'c2c',description:'工作区会话翻页，例如 /threads 2',handler:action('threads')},
    {name:['sessions','workspaces'],category:'agent',scope:'all',description:'列出已保存的工作区会话（/sessions name）',handler:action('list')},
    {name:'switch',category:'agent',scope:'all',description:'接管已列出的会话（/switch 1；/switch main 返回）',handler:action('select')},
  ];
}

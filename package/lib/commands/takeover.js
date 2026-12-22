import { getScopePeer } from "../shared/index.js";
export function takeoverCommands({manager}) {
  const action = method => async ctx => {
    const {scope,peerId}=getScopePeer(ctx);
    try { return await manager.takeover[method](scope,peerId,ctx.message.senderId,(ctx.command?.raw??'').trim()); }
    catch { return '无法安全完成操作。请重新发送 /sessions 或检查电脑上的会话状态。'; }
  };
  return [
    {name:'push',category:'qqbot',scope:'all',description:'管理自动回复推送（/push status | test | all | off）',handler:async(ctx)=>{
      const {scope,peerId}=getScopePeer(ctx);
      return manager.autoPush?.command(scope,peerId,ctx.message.senderId,(ctx.command?.raw??'').trim())??'推送功能未初始化。';
    }},
    {name:['sessions','workspaces'],category:'agent',scope:'all',description:'列出已保存的工作区会话（/sessions 工作区名）',handler:action('list')},
    {name:'switch',category:'agent',scope:'all',description:'接管已列出的会话（/switch 序号；/switch main 返回）',handler:action('select')},
  ];
}

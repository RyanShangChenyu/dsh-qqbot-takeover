import { recentCommands } from './recent.js';
import { takeoverCommands } from "./takeover.js";
import { getScopePeer } from "../shared/index.js";
import { newCommand, compactCommand, unarchiveCommand } from "./session.js";
import { modelCommand } from "./model.js";
import { presetCommand } from "./preset.js";
import { statusCommand } from "./status.js";
import { helpCommand } from "./help.js";
import { pingCommand, versionCommand, stopCommand, meCommand } from "./misc.js";
/**
 * 构建标准命令列表
 */
export function buildCommandList(deps) {
    const commands = [
        ...takeoverCommands(deps),
        ...recentCommands(deps),
        // 通用能力（底层 agent）
        newCommand(deps),
        unarchiveCommand(deps),
        compactCommand(deps),
        modelCommand(deps),
        presetCommand(deps),
        stopCommand(deps),
        // QQBot 特有
        pingCommand(),
        versionCommand(deps),
        meCommand(deps),
        statusCommand(deps),
    ];
    // help 需要访问完整列表（含自身），通过闭包惰性引用
    commands.push(helpCommand(deps, () => commands));
    for (const command of commands) {
        const original = command.handler;
        command.handler = ctx => {
            const service = deps.manager.accountAccess;
            const error = service ? service.commandAccessError(ctx.message.senderId) : '斜杠命令服务尚未就绪。';
            if (error) return Promise.resolve(error);
            const {scope,peerId}=getScopePeer(ctx);
            const primary=Array.isArray(command.name)?command.name[0]:command.name;
            if (deps.manager.takeover.pinned(scope,peerId) && !['resume','exit','sessions','switch','workspace','threads','sync','media','images','videos','push','help','ping','version','me','status','stop','new'].includes(primary)) {
              return Promise.resolve('接管模式中，请先 /exit 返回原 QQ 会话，再使用此命令。');
            }
            return original(ctx);
        };
    }
    return commands;
}
export function describeCommands(deps) {
    const mode = deps.manager.accountAccess?.currentAccess().commandMode ?? deps.config.access.commandMode ?? 'open';
    return buildCommandList(deps).map((command) => {
        const names = Array.isArray(command.name) ? command.name : [command.name];
        return {
            name: names[0] ?? '',
            aliases: names.slice(1),
            description: command.description ?? '',
            category: command.category,
            scope: mode === 'open' ? 'all' : mode === 'disabled' ? 'disabled' : 'owner',
            ...(command.hidden === true ? { hidden: true } : {}),
        };
    }).filter((descriptor) => descriptor.name !== '');
}
//# sourceMappingURL=index.js.map

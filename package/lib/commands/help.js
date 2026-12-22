import { sendMarkdownChunked } from "../shared/index.js";
import { commandHelp } from "./command-help.js";

export function helpCommand({ config }, allCommands) {
    return {
        name: ['help','bot-help'],
        category: 'qqbot',
        scope: 'all',
        description: '查找指令，例如 /help resume 或 /help push',
        handler: async ctx => {
            const extras = [];
            for (const cmd of allCommands()) {
                const [name,...aliases] = [cmd.name].flat();
                if (cmd.hidden || !['model','preset','compact','unarchive'].includes(name)) continue;
                extras.push([name,cmd.description,aliases.join(' ')]);
            }
            extras.push(['push test','仅推送验收工作区的新结果','test']);
            const text = commandHelp(ctx.command?.raw, [['DSH',extras]]);
            // Only fixed command names can become QQ input links.
            const linked = text.replace(/^\/([a-z-]+) · /gm, '<qqbot-cmd-input text="/help $1" show="/$1"/> · ');
            await sendMarkdownChunked(ctx, linked, config.textChunkLimit);
            return {kind:'noop'};
        },
    };
}

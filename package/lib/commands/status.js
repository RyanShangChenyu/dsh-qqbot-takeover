import { getScopePeer, formatRelativeTime } from "../shared/index.js";
/** /bot-status — 查看当前会话状态 */
export function statusCommand({ manager }) {
    return {
        name: ['status','bot-status'],
        category: 'qqbot',
        scope: 'all',
        description: '查看当前会话状态',
        handler: (cmdCtx) => {
            const { scope, peerId } = getScopePeer(cmdCtx);
            if (manager.takeover.pinned(scope,peerId)) {
                return manager.takeover.resume(scope,peerId,cmdCtx.message.senderId,'current')
                    .then(text => 'DSH · 在线 · ' + (manager.takeover.hasActive(scope,peerId) ? '处理中' : '空闲') + '\n' + text)
                    .catch(() => '无法读取当前状态，请稍后重试。');
            }
            const status = manager.getStatus(scope, peerId);
            if (!status.active)
                return 'DSH · 在线 · 当前无活跃会话';
            const modelInfo = status.model ? `${status.provider}/${status.model}` : '宿主默认';
            return [
                '📊 会话状态',
                `会话: ${status.sessionId ? status.sessionId.slice(0, 8) : '—'}`,
                `模型: ${modelInfo}`,
                `Preset: ${status.preset ?? '无'}`,
                `消息数: ${status.messageCount ?? 0}`,
                `最后活动: ${formatRelativeTime(status.lastActivity)}`,
            ].join('\n');
        },
    };
}
//# sourceMappingURL=status.js.map
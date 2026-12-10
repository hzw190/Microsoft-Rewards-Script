const { createHash } = require('node:crypto')
const chinaDay = date => date.toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' })
const plain = value =>
    String(value ?? '')
        .replace(/[\r\n]+/g, ' ')
        .replace(/([\\`*_\[\]<>])/g, '\\$1')
        .slice(0, 500)
const emptyState = () => ({ version: 1, delivered: {}, attempts: {} })

function buildReminder(proof, state, now = new Date()) {
    if (
        !Array.isArray(proof.quests) ||
        !Number.isFinite(Date.parse(proof.checkedAt)) ||
        now - new Date(proof.checkedAt) > 300000 ||
        new Date(proof.checkedAt) - now > 60000
    )
        throw new Error('Stale or invalid inspection')
    const items = proof.quests
        .filter(quest => quest.status === 'verified' && new Date(quest.expiresAt) > now)
        .flatMap(quest =>
            quest.tasks
                .filter(task => ['due', 'pastUnconfirmed'].includes(task.status))
                .map(task => ({ key: quest.questId + '|' + task.id, task, quest }))
        )
        .filter(item => !Object.hasOwn(state.delivered, item.key))
    if (!items.length) return null
    if (new Set(items.map(item => item.key)).size !== items.length) throw new Error('Duplicate reminder task')
    items.sort((a, b) => a.key.localeCompare(b.key))
    const today = chinaDay(now)
    const batchKey =
        today +
        ':' +
        createHash('sha256')
            .update(items.map(item => item.key).join('\n'))
            .digest('hex')
    const lines = [
        '**桌面 Rewards 应用任务提醒**',
        '',
        '- 检查时间：' + now.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) + '（北京时间）',
        '',
        '请打开 Windows 桌面 Rewards 应用 → 每周专属任务，从任务卡片进入并按要求搜索。'
    ]
    for (const quest of [...new Map(items.map(item => [item.quest.questId, item.quest])).values()]) {
        const tasks = items.filter(item => item.quest.questId === quest.questId).map(item => item.task)
        lines.push(
            '',
            '**' + plain(quest.title) + '**',
            `- 网页进度：${quest.progress.completed}/${quest.progress.total} 项`,
            '- 到期时间：' +
                new Date(quest.expiresAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) +
                '（北京时间）'
        )
        for (const task of tasks) {
            const label =
                task.status === 'pastUnconfirmed'
                    ? '往期未完成，需在应用确认能否补做'
                    : task.evidence === 'serverUnlocked'
                      ? '网页显示已解锁，需在桌面应用完成'
                      : '今日对应任务，需在应用确认解锁并完成'
            lines.push(
                `- **${plain(task.title)}**：${label}${task.scheduledDate ? '（' + task.scheduledDate + '）' : ''}`
            )
            if (task.searchTerm) lines.push('  搜索主题：' + plain(task.searchTerm))
            else if (task.description) lines.push('  任务要求：' + plain(task.description))
        }
        const completedToday = quest.tasks.filter(task => task.status === 'complete' && task.scheduledDate === today)
        if (completedToday.length)
            lines.push('- 今日已完成：' + completedToday.map(task => plain(task.title)).join('、'))
        lines.push('- [查看活动详情](' + quest.url + ')')
    }
    lines.push('', '日期判定来自活动到期时间、星期任务标识和完成标记；网页的“应用专属”锁不能证明应用内是否可补做。')
    return { title: 'Microsoft Rewards：桌面应用任务提醒', body: lines.join('\n'), batchKey, items }
}

async function processReminder(proof, store, send, now = new Date()) {
    const state = store.read() ?? emptyState()
    if (
        state.version !== 1 ||
        !state.delivered ||
        typeof state.delivered !== 'object' ||
        Array.isArray(state.delivered) ||
        !state.attempts ||
        typeof state.attempts !== 'object' ||
        Array.isArray(state.attempts)
    )
        throw new Error('Invalid reminder ledger')
    const notice = buildReminder(proof, state, now)
    state.checkedAt = proof.checkedAt
    state.observed = proof.quests
    if (!notice) {
        store.write(state)
        return { status: 'quiet', notified: false, taskCount: 0 }
    }
    if (state.lastAcceptedAt && chinaDay(new Date(state.lastAcceptedAt)) === chinaDay(now)) {
        store.write(state)
        return { status: 'dailyLimit', notified: false, taskCount: notice.items.length }
    }
    const count = state.attempts[notice.batchKey] ?? 0
    if (count >= 3) {
        store.write(state)
        return { status: 'retryLimit', notified: false, taskCount: notice.items.length }
    }
    state.attempts[notice.batchKey] = count + 1
    store.write(state)
    try {
        if ((await send({ title: notice.title, body: notice.body })) !== true)
            throw new Error('Provider rejected reminder')
        const acceptedAt = now.toISOString()
        for (const item of notice.items) state.delivered[item.key] = { acceptedAt, title: item.task.title }
        state.lastAcceptedAt = acceptedAt
        state.lastError = null
        store.write(state)
        return { status: 'accepted', notified: true, taskCount: notice.items.length, acceptedAt }
    } catch {
        state.lastError = '提醒推送未确认成功；下次检查重试，每个提醒批次每天最多尝试 3 次。'
        store.write(state)
        return { status: 'sendFailed', notified: false, taskCount: notice.items.length }
    }
}
module.exports = { emptyState, buildReminder, processReminder }

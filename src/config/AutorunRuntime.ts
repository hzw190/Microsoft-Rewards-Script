import type { Config, ConfigWorkers } from './Config'
import { isFirstAutorun } from '../util/SerialInterleave'

type Worker = keyof ConfigWorkers

// 这些覆盖只存在于内存，磁盘上的 config.json 保持原样。
export function applyAutorunRuntime(config: Config, env: NodeJS.ProcessEnv = process.env): Config {
    if (env.REWARDS_AUTORUN !== '1') return config

    const result: Config = {
        ...config,
        workers: { ...config.workers },
        consoleLogFilter: { ...config.consoleLogFilter, enabled: false },
        headless: true
    }

    if (env.REWARDS_AUTORUN_WORKERS !== undefined) {
        let selected: unknown
        try {
            selected = JSON.parse(env.REWARDS_AUTORUN_WORKERS)
        } catch {
            throw new Error('REWARDS_AUTORUN_WORKERS 不是合法 JSON')
        }
        if (
            !Array.isArray(selected) ||
            selected.some(key => typeof key !== 'string' || !Object.hasOwn(config.workers, key))
        ) {
            throw new Error('REWARDS_AUTORUN_WORKERS 包含未知的任务名')
        }
        for (const key of Object.keys(config.workers) as Worker[]) {
            result.workers[key] = config.workers[key] && selected.includes(key)
        }
        // 只跑部分任务时，连续保护与 Edge 浏览没有可靠的完成证明，一并关闭
        if ((Object.keys(config.workers) as Worker[]).some(key => config.workers[key] && !selected.includes(key))) {
            result.ensureStreakProtection = false
            result.experimental = { ...config.experimental, edgeBrowsing: false }
        }
    }

    if (isFirstAutorun(env)) {
        result.searchSettings = { ...config.searchSettings, parallelSearching: false }
        result.experimental = { ...result.experimental, edgeBrowsing: false }
    }

    return result
}

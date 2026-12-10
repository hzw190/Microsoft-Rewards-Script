export interface SerialTask {
    next(): Promise<IteratorResult<void, unknown>>
    close(): Promise<unknown>
}

// Each next() includes submission, verification and its existing delay.
// Context wrappers belong to the task so both next() and cleanup use the right platform.
export async function runSerialInterleave(tasks: SerialTask[]): Promise<void> {
    const active = [...tasks]
    try {
        while (active.length) {
            for (const task of [...active]) {
                const result = await task.next()
                if (result.done) active.splice(active.indexOf(task), 1)
            }
        }
    } finally {
        for (const task of active) await task.close().catch(() => {})
    }
}

export function isFirstAutorun(env: NodeJS.ProcessEnv = process.env): boolean {
    return env.REWARDS_AUTORUN === '1' && env.REWARDS_AUTORUN_ATTEMPT === '1'
}

import type { BotContext } from '../../../core/BotContext'

type SearchDelayContext = Pick<BotContext, 'config' | 'logger' | 'signal' | 'utils'>

export async function waitBeforeSearch(bot: SearchDelayContext, isMobile: boolean, activity = 'search'): Promise<void> {
    bot.signal.throwIfAborted()
    const { min, max } = bot.config.searchSettings.searchDelay
    const waitMs = bot.utils.randomDelay(min, max)
    bot.logger.debug(isMobile, 'SEARCH-DELAY', `Search delay checked | activity=${activity} | 等待毫秒=${waitMs}`)
    if (waitMs <= 0) return
    bot.logger.info(isMobile, 'SEARCH-DELAY', `等待 before next search | activity=${activity} | 等待毫秒=${waitMs}`)
    await bot.utils.wait(waitMs)
    bot.signal.throwIfAborted()
}

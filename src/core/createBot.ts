import type { Config } from '../config/Config'
import { BrowserRewardsBot } from '../rewards/browser/BrowserRewardsBot'
import type { BotRunner } from './BotRunner'

export function createBot(config: Config): BotRunner {
    return new BrowserRewardsBot(config)
}

import rebrowser, { type Browser, type BrowserContext } from 'patchright'
import { BrowserFingerprintWithHeaders, FingerprintGenerator } from 'fingerprint-generator'

import type { BotContext } from '../core/BotContext'
import { clearStorageState, loadSession, saveFingerprint } from '../session/SessionStore'
import { fingerprintMatchesLocale } from '../util/Locale'
import { buildBrowserProxy } from '../../scripts/lib/proxy.cjs'
import { UserAgentManager } from './UserAgent'
import { resolveBrowserRuntime, fingerprintOperatingSystem, browserLocaleArgs } from './BrowserRuntime'
import { newRewardsBrowserContext } from './RewardsBrowserContext'
import { browserTimeout } from './BrowserTiming'
import { onBrowserPageCrash } from './BrowserPageHealth'

import type { Account } from '../core/Account'

interface BrowserCreationResult {
    context: BrowserContext
}

class BrowserManager {
    private readonly bot: BotContext
    private readonly fingerprintGenerator = new FingerprintGenerator()
    private rootBrowser: Browser | null = null
    private rootAccountEmail = ''
    readonly userAgentManager: UserAgentManager

    constructor(bot: BotContext) {
        this.bot = bot
        this.userAgentManager = new UserAgentManager(bot)
    }

    async createBrowser(account: Account, { fresh = false } = {}): Promise<BrowserCreationResult> {
        const hasProxy = Boolean(account.proxy.url)
        const ignoreCertificateErrors = hasProxy && this.bot.config.proxy.ignoreCertificateErrors
        const runtime = resolveBrowserRuntime({
            configuredHeadless: this.bot.config.headless,
            ignoreCertificateErrors
        })

        let browser = this.rootBrowser
        const reusable = browser?.isConnected() === true && this.rootAccountEmail === account.email

        if (!reusable) {
            await this.closeBrowserProcess()
            const proxyConfig = buildBrowserProxy(account.proxy)

            if (ignoreCertificateErrors) {
                this.bot.logger.warn(
                    this.bot.isMobile,
                    'BROWSER-SECURITY',
                    '已按 proxy.ignoreCertificateErrors 关闭 TLS 证书校验'
                )
            }

            this.bot.logger.debug(
                this.bot.isMobile,
                'BROWSER',
                `Launching bundled Chromium | headless=${runtime.headless} (${runtime.headlessReason}) | platform=${process.platform}/${process.arch} | clicks=GhostCursor | proxy=${hasProxy ? 'yes' : 'no'} | tls=${ignoreCertificateErrors ? 'verification-disabled' : 'verified'} | sandbox=${runtime.sandboxDisabled ? 'disabled-root' : 'enabled'}`
            )

            try {
                browser = await rebrowser.chromium.launch({
                    headless: runtime.headless,
                    ...(proxyConfig && { proxy: proxyConfig }),
                    args: [...runtime.args, ...browserLocaleArgs(this.bot.accountLocale)]
                })
                this.rootBrowser = browser
                this.rootAccountEmail = account.email

                const version = browser.version()
                const isRealEdge = /^Edg(A)?\//i.test(version)
                this.userAgentManager.setEngineVersion(version, { isRealEdge })
                this.bot.logger.debug(
                    this.bot.isMobile,
                    'BROWSER-ENGINE',
                    `Detected bundled engine "${version}" | isRealEdge=${isRealEdge} | browser and app Chrome versions follow this engine`
                )
            } catch (error) {
                await browser?.close().catch(() => undefined)
                this.rootBrowser = null
                this.rootAccountEmail = ''
                const errorMessage = error instanceof Error ? error.message : String(error)
                this.bot.logger.error(this.bot.isMobile, 'BROWSER', `浏览器启动失败: ${errorMessage}`)
                throw error
            }
        } else {
            this.bot.logger.debug(
                this.bot.isMobile,
                'BROWSER',
                `Reusing Chromium process | platform=${process.platform}/${process.arch} | 账户=${account.email}`
            )
        }

        if (!browser) throw new Error('Chromium process is unavailable')

        try {
            const session = loadSession(this.bot.config.sessionPath, account.email, this.bot.isMobile)
            if (session && (session.unrelatedCookiesRemoved || session.originsRemoved)) {
                this.bot.logger.debug(
                    this.bot.isMobile,
                    'SESSION',
                    `Cleaned saved session | unrelatedCookiesRemoved=${session.unrelatedCookiesRemoved} | originsRemoved=${session.originsRemoved} | keeping=Microsoft/Bing/MSN cookies`
                )
            }

            const shouldUseFingerprint = this.bot.isMobile
                ? account.saveFingerprint.mobile
                : account.saveFingerprint.desktop

            const savedFingerprint = shouldUseFingerprint ? session?.fingerprint : null
            const profileMatches =
                !savedFingerprint || this.userAgentManager.matchesFingerprint(savedFingerprint, this.bot.isMobile)
            const reuseFingerprint =
                savedFingerprint && profileMatches && fingerprintMatchesLocale(savedFingerprint, this.bot.accountLocale)

            // 旧版本会话可能没有保存指纹：Cookie 仍然有效时照样复用，只重新生成指纹，
            // 避免一次版本迁移把可用会话变成必须人工登录
            const reusableState =
                !fresh && !!session?.storageState?.cookies.length && (reuseFingerprint || !savedFingerprint)
            const restoredStorageState = reusableState ? session!.storageState : null

            if (restoredStorageState && session) {
                const ageMinutes = Math.max(0, Math.floor((Date.now() - session.updatedAt) / 60000))
                this.bot.logger.debug(
                    this.bot.isMobile,
                    'SESSION',
                    `Restoring saved browser session | cookies=${restoredStorageState.cookies.length} | origins=${restoredStorageState.origins.length} | ageMinutes=${ageMinutes}` +
                        (session.expiredCookiesRemoved
                            ? ` | expiredCookiesRemoved=${session.expiredCookiesRemoved}`
                            : '')
                )
            } else if (fresh) {
                this.bot.logger.info(this.bot.isMobile, 'SESSION', '未使用已保存 Cookie，开始全新登录')
            } else if (session?.storageState) {
                this.bot.logger.warn(
                    this.bot.isMobile,
                    'SESSION',
                    `已保存的指纹不可用或不兼容，丢弃保存的 Cookie | shouldUseFingerprint=${shouldUseFingerprint} | savedFingerprintPresent=${!!session.fingerprint} | profileMatch=${profileMatches} | localeMatch=${!!savedFingerprint && fingerprintMatchesLocale(savedFingerprint, this.bot.accountLocale)}`
                )
            } else {
                this.bot.logger.info(this.bot.isMobile, 'SESSION', '未找到已保存的浏览器会话，可能需要登录')
            }

            if (savedFingerprint && !reuseFingerprint) {
                this.bot.logger.debug(
                    this.bot.isMobile,
                    'BROWSER-FINGERPRINT',
                    `Saved fingerprint locale or browser profile changed; generating a replacement for ${this.bot.accountLocale.locale}`
                )
            }

            let fingerprint: BrowserFingerprintWithHeaders
            if (reuseFingerprint && savedFingerprint) {
                fingerprint = await this.userAgentManager.updateFingerprintUserAgent(
                    savedFingerprint,
                    this.bot.isMobile
                )
            } else {
                fingerprint = await this.generateFingerprint(this.bot.isMobile)
            }

            const screen = fingerprint.fingerprint.screen

            const context = await newRewardsBrowserContext(
                browser,
                fingerprint,
                {
                    permissions: [],
                    ignoreHTTPSErrors: ignoreCertificateErrors,
                    ...(restoredStorageState ? { storageState: restoredStorageState } : {}),
                    ...(this.bot.isMobile
                        ? {
                              isMobile: true,
                              hasTouch: true,
                              deviceScaleFactor: screen.devicePixelRatio,
                              viewport: { width: screen.width, height: screen.height },
                              screen: { width: screen.width, height: screen.height }
                          }
                        : {})
                },
                browserTimeout(this.bot)
            )

            const isMobile = this.bot.isMobile
            context.on('page', p => {
                onBrowserPageCrash(p, () =>
                    this.bot.logger.warn(isMobile, 'BROWSER', `浏览器标签页崩溃 | url=${p.url()}`)
                )
            })
            context.on('close', () => this.bot.logger.debug(this.bot.isMobile, 'BROWSER', 'Browser context closed'))

            if (shouldUseFingerprint) {
                if (session?.storageState && !profileMatches) {
                    clearStorageState(this.bot.config.sessionPath, account.email, this.bot.isMobile)
                }
                saveFingerprint(this.bot.config.sessionPath, account.email, this.bot.isMobile, fingerprint)
            }

            this.bot.logger.debug(
                this.bot.isMobile,
                'BROWSER',
                `Created context | profile=${this.bot.isMobile ? 'android-browser' : 'rewards-desktop-app'} | engine=${browser.version()} | locale=${this.bot.accountLocale.locale} | Accept-Language="${this.bot.accountLocale.acceptLanguage}" | User-Agent: "${fingerprint.fingerprint.navigator.userAgent}"`
            )
            this.bot.logger.debug(
                this.bot.isMobile,
                'BROWSER-FINGERPRINT',
                `platform=${fingerprint.fingerprint.navigator.platform} | screen=${screen.width}x${screen.height}` +
                    ` | pixelRatio=${screen.devicePixelRatio} | persisted=${shouldUseFingerprint}`
            )

            return { context }
        } catch (error) {
            await this.closeBrowserProcess()
            throw error
        }
    }

    async closeBrowserProcess(): Promise<void> {
        const browser = this.rootBrowser
        this.rootBrowser = null
        this.rootAccountEmail = ''
        if (!browser) return

        await browser.close().catch(() => undefined)
        this.bot.logger.debug(this.bot.isMobile, 'CLOSE-BROWSER', 'Chromium process closed')
    }

    private async generateFingerprint(isMobile: boolean): Promise<BrowserFingerprintWithHeaders> {
        const fingerPrintData = this.fingerprintGenerator.getFingerprint({
            devices: isMobile ? ['mobile'] : ['desktop'],
            operatingSystems: isMobile ? ['android'] : [fingerprintOperatingSystem()],
            browsers: [{ name: 'chrome' }],
            locales: this.bot.accountLocale.acceptedLocales
        })

        return this.userAgentManager.updateFingerprintUserAgent(fingerPrintData, isMobile)
    }
}

export default BrowserManager

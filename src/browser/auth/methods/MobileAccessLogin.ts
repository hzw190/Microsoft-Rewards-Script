import { randomBytes } from 'node:crypto'
import type { Page } from 'patchright'
import { browserTimeout } from '../../BrowserTiming'
import { URLSearchParams } from 'node:url'

import { URLs } from '../../../constants/urls'
import type { LoginContext } from '../LoginContext'

interface TokenResponse {
    access_token?: string
    error?: string
    error_description?: string
}

export class MobileAccessLogin {
    private clientId = '0000000040170455'
    private authUrl = URLs.auth.oauthAuthorize
    private redirectUrl = URLs.auth.oauthRedirect
    private tokenUrl = URLs.auth.oauthToken
    private scope = 'service::prod.rewardsplatform.microsoft.com::MBI_SSL'

    constructor(
        private bot: LoginContext,
        private page: Page
    ) {}

    async getAccessToken(email: string): Promise<string> {
        try {
            const authorizeUrl = new URL(this.authUrl)
            authorizeUrl.searchParams.append('response_type', 'code')
            authorizeUrl.searchParams.append('client_id', this.clientId)
            authorizeUrl.searchParams.append('redirect_uri', this.redirectUrl)
            authorizeUrl.searchParams.append('scope', this.scope)
            authorizeUrl.searchParams.append('state', randomBytes(16).toString('hex'))
            authorizeUrl.searchParams.append('access_type', 'offline_access')
            authorizeUrl.searchParams.append('login_hint', email)

            this.bot.logger.debug(
                this.bot.isMobile,
                'LOGIN-APP',
                `Auth URL constructed: ${authorizeUrl.origin}${authorizeUrl.pathname}`
            )

            let code = await this.resolveCodeViaRequest(authorizeUrl)
            if (!code) {
                this.bot.logger.debug(
                    this.bot.isMobile,
                    'LOGIN-APP',
                    '基于请求的 OAuth 未返回代码，改用当前浏览器上下文重试'
                )
                code = await this.resolveCodeViaBrowser(authorizeUrl)
            }

            if (!code) {
                this.bot.logger.warn(
                    this.bot.isMobile,
                    'LOGIN-APP',
                    'Could not resolve the OAuth code - token-based activities will be skipped this run'
                )
                return ''
            }

            this.bot.logger.debug(this.bot.isMobile, 'LOGIN-APP', 'OAuth code resolved, exchanging for access token')

            const data = new URLSearchParams()
            data.append('grant_type', 'authorization_code')
            data.append('client_id', this.clientId)
            data.append('code', code)
            data.append('redirect_uri', this.redirectUrl)
            data.append('scope', this.scope)

            let response: { data: TokenResponse } | null = null
            let lastError: unknown

            for (let attempt = 1; attempt <= 3; attempt++) {
                try {
                    response = await this.bot.http.request<TokenResponse>({
                        url: this.tokenUrl,
                        method: 'POST',
                        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                        data: data.toString()
                    })
                    break
                } catch (error) {
                    lastError = error

                    // 节点侧请求被重置时，用浏览器上下文补一次同样的 POST
                    try {
                        const fallback = await this.page.request.post(this.tokenUrl, {
                            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                            data: data.toString(),
                            timeout: browserTimeout(this.bot, 'navigation'),
                            failOnStatusCode: false
                        })
                        response = { data: (await fallback.json()) as TokenResponse }
                        this.bot.logger.info(
                            this.bot.isMobile,
                            'LOGIN-APP',
                            '节点请求失败，已改用浏览器上下文完成令牌交换'
                        )
                        break
                    } catch (fallbackError) {
                        lastError = fallbackError
                    }

                    if (attempt < 3) {
                        this.bot.logger.warn(
                            this.bot.isMobile,
                            'LOGIN-APP',
                            `移动令牌交换失败，第 ${attempt}/3 次，稍后重试 | 信息=${lastError instanceof Error ? lastError.message : String(lastError)}`
                        )
                        await new Promise(resolve => setTimeout(resolve, 1500 * attempt))
                    }
                }
            }

            if (!response) throw lastError

            const token = response?.data?.access_token ?? ''
            if (!token) {
                const error = response?.data?.error ?? 'unknown_error'
                const description = response?.data?.error_description ?? 'No access_token in token response'
                this.bot.logger.warn(
                    this.bot.isMobile,
                    'LOGIN-APP',
                    `Token exchange failed | error=${error} | description=${description}`
                )
                return ''
            }

            this.bot.logger.debug(this.bot.isMobile, 'LOGIN-APP', 'App access token received')
            return token
        } catch (error) {
            this.bot.logger.error(
                this.bot.isMobile,
                'LOGIN-APP',
                `App access error: ${error instanceof Error ? error.stack || error.message : String(error)}`
            )
            return ''
        }
    }

    // 先用页面上下文发请求，避免为一个 OAuth 跳转打开额外标签页
    private async resolveCodeViaRequest(authorizeUrl: URL): Promise<string> {
        try {
            this.bot.logger.debug(this.bot.isMobile, 'LOGIN-APP', '通过请求解析移动 OAuth 代码')

            const response = await this.page.request.get(authorizeUrl.href, {
                maxRedirects: 20,
                timeout: browserTimeout(this.bot, 'navigation')
            })
            const finalUrl = response.url()

            this.bot.logger.debug(
                this.bot.isMobile,
                'LOGIN-APP',
                `OAuth 请求解析完成 → ${this.safeUrl(finalUrl)} (状态 ${response.status()})`
            )

            return this.extractCode(finalUrl)
        } catch (error) {
            this.bot.logger.debug(
                this.bot.isMobile,
                'LOGIN-APP',
                `OAuth 代码请求失败: ${error instanceof Error ? error.message : String(error)}`
            )
            return ''
        }
    }

    private async resolveCodeViaBrowser(authorizeUrl: URL): Promise<string> {
        let oauthPage: Page | null = null

        try {
            oauthPage = await this.page.context().newPage()
            await oauthPage.goto(authorizeUrl.href, {
                waitUntil: 'domcontentloaded',
                timeout: browserTimeout(this.bot, 'navigation')
            })

            let code = this.extractCode(oauthPage.url())
            if (code) return code

            await oauthPage
                .waitForURL(url => url.pathname.toLowerCase() === '/oauth20_desktop.srf', {
                    timeout: browserTimeout(this.bot, 'navigation')
                })
                .catch(() => undefined)

            code = this.extractCode(oauthPage.url())
            this.bot.logger.debug(
                this.bot.isMobile,
                'LOGIN-APP',
                `OAuth browser resolved → ${this.safeUrl(oauthPage.url())} | code=${code ? 'present' : 'missing'}`
            )

            return code
        } catch (error) {
            this.bot.logger.debug(
                this.bot.isMobile,
                'LOGIN-APP',
                `OAuth browser flow failed: ${error instanceof Error ? error.message : String(error)}`
            )
            return ''
        } finally {
            await oauthPage?.close().catch(() => undefined)
        }
    }

    private extractCode(rawUrl: string): string {
        try {
            const url = new URL(rawUrl)
            if (url.pathname.toLowerCase() !== '/oauth20_desktop.srf') return ''
            return url.searchParams.get('code') ?? ''
        } catch {
            return ''
        }
    }

    private safeUrl(rawUrl: string): string {
        try {
            const url = new URL(rawUrl)
            const error = url.searchParams.get('error')
            return `${url.origin}${url.pathname}${error ? `?error=${encodeURIComponent(error)}` : ''}`
        } catch {
            return '(invalid URL)'
        }
    }
}

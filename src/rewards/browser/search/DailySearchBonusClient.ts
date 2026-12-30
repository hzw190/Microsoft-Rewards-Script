import { createHash, randomBytes } from 'node:crypto'
import type { Page } from 'patchright'
import { browserTimeout } from '../../../browser/BrowserTiming'
import type { BotContext } from '../../../core/BotContext'

const WIDGET_CLIENT_ID = '33816616-ec21-4f9e-a38a-40c9fd99bed1'
const WIDGET_REDIRECT_URI = 'http://localhost'
const WIDGET_SCOPE = 'openid profile offline_access'
const WIDGET_AUTHORIZE_URL = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize'
const WIDGET_TOKEN_URL = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token'
const WIDGET_API_BASE = 'https://services.bingapis.com/ge-apps/api/rewards/'
const MAX_AUTHORIZE_REDIRECTS = 8

export interface RewardsWidgetUserInfo {
    balance?: number | null
    level?: string | null
    dailySearchPointsPerSearch?: number | null
    dailySearchPointsEarned?: number | null
    dailySearchPointsMax?: number | null
    firstSearchBonusPointsEarned?: number | null
    firstSearchBonusPointsMax?: number | null
}

export interface RewardsWidgetReportResult {
    outcome?: string | null
    returnedPoints?: number | null
    completionDate?: string | null
}

interface TokenResponse {
    id_token?: unknown
    expires_in?: unknown
    error?: unknown
}

function base64Url(value: Buffer): string {
    return value.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function locationFrom(headers: Record<string, string>): string {
    return headers.location ?? headers.Location ?? ''
}

export class DailySearchBonusClient {
    private token?: string

    constructor(private readonly bot: BotContext) {}

    async getUserInfo(page: Page): Promise<RewardsWidgetUserInfo> {
        return this.request<RewardsWidgetUserInfo>(page, 'GET', 'getuserinfo')
    }

    async reportSearchActivity(page: Page, bingDSE: boolean): Promise<RewardsWidgetReportResult> {
        return this.request<RewardsWidgetReportResult>(page, 'POST', 'reportactivity', { bingDSE })
    }

    private async request<T>(page: Page, method: 'GET' | 'POST', route: string, body?: unknown): Promise<T> {
        const token = await this.getIdToken(page)
        this.bot.signal.throwIfAborted()
        const url = WIDGET_API_BASE + route
        const headers = {
            Accept: 'application/json',
            'X-Rewards-User-Token': token,
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
        }
        const options = {
            headers,
            timeout: browserTimeout(this.bot, 'navigation'),
            failOnStatusCode: false
        }
        const response =
            method === 'GET'
                ? await page.request.get(url, options)
                : await page.request.post(url, { ...options, data: JSON.stringify(body) })
        if (!response.ok()) {
            throw new Error(`Rewards Widget ${route} returned HTTP ${response.status()}`)
        }
        const text = await response.text()
        if (!text.trim()) return {} as T
        try {
            return JSON.parse(text) as T
        } catch {
            throw new Error(`Rewards Widget ${route} returned invalid JSON`)
        }
    }

    private async getIdToken(page: Page): Promise<string> {
        if (this.token) return this.token
        this.bot.signal.throwIfAborted()
        const verifier = base64Url(randomBytes(32))
        const challenge = base64Url(createHash('sha256').update(verifier).digest())
        const state = randomBytes(12).toString('hex')
        const authorize = new URL(WIDGET_AUTHORIZE_URL)
        authorize.searchParams.set('client_id', WIDGET_CLIENT_ID)
        authorize.searchParams.set('response_type', 'code')
        authorize.searchParams.set('redirect_uri', WIDGET_REDIRECT_URI)
        authorize.searchParams.set('response_mode', 'query')
        authorize.searchParams.set('scope', WIDGET_SCOPE)
        authorize.searchParams.set('state', state)
        authorize.searchParams.set('code_challenge', challenge)
        authorize.searchParams.set('code_challenge_method', 'S256')
        const email = this.bot.currentAccountEmail
        if (email) authorize.searchParams.set('login_hint', email)

        const redirect = new URL(WIDGET_REDIRECT_URI)
        const timeout = browserTimeout(this.bot, 'navigation')
        let current = authorize.href
        let code = ''
        for (let hop = 0; hop <= MAX_AUTHORIZE_REDIRECTS; hop++) {
            this.bot.signal.throwIfAborted()
            const response = await page.request.get(current, {
                maxRedirects: 0,
                timeout,
                failOnStatusCode: false
            })
            const location = locationFrom(response.headers())
            if (!location) {
                throw new Error(`Rewards Widget OAuth did not redirect (HTTP ${response.status()})`)
            }
            const next = new URL(location, current)
            if (next.origin === redirect.origin) {
                const error = next.searchParams.get('error')
                if (error) throw new Error(`Rewards Widget OAuth returned error: ${error}`)
                const returnedState = next.searchParams.get('state')
                if (returnedState && returnedState !== state) {
                    throw new Error('Rewards Widget OAuth state mismatch')
                }
                code = next.searchParams.get('code') ?? ''
                break
            }
            current = next.href
        }
        if (!code) throw new Error('Rewards Widget OAuth did not return an authorization code')

        const form = new URLSearchParams({
            grant_type: 'authorization_code',
            client_id: WIDGET_CLIENT_ID,
            code,
            redirect_uri: WIDGET_REDIRECT_URI,
            code_verifier: verifier,
            scope: WIDGET_SCOPE
        })
        const tokenResponse = await page.request.post(WIDGET_TOKEN_URL, {
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/x-www-form-urlencoded'
            },
            data: form.toString(),
            timeout,
            failOnStatusCode: false
        })
        let data: TokenResponse = {}
        try {
            data = (await tokenResponse.json()) as TokenResponse
        } catch {
            // Keep the status-only error below; never log token exchange bodies.
        }
        if (!tokenResponse.ok()) {
            const error = typeof data.error === 'string' ? data.error : `HTTP ${tokenResponse.status()}`
            throw new Error(`Rewards Widget token exchange failed | error=${error}`)
        }
        const idToken = typeof data.id_token === 'string' ? data.id_token : ''
        if (!idToken) throw new Error('Rewards Widget token exchange returned no id_token')
        this.token = idToken
        this.bot.logger.debug(
            false,
            'DAILY-SEARCH-BONUS',
            `已获取 Rewards Widget 用户令牌 | expires_in=${typeof data.expires_in === 'number' ? data.expires_in : 'unknown'}`
        )
        return idToken
    }
}

import assert from 'node:assert/strict'
import test from 'node:test'
import http from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import impitModule from 'impit'
import HttpModule from '../../dist/util/Http.js'

const HttpClient = HttpModule.default
const { ConnectError, Impit, ReadError, ReadTimeout } = impitModule
const direct = { proxyHttp: false, url: '', port: 0, username: '', password: '' }
const handshake = () => new ConnectError('Failed to connect: tls handshake eof')
const request = { url: 'https://login.microsoftonline.com/token', retries: 0 }

test('direct transports ignore inherited proxy variables while explicit proxies still route requests', async t => {
    let targetHits = 0
    let proxyHits = 0
    const target = http.createServer((_req, res) => { targetHits++; res.end('{"route":"direct"}') })
    const proxy = http.createServer((_req, res) => { proxyHits++; res.end('{"route":"proxy"}') })
    t.after(() => { target.close(); proxy.close() })
    await Promise.all([target, proxy].map(server => new Promise(resolve => server.listen(0, '127.0.0.1', resolve))))
    const url = `http://127.0.0.1:${target.address().port}/probe`
    const proxyUrl = `http://127.0.0.1:${proxy.address().port}`
    const env = { ...process.env, NO_PROXY: '', no_proxy: '' }
    const keys = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']
    for (const key of keys) env[key] = proxyUrl
    const { stdout } = await promisify(execFile)(process.execPath, ['-e', `
        const assert = require('node:assert/strict');
        const { default: HttpClient, httpRequest } = require(${JSON.stringify(fileURLToPath(new URL('../../dist/util/Http.js', import.meta.url)))});
        const direct = ${JSON.stringify(direct)};
        const request = {url: ${JSON.stringify(url)}, retries: 0, timeout: 3000};
        (async () => {
            assert.equal((await new HttpClient(direct).request(request)).data.route, 'direct');
            assert.equal((await httpRequest(request)).data.route, 'direct');
            const configured = {...direct, proxyHttp: true, url: 'http://127.0.0.1', port: ${proxy.address().port}};
            assert.equal((await new HttpClient({...configured, proxyHttp: false}).request(request)).data.route, 'direct');
            const client = new HttpClient(configured);
            assert.equal((await client.request(request)).data.route, 'proxy');
            assert.equal((await client.request(request, false)).data.route, 'direct');
            assert.equal((await client.request(request)).data.route, 'proxy');
            for (const key of ${JSON.stringify(keys)}) assert.equal(process.env[key], ${JSON.stringify(proxyUrl)});
            console.log('ok');
        })().catch(error => { console.error(error); process.exitCode = 1 });
    `], { env, timeout: 15000 })
    assert.equal(stdout.trim(), 'ok')
    assert.equal(targetHits, 4)
    assert.equal(proxyHits, 2)
})

test('TLS handshake fallback preserves token POST, headers, response and same-origin preference', async t => {
    const impit = t.mock.method(Impit.prototype, 'fetch', async () => { throw handshake() })
    const native = t.mock.method(globalThis, 'fetch', async (_url, init) => {
        assert.ok(init.signal instanceof AbortSignal)
        return new Response('{"access_token":"test"}', { headers: [['Set-Cookie', 'a=1'], ['Set-Cookie', 'b=2']] })
    })
    const client = new HttpClient(direct, { 'Accept-Language': 'zh-CN', 'content-type': 'old' })
    const data = 'grant_type=authorization_code&code=test'
    const result = await client.request({ ...request, method: 'POST', data, timeout: 500,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })
    assert.deepEqual(result.data, { access_token: 'test' })
    assert.equal(result.status, 200)
    assert.deepEqual(result.headers['set-cookie'], ['a=1', 'b=2'])
    const [url, init] = native.mock.calls[0].arguments
    assert.equal(url, request.url)
    assert.equal(init.method, 'POST')
    assert.equal(init.body, data)
    assert.deepEqual(init.headers, { 'Accept-Language': 'zh-CN', 'Content-Type': 'application/x-www-form-urlencoded' })
    assert.equal(init.redirect, 'error')
    assert.equal(impit.mock.calls[0].arguments[1].redirect, 'error')
    await client.request(request)
    assert.equal(impit.mock.callCount(), 1)
    await client.request({ ...request, url: 'https://rewards.bing.com/earn' })
    assert.equal(impit.mock.callCount(), 2)
    assert.equal(native.mock.callCount(), 3)
})

test('proxy requests never fall back to a direct connection; explicit direct requests can recover', async t => {
    t.mock.method(Impit.prototype, 'fetch', async () => { throw handshake() })
    const native = t.mock.method(globalThis, 'fetch', async () => new Response('{}'))
    const client = new HttpClient({ ...direct, proxyHttp: true, url: 'http://127.0.0.1', port: 8888 })
    await assert.rejects(client.request(request), /tls handshake eof/)
    assert.equal(native.mock.callCount(), 0)
    await client.request(request, false)
    assert.equal(native.mock.callCount(), 1)
    await assert.rejects(client.request(request), /tls handshake eof/)
    assert.equal(native.mock.callCount(), 1)
})

test('read failures, certificate failures and HTTP rejections do not trigger a second transport', async t => {
    let failure
    const impit = t.mock.method(Impit.prototype, 'fetch', async () => { throw failure })
    const native = t.mock.method(globalThis, 'fetch', async () => { throw Error('Unexpected fallback') })
    for (failure of [new ReadTimeout('timeout'), new ReadError('tls handshake eof'), new ConnectError('invalid peer certificate')]) {
        await assert.rejects(new HttpClient(direct).request({ ...request, method: 'POST' }), error => error === failure)
    }
    impit.mock.mockImplementation(async () => new Response('denied', { status: 403 }))
    await assert.rejects(new HttpClient(direct).request(request), error => error.status === 403 && error.response.data === 'denied')
    assert.equal(native.mock.callCount(), 0)
})

test('native fallback still exposes HTTP errors and honours responseType and params', async t => {
    t.mock.method(Impit.prototype, 'fetch', async () => { throw handshake() })
    const native = t.mock.method(globalThis, 'fetch', async () => new Response('{"error":"invalid_grant"}', { status: 400 }))
    const client = new HttpClient(direct)
    await assert.rejects(client.request(request), error => error.status === 400 && error.response.data.error === 'invalid_grant')
    native.mock.mockImplementation(async () => new Response('{"value":1}'))
    const result = await client.request({ ...request, params: { channel: 'SA Android' }, responseType: 'text' })
    assert.equal(result.data, '{"value":1}')
    assert.equal(native.mock.calls[1].arguments[0], request.url + '?channel=SA+Android')
})

test('native fallback enforces the requested timeout without caching a failed connection', async t => {
    const impit = t.mock.method(Impit.prototype, 'fetch', async () => { throw handshake() })
    t.mock.method(globalThis, 'fetch', async (_url, init) => new Promise((_resolve, reject) => {
        const keeper = setTimeout(() => reject(Error('Timeout not enforced')), 500)
        init.signal.addEventListener('abort', () => { clearTimeout(keeper); reject(init.signal.reason) }, { once: true })
    }))
    const client = new HttpClient(direct)
    for (let i = 0; i < 2; i++) await assert.rejects(client.request({ ...request, timeout: 10 }), { name: 'TimeoutError' })
    assert.equal(impit.mock.callCount(), 2)
})

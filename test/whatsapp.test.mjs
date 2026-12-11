import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHmac } from 'node:crypto'
import { readWebhook } from '../src/webhook.js'
import { createServer } from '../src/server.js'
import { createBridge, BOT_DAILY_LIMIT } from '../src/bridge.js'
import { State } from '../src/state.js'
import { cloudApi } from '../src/cloud.js'
import { readConfig } from '../src/config.js'

const PHONE = '111'
const config = { appSecret: 's3cret', verifyToken: 'verify-me', phoneNumberId: PHONE }
let n = 0
const text = (body, extra = {}) => ({ from: '593990000001', from_user_id: 'EC.1', id: 'wamid.' + (++n), type: 'text', text: { body }, ...extra })
const hook = (value, phone = PHONE) => ({ entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: phone }, contacts: [{ wa_id: '593990000001', user_id: 'EC.1', profile: { name: 'Ana' } }], ...value } }] }] })
const one = (m) => readWebhook(hook({ messages: [m] }), PHONE).messages[0]
const tick = () => new Promise((resolve) => setTimeout(resolve, 5))

function setup ({ assistant = async () => 'Hola, soy el asistente.', sendOwn, send } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-'))
  const own = []; const sent = []
  const state = new State(dir)
  const cloud = {
    send: async (who, msg) => { if (send) await send(); sent.push({ who: { to: who.to, recipient: who.recipient }, ...msg }); return 'wamid.out' + sent.length },
    typing: async () => {}, download: async (m) => ({ name: m.name, mime: m.mime, data: new Uint8Array([1, 2]) })
  }
  const bridge = createBridge({ state, cloud, assistant, sendOwn: sendOwn || (async (m) => { own.push(m) }), log: () => {} })
  return { dir, own, sent, state, bridge }
}

test('other numbers of the same Meta app are dropped', () => {
  assert.deepEqual(readWebhook(hook({ messages: [text('cita médica')] }, '999'), PHONE), { messages: [], failures: [] })
})

test('a person without a phone number keeps the same chat and is addressed by user id', () => {
  const a = one(text('hola')); const b = one(text('hola', { from: undefined }))
  assert.equal(a.chatId, b.chatId)
  assert.match(a.chatId, /^wa:[0-9a-f]{32}$/)
  assert.equal(a.title, 'Ana · +593990000001')
  assert.equal(b.to, null); assert.equal(b.recipient, 'EC.1')
})

test('the webhook: verification, signature, and 500 when the messenger cannot be reached', async () => {
  let fail = false; const got = []
  const server = createServer({ config, version: '9.9.9', log: () => {}, bridge: { receive: async (m) => { if (fail) throw new Error('offline'); got.push(m) }, failed: async () => {} } })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${server.address().port}/whatsapp`
  const post = (body, secret = config.appSecret) => { const raw = JSON.stringify(body); return fetch(url, { method: 'POST', body: raw, headers: { 'x-hub-signature-256': 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex') } }) }
  try {
    assert.equal(await (await fetch(url + '?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=42')).text(), '42')
    assert.equal((await fetch(url + '?hub.mode=subscribe&hub.verify_token=no&hub.challenge=42')).status, 403)
    assert.equal((await post(hook({ messages: [text('x')] }), 'wrong')).status, 401)
    assert.equal((await fetch(url, { method: 'POST', body: '{}' })).status, 401)
    assert.equal(got.length, 0)
    assert.equal((await post(hook({ messages: [text('hola')] }))).status, 200)
    assert.equal(got[0].text, 'hola')
    fail = true
    assert.equal((await post(hook({ messages: [text('hola')] }))).status, 500)
    assert.equal(await (await fetch(url + '/version')).text(), '9.9.9')
  } finally { server.close() }
})

test('the assistant answers at once and the owner sees both sides in the chat', async () => {
  const { bridge, own, sent } = setup()
  const m = one(text('¿qué es Dotrino?'))
  await Promise.all([bridge.receive(m), bridge.receive(m)]); await bridge.receive(m); await bridge.idle()
  assert.equal(sent.length, 1, 'a repeated notice is answered once')
  assert.equal(sent[0].who.to, '593990000001')
  assert.deepEqual(own.map((o) => [o.text, o.ctx?.title, o.chat.title]), [
    ['¿qué es Dotrino?', undefined, 'Ana · +593990000001'], ['Hola, soy el asistente.', '🤖 Asistente', 'Ana · +593990000001']
  ])
})

test('when the owner writes, the assistant is silent until /bot; the quote travels', async () => {
  const { bridge, own, sent, dir } = setup()
  const m = one(text('hola')); await bridge.receive(m); await bridge.idle()
  const chat = own[0].chat
  await bridge.fromOwner({ id: 'o1', text: 'Soy Santiago', file: null, re: own[0].mid, chat })
  await bridge.fromOwner({ id: 'o1', text: 'Soy Santiago', file: null, re: own[0].mid, chat })
  assert.equal(sent.length, 2, 'the same message is sent once')
  assert.equal(sent[1].quote, m.wamid)
  await bridge.receive(one(text('gracias'))); await bridge.idle()
  assert.equal(sent.length, 2, 'the assistant is silent')
  assert.equal(new State(dir).chat(chat.id).held, 'owner', 'and stays silent after a restart')
  await bridge.fromOwner({ id: 'o2', text: '/bot', file: null, re: null, chat })
  assert.equal(sent.length, 2, '/bot never reaches the person')
  await bridge.receive(one(text('otra pregunta'))); await bridge.idle()
  assert.equal(sent.length, 3)
})

test('an answer thought before the owner took the chat is thrown away', async () => {
  let release; const gate = new Promise((resolve) => { release = resolve })
  const { bridge, own, sent } = setup({ assistant: async () => { await gate; return 'tarde' } })
  await bridge.receive(one(text('hola'))); await tick()
  const p = bridge.fromOwner({ id: 'o1', text: 'Yo contesto', file: null, re: null, chat: own[0].chat })
  await tick(); release(); await p; await bridge.idle()
  assert.deepEqual(sent.map((s) => s.text), ['Yo contesto'])
})

test('two messages in a row get one answer, and a reaction does not cancel it', async () => {
  let release; const gate = new Promise((resolve) => { release = resolve }); const seen = []
  const { bridge, sent } = setup({ assistant: async (t) => { seen.push(t.length); await gate; return 'r' + t.length } })
  await bridge.receive(one(text('hola'))); await tick()
  await bridge.receive(one(text('¿sigues?')))
  await bridge.receive(one({ from: '593990000001', from_user_id: 'EC.1', id: 'wamid.r', type: 'reaction', reaction: { emoji: '👍' } }))
  release(); await bridge.idle()
  assert.equal(sent.length, 1)
})

test('the owner is told when the assistant or WhatsApp fails', async () => {
  const a = setup({ assistant: async () => { throw Object.assign(new Error('no balance'), { code: 'llm-rate-limited' }) } })
  await a.bridge.receive(one(text('hola'))); await a.bridge.idle()
  assert.match(a.own.at(-1).text, /llm-rate-limited/); assert.equal(a.sent.length, 0)
  const b = setup()
  await b.bridge.receive(one(text('hola'))); await b.bridge.idle()
  const { failures } = readWebhook(hook({ statuses: [{ id: 'wamid.out1', status: 'failed', errors: [{ code: 131047, title: 'Re-engagement message' }] }] }), PHONE)
  await b.bridge.failed(failures[0])
  assert.match(b.own.at(-1).text, /24 horas/)
})

test('what the owner writes outside a chat reaches nobody, and they are told', async () => {
  const { bridge, own, sent } = setup()
  await bridge.fromOwner({ id: 'o1', text: 'hola', file: null, re: null, chat: null })
  assert.equal(sent.length, 0); assert.match(own[0].text, /no le llegó a nadie/); assert.equal(own[0].chat, undefined)
})

test('the daily limit stops the assistant and says so', async () => {
  const { bridge, own, sent } = setup()
  for (let i = 0; i <= BOT_DAILY_LIMIT; i++) { await bridge.receive(one(text('hola ' + i))); await bridge.idle() }
  assert.equal(sent.length, BOT_DAILY_LIMIT)
  assert.match(own.at(-1).text, /se detuvo/)
})

test('if the messenger cannot be reached, the notice fails and the retry delivers it', async () => {
  let down = true; const got = []
  const { bridge } = setup({ sendOwn: async (m) => { if (down) throw new Error('offline'); got.push(m) } })
  const m = one(text('hola'))
  await assert.rejects(bridge.receive(m)); down = false
  await bridge.receive(m); await bridge.idle()
  assert.equal(got[0].text, 'hola')
})

test('a file arrives whole; if it cannot be fetched, the text says so', async () => {
  const { bridge, own } = setup()
  await bridge.receive(one({ from: '593990000001', id: 'wamid.i', type: 'image', image: { id: 'm1', mime_type: 'image/jpeg', caption: 'mira' } }))
  assert.equal(own[0].file.mime, 'image/jpeg'); assert.equal(own[0].text, 'mira')
})

test('the state on disk is not readable', async () => {
  const { bridge, dir } = setup()
  await bridge.receive(one(text('texto privado'))); await bridge.idle()
  assert.ok(!fs.readFileSync(path.join(dir, 'whatsapp-state.json'), 'utf8').includes('privado'))
})

test('the Cloud API calls', async () => {
  const calls = []
  const fetch = async (url, init) => { calls.push({ url: String(url), init }); return Response.json(String(url).endsWith('/media') ? { id: 'up1' } : { messages: [{ id: 'wamid.z' }] }) }
  const api = cloudApi({ token: 't', phoneNumberId: PHONE, fetch, base: 'https://g' })
  await api.send({ to: null, recipient: 'EC.1' }, { text: 'hola', quote: 'wamid.q' })
  assert.deepEqual(JSON.parse(calls[0].init.body), { messaging_product: 'whatsapp', recipient_type: 'individual', recipient: 'EC.1', context: { message_id: 'wamid.q' }, type: 'text', text: { body: 'hola', preview_url: true } })
  await api.send({ to: '593', recipient: 'EC.1' }, { text: 'pie', file: { name: 'a.pdf', mime: 'application/pdf', data: new Uint8Array([1]) } })
  const doc = JSON.parse(calls[2].init.body)
  assert.equal(doc.to, '593'); assert.deepEqual(doc.document, { id: 'up1', caption: 'pie', filename: 'a.pdf' })
  const bad = cloudApi({ token: 't', phoneNumberId: PHONE, base: 'https://g', fetch: async () => Response.json({ error: { code: 131047, message: 'x' } }, { status: 400 }) })
  await assert.rejects(bad.send({ to: '593', recipient: null }, { text: 'a' }), { code: 'whatsapp-error', meta: 131047 })
})

test('without a secret it does not start', () => {
  assert.throws(() => readConfig({ WHATSAPP_TOKEN: 'x' }), { code: 'missing-config' })
})

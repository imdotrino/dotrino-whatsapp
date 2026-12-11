/**
 * Lo que manda Meta: se comprueba la firma y se queda SOLO lo del número configurado. La misma
 * app de Meta recibe los avisos de otros números (los de la misma cuenta de WhatsApp): esos se
 * descartan aquí, sin guardarlos ni escribirlos en el log.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

/**
 * @typedef {{ id: string, mime: string, name: string }} Media
 * @typedef {object} Incoming
 * @property {string} wamid
 * @property {string} chatId     `wa:<hash de la persona>`: estable, y no lleva el número
 * @property {string} title      nombre y número, para la lista del messenger
 * @property {string | null} to         su número, si Meta lo da
 * @property {string | null} recipient  su id de usuario (BSUID), si no hay número
 * @property {string} text
 * @property {Media | null} media
 * @property {boolean} answerable  false = una reacción: no pide respuesta
 * @typedef {{ wamid: string, code: number | null, detail: string }} Failure
 */

/** @param {Buffer} raw @param {string | undefined} header @param {string} appSecret */
export function validSignature (raw, header, appSecret) {
  const want = Buffer.from('sha256=' + createHmac('sha256', appSecret).update(raw).digest('hex'))
  const got = Buffer.from(String(header || ''))
  return got.length === want.length && timingSafeEqual(got, want)
}

/** @param {string} a @param {string} b */
export function sameText (a, b) {
  /** @param {string} s */
  const h = (s) => createHash('sha256').update(s).digest()
  return timingSafeEqual(h(a), h(b))
}

/** @param {string} person */
const chatIdOf = (person) => 'wa:' + createHash('sha256').update(person).digest('hex').slice(0, 32)

const MEDIA = /** @type {const} */ (['image', 'video', 'audio', 'document', 'sticker'])

/**
 * El texto y el archivo de un mensaje, según su tipo.
 * @param {any} m @returns {{ text: string, media: Media | null, answerable: boolean }}
 */
function contentOf (m) {
  const type = String(m.type)
  if (type === 'text') return { text: String(m.text?.body ?? ''), media: null, answerable: true }
  const kind = MEDIA.find((k) => k === type)
  if (kind && m[kind]?.id) {
    const mime = String(m[kind].mime_type || 'application/octet-stream').split(';')[0].trim()
    const name = String(m[kind].filename || `${kind}.${mime.split('/')[1] || 'bin'}`)
    return { text: String(m[kind].caption || ''), media: { id: String(m[kind].id), mime, name }, answerable: true }
  }
  if (type === 'reaction') return { text: m.reaction?.emoji ? `Reaccionó ${m.reaction.emoji}` : 'Quitó su reacción', media: null, answerable: false }
  if (type === 'location') {
    const l = m.location || {}
    return { text: ['📍', l.name, l.address, `${l.latitude}, ${l.longitude}`].filter(Boolean).join(' '), media: null, answerable: true }
  }
  if (type === 'contacts') {
    const list = (m.contacts || []).map((/** @type {any} */ c) => [c.name?.formatted_name, ...(c.phones || []).map((/** @type {any} */ p) => p.phone)].filter(Boolean).join(' '))
    return { text: '👤 ' + list.join('\n👤 '), media: null, answerable: true }
  }
  if (type === 'button') return { text: String(m.button?.text || ''), media: null, answerable: true }
  if (type === 'interactive') return { text: String(m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || ''), media: null, answerable: true }
  return { text: `[Mensaje de un tipo que WhatsApp no entrega por aquí: ${type}]`, media: null, answerable: false }
}

/**
 * @param {any} body  el JSON del aviso, con la firma ya comprobada
 * @param {string} phoneNumberId
 * @returns {{ messages: Incoming[], failures: Failure[] }}
 */
export function readWebhook (body, phoneNumberId) {
  /** @type {Incoming[]} */
  const messages = []
  /** @type {Failure[]} */
  const failures = []
  for (const entry of body?.entry || []) {
    for (const change of entry?.changes || []) {
      const v = change?.value
      if (change?.field !== 'messages' || v?.metadata?.phone_number_id !== phoneNumberId) continue
      for (const m of v.messages || []) {
        const number = m.from ? String(m.from) : null
        const user = m.from_user_id ? String(m.from_user_id) : null
        const person = user || number
        if (!m.id || !person) continue
        const c = (v.contacts || []).find((/** @type {any} */ x) => (user && x.user_id === user) || (number && x.wa_id === number))
        const name = c?.profile?.name || (c?.profile?.username ? '@' + c.profile.username : '')
        messages.push({
          wamid: String(m.id), chatId: chatIdOf(person), title: [name, number ? '+' + number : ''].filter(Boolean).join(' · ') || 'WhatsApp',
          to: number, recipient: user, ...contentOf(m)
        })
      }
      for (const s of v.statuses || []) {
        if (s.status !== 'failed' || !s.id) continue
        const e = s.errors?.[0] || {}
        failures.push({ wamid: String(s.id), code: Number(e.code) || null, detail: String(e.error_data?.details || e.message || e.title || 'no reason given') })
      }
    }
  }
  return { messages, failures }
}

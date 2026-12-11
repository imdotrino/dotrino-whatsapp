/** La Cloud API de WhatsApp: mandar texto y archivos, bajar lo que llega. */
import { codeError } from './errors.js'

const GRAPH = 'https://graph.facebook.com/v26.0'
/** Un archivo más grande no se trae: el servidor tiene poca memoria. */
export const MAX_FILE = 25 * 1024 * 1024
const TIMEOUT_MS = 60_000

/**
 * @typedef {{ to: string | null, recipient: string | null }} Address
 * @typedef {{ name: string, mime: string, data: Uint8Array }} File
 * @typedef {ReturnType<typeof cloudApi>} Cloud
 */

/** De qué manera se manda cada archivo: lo que WhatsApp no pinta va como documento. @param {string} mime */
export function kindOf (mime) {
  if (mime === 'image/jpeg' || mime === 'image/png') return 'image'
  if (mime === 'video/mp4' || mime === 'video/3gpp') return 'video'
  if (['audio/aac', 'audio/mp4', 'audio/mpeg', 'audio/amr', 'audio/ogg'].includes(mime)) return 'audio'
  return 'document'
}

/** @param {{ token: string, phoneNumberId: string, fetch?: typeof fetch, base?: string }} o */
export function cloudApi ({ token, phoneNumberId, fetch: f = fetch, base = GRAPH }) {
  const auth = { authorization: `Bearer ${token}` }

  /** @param {string} path @param {RequestInit} [init] @returns {Promise<any>} */
  const call = async (path, init = {}) => {
    const res = await f(`${base}/${path}`, { ...init, headers: { ...auth, ...init.headers }, signal: AbortSignal.timeout(TIMEOUT_MS) })
    /** @type {any} */
    const body = await res.json().catch(() => null)
    if (!res.ok || !body) {
      const e = body?.error
      throw codeError('whatsapp-error', e?.error_data?.details || e?.message || `HTTP ${res.status}`, { status: res.status, meta: Number(e?.code) || null })
    }
    return body
  }
  /** @param {object} body */
  const post = (body) => call(`${phoneNumberId}/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messaging_product: 'whatsapp', ...body }) })

  return {
    /**
     * @param {Address} who @param {{ text: string, file?: File | null, quote?: string | null }} msg
     * @returns {Promise<string>} el id del mensaje en WhatsApp
     */
    async send (who, { text, file = null, quote = null }) {
      const address = who.to ? { to: who.to } : { recipient: who.recipient }
      const common = { recipient_type: 'individual', ...address, ...(quote ? { context: { message_id: quote } } : {}) }
      let r
      if (file) {
        const form = new FormData()
        form.set('messaging_product', 'whatsapp')
        form.set('type', file.mime)
        form.set('file', new Blob([/** @type {Uint8Array<ArrayBuffer>} */ (file.data)], { type: file.mime }), file.name)
        const { id } = await call(`${phoneNumberId}/media`, { method: 'POST', body: form })
        const kind = kindOf(file.mime)
        r = await post({ ...common, type: kind, [kind]: { id, ...(text && kind !== 'audio' ? { caption: text } : {}), ...(kind === 'document' ? { filename: file.name } : {}) } })
        // Un audio no lleva pie: el texto sale detrás, en su propio mensaje.
        if (text && kind === 'audio') await post({ ...common, type: 'text', text: { body: text } })
      } else {
        r = await post({ ...common, type: 'text', text: { body: text, preview_url: true } })
      }
      const wamid = r.messages?.[0]?.id
      if (!wamid) throw codeError('whatsapp-error', 'WhatsApp accepted the message without an id')
      return String(wamid)
    },

    /** Marca leído y enseña «escribiendo…» mientras el asistente contesta. @param {string} wamid */
    async typing (wamid) {
      await post({ status: 'read', message_id: wamid, typing_indicator: { type: 'text' } })
    },

    /** @param {import('./webhook.js').Media} media @returns {Promise<File>} */
    async download (media) {
      const info = await call(encodeURIComponent(media.id))
      if (Number(info.file_size) > MAX_FILE) throw codeError('file-too-large', `${Math.round(info.file_size / 1048576)} MB`)
      const res = await f(info.url, { headers: auth, signal: AbortSignal.timeout(TIMEOUT_MS) })
      if (!res.ok) throw codeError('whatsapp-error', `media download: HTTP ${res.status}`)
      const data = new Uint8Array(await res.arrayBuffer())
      if (!data.length) throw codeError('whatsapp-error', 'media download: empty file')
      return { name: media.name, mime: media.mime, data }
    }
  }
}

/** El webhook que llama Meta. Escucha solo en 127.0.0.1, detrás del nginx que termina TLS. */
import http from 'node:http'
import { validSignature, sameText, readWebhook } from './webhook.js'
import { describe } from './errors.js'

const MAX_BODY = 1024 * 1024
export const PATH = '/whatsapp'

/** @param {http.IncomingMessage} req @returns {Promise<Buffer | null>} null = demasiado grande */
async function readBody (req) {
  const parts = []
  let size = 0
  for await (const c of req) {
    size += c.length
    if (size > MAX_BODY) return null
    parts.push(c)
  }
  return Buffer.concat(parts)
}

/**
 * @param {{ config: Pick<import('./config.js').Config, 'appSecret' | 'verifyToken' | 'phoneNumberId'>, version: string,
 *   bridge: Pick<ReturnType<typeof import('./bridge.js').createBridge>, 'receive' | 'failed'>, log?: (m: string) => void }} o
 */
export function createServer ({ config, version, bridge, log = console.log }) {
  return http.createServer(async (req, res) => {
    /** @param {number} status @param {string} [text] */
    const end = (status, text = '') => { res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }); res.end(text) }
    try {
      const url = new URL(req.url || '/', 'http://localhost')
      if (url.pathname === PATH + '/version' && req.method === 'GET') return end(200, version)
      if (url.pathname !== PATH) return end(404)
      if (req.method === 'GET') {
        const ok = url.searchParams.get('hub.mode') === 'subscribe' && sameText(url.searchParams.get('hub.verify_token') || '', config.verifyToken)
        return ok ? end(200, url.searchParams.get('hub.challenge') || '') : end(403)
      }
      if (req.method !== 'POST') return end(405)
      const raw = await readBody(req)
      if (!raw) return end(413)
      const header = req.headers['x-hub-signature-256']
      if (!validSignature(raw, Array.isArray(header) ? header[0] : header, config.appSecret)) return end(401)
      const { messages, failures } = readWebhook(JSON.parse(raw.toString('utf8')), config.phoneNumberId)
      for (const m of messages) await bridge.receive(m)
      for (const f of failures) await bridge.failed(f)
      end(200)
    } catch (e) {
      // 500 a propósito: Meta vuelve a mandar el aviso.
      log(`[whatsapp] webhook not processed: ${describe(e)}`)
      end(500)
    }
  })
}

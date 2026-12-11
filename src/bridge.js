/**
 * El puente: WhatsApp ↔ messenger, un chat por persona.
 *
 *   · lo que escribe la persona sale a los aparatos del dueño, con el `chat` de esa persona;
 *   · el asistente contesta en cuanto llega, y el dueño ve en el chat lo que dijo;
 *   · cuando el dueño escribe en ese chat, la conversación es suya y el asistente se calla,
 *     hasta que el dueño escriba `/bot` (dueño, 2026-12-11).
 *
 * Meta reintenta un aviso hasta que se le contesta 200, así que aquí no hay cola propia: si un
 * mensaje no pudo salir hacia el messenger, `receive` lanza y Meta lo vuelve a mandar.
 */
import { createHash } from 'node:crypto'
import { codeError, describe } from './errors.js'

/** Respuestas del asistente por chat en 24 h: dos contestadores automáticos no se hablan sin fin. */
export const BOT_DAILY_LIMIT = 40
const DAY = 24 * 60 * 60 * 1000
const BOT_CTX = { title: '🤖 Asistente' }
const NOTE_CTX = { title: 'WhatsApp' }

/**
 * @typedef {import('./webhook.js').Incoming} Incoming
 * @typedef {{ text?: string, file?: import('./cloud.js').File | null, chat?: { id: string, title: string } | null, ctx?: { title: string } | null, mid?: string | null }} OwnOut
 * @typedef {{ id: string, text: string, file: import('./cloud.js').File | null, re: string | null, chat: { id: string, title: string } | null }} OwnIn
 */

/** Lo que el dueño lee cuando WhatsApp no entrega. @param {number | null} code @param {string} detail */
export function failureText (code, detail) {
  if (code === 131047) return 'No se entregó: pasaron más de 24 horas desde su último mensaje. WhatsApp te deja escribirle cuando esa persona vuelva a escribir.'
  return `No se entregó: ${detail}${code ? ` (${code})` : ''}`
}

/** El id en el messenger sale del de WhatsApp. @param {string} prefix @param {string} wamid */
const midFor = (prefix, wamid) => prefix + '-' + createHash('sha256').update(wamid).digest('hex').slice(0, 40)

/**
 * @param {{ state: import('./state.js').State, cloud: import('./cloud.js').Cloud, assistant: import('./assistant.js').Assistant,
 *   sendOwn: (m: OwnOut) => Promise<unknown>, log?: (m: string) => void, now?: () => number }} o
 */
export function createBridge ({ state, cloud, assistant, sendOwn, log = console.log, now = Date.now }) {
  /** Avisos que se están atendiendo: Meta puede repetir uno antes de que acabe. @type {Map<string, Promise<void>>} */
  const busy = new Map()
  /** Lo que sale hacia una persona va en orden, uno a la vez. @type {Map<string, Promise<unknown>>} */
  const turn = new Map()
  /** Sube con cada mensaje del chat: una respuesta pensada antes del último mensaje se tira. @type {Map<string, number>} */
  const version = new Map()
  /** @param {string} chatId */
  const bump = (chatId) => { const v = (version.get(chatId) || 0) + 1; version.set(chatId, v); return v }

  /** @template T @param {string} chatId @param {() => Promise<T>} job @returns {Promise<T>} */
  const inOrder = (chatId, job) => {
    const p = (turn.get(chatId) || Promise.resolve()).then(job)
    const quiet = p.catch(() => {})
    turn.set(chatId, quiet)
    quiet.then(() => { if (turn.get(chatId) === quiet) turn.delete(chatId) })
    return p
  }

  /** @param {string} chatId */
  const roomOf = (chatId) => ({ id: chatId, title: state.chat(chatId)?.title || 'WhatsApp' })

  /** Un aviso para el dueño dentro del chat. @param {string} chatId @param {string} text */
  const note = (chatId, text) => sendOwn({ text: 'ℹ️ ' + text, chat: roomOf(chatId), ctx: NOTE_CTX })
    .catch((e) => log(`[whatsapp] could not notify the owner: ${describe(e)}`))

  /** @param {Incoming} m */
  async function deliver (m) {
    const chat = state.open(m)
    const room = roomOf(m.chatId)
    // El id sale del de WhatsApp: si Meta repite el aviso, el messenger reconoce el mensaje.
    const mid = midFor('wa', m.wamid)
    let missing = ''
    if (m.media) {
      try {
        await sendOwn({ text: m.text, file: await cloud.download(m.media), chat: room, mid })
      } catch (e) {
        log(`[whatsapp] file not delivered: ${describe(e)}`)
        missing = `[No se pudo traer el archivo «${m.media.name}»: ${describe(e)}]`
      }
    }
    if (!m.media || missing) await sendOwn({ text: [missing, m.text].filter(Boolean).join('\n') || '[Mensaje vacío]', chat: room, mid })
    state.link({ mid, wamid: m.wamid, chatId: m.chatId })
    state.addTurn(chat, 'user', [m.media ? `[La persona mandó un archivo (${m.media.mime}) que tú no puedes abrir]` : '', m.text].filter(Boolean).join('\n') || '[Mensaje vacío]')
    state.save()
    // Una reacción no pide respuesta ni cancela la que el asistente está pensando.
    if (!m.answerable) return
    const v = bump(m.chatId)
    if (chat.held === 'bot') inOrder(m.chatId, () => answer(m, v)).catch((e) => log(`[whatsapp] assistant failed: ${describe(e)}`))
  }

  /** @param {Incoming} m @param {number} v */
  async function answer (m, v) {
    const chat = state.chat(m.chatId)
    const current = () => chat?.held === 'bot' && version.get(m.chatId) === v
    if (!chat || !current()) return
    chat.botAt = chat.botAt.filter((t) => t > now() - DAY)
    if (chat.botAt.length >= BOT_DAILY_LIMIT) {
      chat.held = 'owner'
      state.save()
      await note(m.chatId, `El asistente ya contestó ${BOT_DAILY_LIMIT} veces hoy en este chat y se detuvo. Sigue tú, o escribe /bot para que continúe.`)
      return
    }
    cloud.typing(m.wamid).catch((e) => log(`[whatsapp] typing indicator: ${describe(e)}`))
    const mid = midFor('bot', m.wamid)
    let text
    try {
      text = await assistant(chat.turns)
      if (!text) throw codeError('llm-empty', 'the model returned no text')
    } catch (e) {
      await note(m.chatId, `El asistente no pudo contestar (${describe(e)}). Esta persona espera una respuesta.`)
      return
    }
    // Mientras pensaba, el dueño tomó el chat o la persona escribió otra cosa: esto ya no va.
    if (!current()) return
    try {
      await out(m.chatId, { mid, text })
    } catch (e) {
      await note(m.chatId, whyNot(e))
      return
    }
    chat.botAt.push(now())
    state.save()
    await sendOwn({ text, chat: roomOf(m.chatId), ctx: BOT_CTX, mid })
  }

  /** Manda a la persona y apunta qué mensaje es. @param {string} chatId @param {{ mid: string, text: string, file?: import('./cloud.js').File | null, quote?: string | null }} msg */
  async function out (chatId, { mid, text, file = null, quote = null }) {
    const chat = state.chat(chatId)
    if (!chat) throw codeError('unknown-chat', 'this chat is not known here')
    const wamid = await cloud.send(chat, { text, file, quote })
    state.link({ mid, wamid, chatId })
    state.addTurn(chat, 'assistant', [file ? `[Archivo enviado: ${file.name}]` : '', text].filter(Boolean).join('\n'))
    state.save()
  }

  /** @param {unknown} e */
  const whyNot = (e) => {
    const err = /** @type {{ meta?: number | null, message?: string }} */ (e)
    return failureText(err.meta ?? null, err.message || String(e))
  }

  return {
    /** Un mensaje de WhatsApp. Lanza si no pudo salir hacia el messenger. @param {Incoming} m @returns {Promise<void>} */
    receive (m) {
      if (state.byWamid(m.wamid)) return Promise.resolve()
      const running = busy.get(m.wamid)
      if (running) return running
      const p = deliver(m).finally(() => busy.delete(m.wamid))
      busy.set(m.wamid, p)
      return p
    },

    /** WhatsApp aceptó un mensaje y luego no lo entregó. @param {import('./webhook.js').Failure} f */
    async failed (f) {
      const link = state.byWamid(f.wamid)
      if (link) await note(link.chatId, failureText(f.code, f.detail))
    },

    /** Lo que escribe el dueño en el messenger. @param {OwnIn} m @returns {Promise<void>} */
    async fromOwner (m) {
      if (!m.chat) {
        await sendOwn({ text: 'ℹ️ Este mensaje no le llegó a nadie. Para contestar a una persona, escribe en su chat (hace falta el messenger actualizado).', ctx: NOTE_CTX })
        return
      }
      const { id } = m.chat
      const chat = state.chat(id)
      if (!chat) return void await note(id, 'No se entregó: este chat ya no está en el servidor de WhatsApp.')
      if (m.text.trim().toLowerCase() === '/bot' && !m.file) {
        chat.held = 'bot'
        chat.botAt = []
        state.save()
        return void await note(id, 'El asistente vuelve a llevar este chat. Contestará el próximo mensaje; escribe aquí para tomarlo de nuevo.')
      }
      const taken = chat.held === 'bot'
      chat.held = 'owner'
      bump(id)
      state.save()
      if (taken) await note(id, 'Tomaste la conversación: el asistente ya no contesta aquí. Escribe /bot para devolvérsela.')
      await inOrder(id, async () => {
        if (state.byMid(m.id)) return
        const quoted = m.re ? state.byMid(m.re) : null
        const quote = quoted?.chatId === id ? quoted.wamid : null
        try {
          await out(id, { mid: m.id, text: m.text, file: m.file, quote })
          if (m.re && !quote) await note(id, 'Tu respuesta se entregó sin la cita: ese mensaje ya no está en el registro.')
        } catch (e) {
          log(`[whatsapp] send failed: ${describe(e)}`)
          await note(id, whyNot(e))
        }
      })
    },

    /** Para las pruebas: espera a lo que esté en marcha. */
    async idle () { while (turn.size) await Promise.all(turn.values()) }
  }
}

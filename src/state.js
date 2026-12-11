/**
 * Lo que el agente tiene que recordar entre arranques: quién lleva cada conversación, sus últimos
 * mensajes (lo que lee el asistente) y qué mensaje del messenger es cuál en WhatsApp (para citar).
 * Un solo archivo, cifrado con `@dotrino/vault/atrest` y escrito con rename: entero o nada.
 */
import fs from 'node:fs'
import path from 'node:path'
import { atRestFor } from '@dotrino/vault/atrest'

const MAX_TURNS = 20
const MAX_LINKS = 5000

/**
 * @typedef {{ role: 'user' | 'assistant', content: string }} Turn
 * @typedef {object} Chat
 * @property {string} title
 * @property {string | null} to
 * @property {string | null} recipient
 * @property {'bot' | 'owner'} held   quién lleva la conversación
 * @property {Turn[]} turns
 * @property {number[]} botAt         cuándo contestó el asistente (para el tope diario)
 * @typedef {{ mid: string, wamid: string, chatId: string }} Link
 * @typedef {{ chats: Record<string, Chat>, links: Link[] }} Data
 */

export class State {
  /** @param {string} dir */
  constructor (dir) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    this.file = path.join(dir, 'whatsapp-state.json')
    this.box = atRestFor(dir)
    // Un archivo que no se puede leer para el arranque: empezar de cero devolvería al asistente
    // las conversaciones que el dueño ya tomó.
    /** @type {Data} */
    this.data = fs.existsSync(this.file) ? JSON.parse(this.box.decrypt(fs.readFileSync(this.file, 'utf8'))) : { chats: {}, links: [] }
  }

  save () {
    const tmp = this.file + '.tmp'
    fs.writeFileSync(tmp, this.box.encrypt(JSON.stringify(this.data)), { mode: 0o600 })
    fs.renameSync(tmp, this.file)
  }

  /** @param {string} id @returns {Chat | null} */
  chat (id) { return this.data.chats[id] || null }

  /** @param {import('./webhook.js').Incoming} m @returns {Chat} */
  open (m) {
    const c = this.data.chats[m.chatId] ||= { title: m.title, to: m.to, recipient: m.recipient, held: 'bot', turns: [], botAt: [] }
    c.title = m.title
    if (m.to) c.to = m.to
    if (m.recipient) c.recipient = m.recipient
    return c
  }

  /** @param {Chat} chat @param {Turn['role']} role @param {string} content */
  addTurn (chat, role, content) {
    chat.turns.push({ role, content })
    chat.turns.splice(0, chat.turns.length - MAX_TURNS)
  }

  /** @param {Link} link */
  link (link) {
    this.data.links.push(link)
    this.data.links.splice(0, this.data.links.length - MAX_LINKS)
  }

  /** @param {string} mid */
  byMid (mid) { return this.data.links.find((l) => l.mid === mid) || null }
  /** @param {string} wamid */
  byWamid (wamid) { return this.data.links.find((l) => l.wamid === wamid) || null }
}

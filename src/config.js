/**
 * La configuración sale de las variables que pone `dotrino-env run --ns whatsapp` (el cajón
 * `whatsapp` de la bóveda). Si falta una, no arranca: nada de valores por defecto en un secreto.
 */
import { codeError } from './errors.js'

export const NS = 'whatsapp'
export const LABEL = 'whatsapp'

/**
 * @typedef {object} Config
 * @property {string} token          token permanente del usuario del sistema
 * @property {string} appSecret      con el que Meta firma cada aviso
 * @property {string} verifyToken    el que se escribe en Meta al dar de alta el webhook
 * @property {string} phoneNumberId  el ÚNICO número que atiende
 * @property {string} deepseekKey
 */

/** @param {Record<string, string | undefined>} env @returns {Config} */
export function readConfig (env) {
  /** @param {string} name */
  const need = (name) => {
    const v = (env[name] || '').trim()
    if (!v) throw codeError('missing-config', `${name} is not set: it lives in the "${NS}" drawer of the vault`)
    return v
  }
  return {
    token: need('WHATSAPP_TOKEN'),
    appSecret: need('WHATSAPP_APP_SECRET'),
    verifyToken: need('WHATSAPP_VERIFY_TOKEN'),
    phoneNumberId: need('WHATSAPP_PHONE_NUMBER_ID'),
    deepseekKey: need('DEEPSEEK_API_KEY')
  }
}

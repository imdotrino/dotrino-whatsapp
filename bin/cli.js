#!/usr/bin/env node
/**
 * dotrino-whatsapp — lleva un número de WhatsApp Business al messenger de Dotrino.
 *
 *   dotrino-whatsapp enroll '<invitación>'   lo empareja como un aparato de la cuenta
 *   dotrino-whatsapp info [--json]           qué aparato es
 *   dotrino-env run --ns whatsapp -- dotrino-whatsapp serve
 */
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { startRemoteAgent } from '@dotrino/remote-agent/agent'
import { enroll, parseQr, loadLink, dataDir } from '@dotrino/remote-agent/link'
import { deviceInfo, formatDeviceInfo } from '@dotrino/vault/device-info'
import { watchDependencies } from '@dotrino/update/deps'
import { readConfig, LABEL } from '../src/config.js'
import { cloudApi } from '../src/cloud.js'
import { deepseekAssistant } from '../src/assistant.js'
import { State } from '../src/state.js'
import { createBridge } from '../src/bridge.js'
import { createServer } from '../src/server.js'
import { codeError, describe } from '../src/errors.js'

const { version } = createRequire(import.meta.url)('../package.json')
const [cmd, ...args] = process.argv.slice(2)
const dir = process.env.WHATSAPP_DIR || dataDir('dotrino-whatsapp')
const log = console.log

async function serve () {
  const config = readConfig(process.env)
  if (!loadLink(dir)) throw codeError('not-enrolled', `run \`dotrino-whatsapp enroll <invite>\` first (dir ${dir})`)
  const state = new State(dir)
  /** @type {ReturnType<typeof createBridge> | null} */
  let bridge = null
  const agent = await startRemoteAgent({
    label: LABEL, product: LABEL, version, dir,
    onOwnMessage: (m) => { bridge?.fromOwner(m).catch((e) => log(`[whatsapp] owner message failed: ${describe(e)}`)) }
  })
  bridge = createBridge({ state, cloud: cloudApi(config), assistant: deepseekAssistant({ apiKey: config.deepseekKey }), sendOwn: agent.sendOwn, log })
  const port = Number(process.env.PORT || 8097)
  const server = createServer({ config, version, bridge, log })
  server.listen(port, '127.0.0.1', () => log(`[whatsapp] ${version} listening on 127.0.0.1:${port}`))
  watchDependencies({ dir: fileURLToPath(new URL('..', import.meta.url)), match: /^@dotrino\//, name: LABEL, log })
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { server.close(); agent.close(); process.exit(0) })
}

try {
  if (cmd === 'serve') await serve()
  else if (cmd === 'enroll' && args[0]) {
    await enroll({
      qr: await parseQr(args[0]), dir, label: LABEL,
      onChallenge: ({ deviceId, code }) => log(`aparato ${deviceId} · aprueba en la bóveda con:  dotrino-vault approve ${code}`)
    })
    log('enrolado')
    process.exit(0)
  } else if (cmd === 'info') {
    const link = loadLink(dir)
    if (!link) throw codeError('not-enrolled', `not enrolled (dir ${dir})`)
    const i = await deviceInfo(link, { kind: LABEL, name: LABEL, version, dir })
    log(args.includes('--json') ? JSON.stringify(i, null, 2) : formatDeviceInfo(i))
  } else {
    console.error("uso: dotrino-whatsapp serve | enroll '<invitación>' | info [--json]")
    process.exit(2)
  }
} catch (e) { console.error('[whatsapp]', describe(e)); process.exit(1) }

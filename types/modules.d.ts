// Tipos de los pilares que no publican declaraciones (vault y ai traen JS sin .d.ts). Solo lo
// que usa este agente, copiado del JSDoc de cada pilar.

declare module '@dotrino/vault/atrest' {
  export function atRestFor(dir: string): { encrypt(text: string): string, decrypt(text: string): string }
}

declare module '@dotrino/vault/device-info' {
  export function deviceInfo(link: unknown, o: { kind: string, name?: string | null, version?: string, dir?: string }): Promise<Record<string, unknown>>
  export function formatDeviceInfo(info: Record<string, unknown>): string
}

declare module '@dotrino/ai' {
  export function createAI(o: { provider: string, apiKey: string, fetch?: typeof fetch, timeoutMs?: number }): {
    ask(req: { system?: string, messages: { role: 'user' | 'assistant', content: string }[], temperature?: number, maxTokens?: number }): Promise<string>
  }
}

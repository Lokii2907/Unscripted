// Thin client for the FastAPI backend. No API keys live in the browser.
// The API base is resolved once at startup (see initApi) so a deployed frontend can be pointed at a new backend
// without rebuilding: VITE_API_URL (build time) > local dev > api-config.json (runtime).
export let API = import.meta.env.VITE_API_URL || ''
const CONFIG_URLS = [
  'https://raw.githubusercontent.com/Lokii2907/Unscripted/main/api-config.json', // editable without a redeploy
  '/api-config.json',
]
const isLocalHost = /^(localhost|127\.0\.0\.1|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname)

export async function initApi() {
  if (API) return API
  if (isLocalHost) { API = `${location.protocol}//${location.hostname}:8000`; return API }
  for (const u of CONFIG_URLS) {
    try {
      const r = await fetch(u + (u.startsWith('http') ? `?t=${Date.now()}` : ''), { cache: 'no-store' })
      if (!r.ok) continue
      const url = ((await r.json()).api_url || '').trim().replace(/\/+$/, '')
      if (/^https:\/\//.test(url)) { API = url; return API }
    } catch { /* try the next source */ }
  }
  return API
}

export const asset = (p) => (!p ? '' : /^(https?:|data:|blob:)/.test(p) ? p : API + p)

async function json(res) {
  if (!res.ok) {
    let msg = ''
    try { msg = (await res.json()).detail || '' } catch { /* ignore */ }
    throw new Error(msg || `Request failed (${res.status})`)
  }
  return res.json()
}

const post = (path, body) =>
  fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(json)

export const health = () => fetch(API + '/health').then(json)
export const demoSample = () => fetch(API + '/demo-sample').then(json)

export const analyzeRx = (rxFile, stripFile) => {
  const fd = new FormData()
  fd.append('rx', rxFile)
  if (stripFile) fd.append('strip', stripFile)
  return fetch(API + '/analyze-rx', { method: 'POST', body: fd }).then(json)
}

export const preview = (medicines) => post('/preview', { medicines })
export const publish = (payload) => post('/publish', payload)
export const getPublished = () => fetch(API + '/published').then(json)

export const verifyStrip = ({ blob, medicineId, slot, language, simulate }) => {
  const fd = new FormData()
  if (blob) fd.append('strip', blob, 'strip.jpg')
  fd.append('medicine_id', medicineId || '')
  fd.append('slot', slot || '')
  fd.append('language', language || 'ta')
  if (simulate) fd.append('simulate', simulate)
  return fetch(API + '/verify-strip', { method: 'POST', body: fd }).then(json)
}

// Returns an audio Blob, or null when the backend asks us to use browser speech synthesis.
export const tts = async (text, lang) => {
  const res = await fetch(API + '/tts', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, lang }),
  })
  if (!res.ok) return null
  return res.blob()
}

export const postEvent = (ev) => post('/events', ev)
export const getEvents = () => fetch(API + '/events').then(json)
export const clearEvents = () => fetch(API + '/events/clear', { method: 'POST' }).then(json)

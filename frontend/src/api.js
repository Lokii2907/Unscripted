// Thin client for the FastAPI backend. No API keys live in the browser.
// API base. Order: VITE_API_URL (build time) > local dev (same host, :8000) > built-in default (the hosted backend).
// The default is used immediately, so the page NEVER waits on the network to render; api-config.json is only a
// background override (handy to repoint the site at a new backend without rebuilding).
const DEFAULT_API = 'https://marundhumitra-api.onrender.com'
export let API = import.meta.env.VITE_API_URL || ''
const CONFIG_URLS = ['/api-config.json', 'https://raw.githubusercontent.com/Lokii2907/Unscripted/main/api-config.json']
const isLocalHost = /^(localhost|127\.0\.0\.1|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname)

const timed = (url, ms, opts = {}) => {
  const c = new AbortController()
  const t = setTimeout(() => c.abort(), ms)
  return fetch(url, { ...opts, signal: c.signal }).finally(() => clearTimeout(t))
}

export async function initApi() {
  if (API) return API
  if (isLocalHost) { API = `${location.protocol}//${location.hostname}:8000`; return API }
  API = DEFAULT_API                       // usable straight away
  ;(async () => {                         // background refresh, never awaited by the UI
    for (const u of CONFIG_URLS) {
      try {
        const r = await timed(u + (u.startsWith('http') ? `?t=${Date.now()}` : ''), 4000, { cache: 'no-store' })
        if (!r.ok) continue
        const url = ((await r.json()).api_url || '').trim().replace(/\/+$/, '')
        if (/^https:\/\//.test(url)) { if (url !== API) console.info('[api] using backend from api-config.json:', url); API = url; return }
      } catch { /* try the next source */ }
    }
  })()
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

// A sleeping Render instance can take ~60 s to answer its first request, so allow for that.
export const health = (ms = 70000) => timed(API + '/health', ms).then(json)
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

// Speech from the backend (ElevenLabs, or its on-disk cache of an earlier ElevenLabs render).
// Resolves { blob } on success, or { blob: null, reason } when the caller should use browser speech instead.
export const tts = async (text, lang) => {
  let res
  try {
    res = await fetch(API + '/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, lang }) })
  } catch (e) {
    console.warn('[tts] FALLBACK -> browser speech. Backend unreachable:', e.message)
    return { blob: null, reason: 'backend unreachable' }
  }
  if (!res.ok) {
    let reason = `HTTP ${res.status}`
    try { reason = (await res.json()).reason || reason } catch { /* keep status */ }
    console.warn('[tts] FALLBACK -> browser speech. ElevenLabs unavailable:', reason)
    return { blob: null, reason }
  }
  const source = res.headers.get('X-TTS-Source') || 'elevenlabs'
  console.info(`[tts] OK ElevenLabs voice (${source}) voice=${res.headers.get('X-TTS-Voice') || '?'} model=${res.headers.get('X-TTS-Model') || '?'}`)
  return { blob: await res.blob(), source }
}

// Tell the server log that the browser's own voice was used (so the log shows both outcomes).
export const reportBrowserSpeech = (lang, reason, chars) =>
  fetch(API + '/tts/report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lang, reason, chars }) }).catch(() => {})

export const postEvent = (ev) => post('/events', ev)
export const getEvents = () => fetch(API + '/events').then(json)
export const clearEvents = () => fetch(API + '/events/clear', { method: 'POST' }).then(json)

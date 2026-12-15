// ZERO-TEXT PATIENT VIEW — no words, letters or numbers are rendered anywhere in this file's output.
// Only SVG icons, generated blister-pack images, colours, audio and big tactile buttons.
import React, { useCallback, useEffect, useRef, useState } from 'react'
import * as api from './api.js'
import {
  Camera, Check, Clipboard, Cross, FOOD_ICON, ImageIcon, OkBadge, PillCapsule, PillRound, SLOT_ICON, Shutter, Speaker, Spinner, StopBadge, WarnBadge,
} from './icons.jsx'

const SLOTS = ['morning', 'afternoon', 'night']
const LANG_TAG = { ta: 'ta-IN', hi: 'hi-IN' }

// ---- audio ---------------------------------------------------------------
let current = null          // currently playing <audio>
let actx = null
const stopAudio = () => {
  if (current) { current.pause(); current = null }
  window.speechSynthesis?.cancel()
}
const tone = (freqs, { dur = 0.16, gap = 0.04, type = 'sine', vol = 0.25 } = {}) => {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)()
    let t = actx.currentTime
    freqs.forEach((f) => {
      const o = actx.createOscillator(); const g = actx.createGain()
      o.type = type; o.frequency.value = f; o.connect(g); g.connect(actx.destination)
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
      o.start(t); o.stop(t + dur + 0.02); t += dur + gap
    })
  } catch { /* audio is best-effort */ }
}
const CHIME = { match: () => tone([660, 880, 1175]), uncertain: () => tone([440, 440], { dur: 0.22 }), mismatch: () => tone([300, 220, 300, 220], { dur: 0.2, type: 'sawtooth', vol: 0.2 }) }

// ElevenLabs via backend /tts; falls back to the browser's speechSynthesis (never silent on bad Wi-Fi)
const voicesReady = () => new Promise((res) => {
  const have = () => window.speechSynthesis.getVoices().length > 0
  if (have()) return res()
  const done = () => res()
  window.speechSynthesis.addEventListener('voiceschanged', done, { once: true })
  setTimeout(done, 800)
})

async function speak(text, lang, onEnd) {
  stopAudio()
  if (!text) return onEnd?.()
  const r = await api.tts(text, lang)
  if (r.blob) {
    const url = URL.createObjectURL(r.blob)
    const a = new Audio(url)
    current = a
    const finish = () => { if (current === a) current = null; URL.revokeObjectURL(url); onEnd?.() }
    a.onended = finish
    a.onerror = () => { console.warn('[tts] audio element failed to play; falling back to browser speech'); finish() }
    try { await a.play(); return } catch (e) { console.warn('[tts] play() blocked:', e.message); current = null }
  }
  // ---- fallback: the browser's own voice (never leave the patient in silence)
  api.reportBrowserSpeech(lang, r.reason || 'audio playback failed', text.length)
  if (!('speechSynthesis' in window)) { console.warn('[tts] no speechSynthesis available either'); return onEnd?.() }
  await voicesReady()
  const u = new SpeechSynthesisUtterance(text)
  u.lang = LANG_TAG[lang] || 'ta-IN'
  u.rate = 0.9                                   // a touch slower = clearer for elderly listeners
  const v = speechSynthesis.getVoices().find((x) => x.lang?.toLowerCase().replace('_', '-').startsWith(lang))
  if (v) { u.voice = v; console.info(`[tts] browser speech voice: ${v.name} (${v.lang})`) }
  else console.warn(`[tts] no ${lang} voice installed in this browser; the default voice will mispronounce it`)
  u.onend = () => onEnd?.()
  u.onerror = () => onEnd?.()
  speechSynthesis.speak(u)
}

const keyOf = (m, slot) => m.id + ':' + slot

export default function Patient({ published, setPublished }) {
  const pub = published && published.medicines?.length ? published : null
  const [slot, setSlot] = useState('morning')
  const [selId, setSelId] = useState(null)
  const [vstate, setVstate] = useState('idle')      // idle | loading | match | uncertain | mismatch
  const [results, setResults] = useState({})         // key -> verdict
  const [thumbs, setThumbs] = useState({})
  const [done, setDone] = useState({})               // key -> taken | skipped
  const [flash, setFlash] = useState(null)
  const [playing, setPlaying] = useState(false)
  const [cam, setCam] = useState(false)
  const videoRef = useRef(null)
  const streamRef = useRef(null)
  const fileRef = useRef(null)
  const lang = pub?.language || 'ta'

  // keep in sync with whatever the pharmacist last published
  useEffect(() => {
    const t = setInterval(() => api.getPublished().then((p) => { if (p.version && p.version !== published?.version) setPublished(p) }).catch(() => {}), 4000)
    return () => clearInterval(t)
  }, [published?.version, setPublished])

  const slotsWithMeds = SLOTS.filter((s) => pub?.medicines.some((m) => m.timing_slots.includes(s)))
  useEffect(() => {
    if (!pub) return
    const h = new Date().getHours()
    const pref = h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'night'
    setSlot(slotsWithMeds.includes(pref) ? pref : slotsWithMeds[0] || 'morning')
    setDone({}); setResults({}); setThumbs({}); setVstate('idle'); stopAudio()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pub?.version])

  const meds = pub ? pub.medicines.filter((m) => m.timing_slots.includes(slot)) : []
  const sel = meds.find((m) => m.id === selId) || meds.find((m) => !done[keyOf(m, slot)]) || meds[0]
  useEffect(() => { setSelId(sel?.id || null) }, [slot, pub?.version]) // eslint-disable-line react-hooks/exhaustive-deps

  const pickSlot = (s) => { stopAudio(); setPlaying(false); setVstate('idle'); setSlot(s); setSelId(null) }
  const pickMed = (m) => { setSelId(m.id); setVstate(results[keyOf(m, slot)] ? results[keyOf(m, slot)].toLowerCase() : 'idle') }

  // ---- speaker
  const toggleSpeak = async () => {
    if (playing) { stopAudio(); setPlaying(false); return }
    const text = pub?.scripts?.[slot]?.[lang]
    setPlaying(true)
    await speak(text, lang, () => setPlaying(false))
  }

  // ---- verification
  const runVerify = useCallback(async ({ blob, simulate }) => {
    if (!sel) return
    stopAudio(); setPlaying(false); setVstate('loading')
    const k = keyOf(sel, slot)
    let verdict = 'UNCERTAIN'; let alert = pub?.alerts?.UNCERTAIN?.[lang]
    try {
      const r = await api.verifyStrip({ blob, medicineId: sel.id, slot, language: lang, simulate })
      verdict = r.verdict; alert = r.alert
      setThumbs((t) => ({ ...t, [k]: r.thumb }))
    } catch { /* keep UNCERTAIN: never fail open */ }
    setResults((x) => ({ ...x, [k]: verdict }))
    setVstate(verdict.toLowerCase())
    CHIME[verdict.toLowerCase()]?.()
    setTimeout(() => speak(alert, lang), 450)
  }, [sel, slot, lang, pub])

  // ---- camera
  const closeCam = () => { streamRef.current?.getTracks().forEach((t) => t.stop()); streamRef.current = null; setCam(false) }
  const openCam = async () => {
    if (!sel || vstate === 'loading') return
    if (!navigator.mediaDevices?.getUserMedia) return fileRef.current?.click()
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      streamRef.current = s; setCam(true)
    } catch { fileRef.current?.click() }
  }
  useEffect(() => { if (cam && videoRef.current && streamRef.current) { videoRef.current.srcObject = streamRef.current; videoRef.current.play().catch(() => {}) } }, [cam])
  useEffect(() => () => streamRef.current?.getTracks().forEach((t) => t.stop()), [])
  const snap = () => {
    const v = videoRef.current
    if (!v || !v.videoWidth) return
    const c = document.createElement('canvas')
    const sc = Math.min(1, 1280 / v.videoWidth)
    c.width = v.videoWidth * sc; c.height = v.videoHeight * sc
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height)
    c.toBlob((b) => { closeCam(); b && runVerify({ blob: b }) }, 'image/jpeg', 0.9)
  }
  const onFile = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) { closeCam(); runVerify({ blob: f }) } }

  // ---- confirm / skip
  const advance = (m) => {
    const next = meds.find((x) => x.id !== m.id && !done[keyOf(x, slot)])
    setSelId(next ? next.id : m.id); setVstate('idle')
  }
  const confirm = async () => {
    if (!sel) return
    const k = keyOf(sel, slot)
    if (vstate === 'mismatch' || results[k] === 'MISMATCH') {          // never let a wrong strip be confirmed
      setVstate('idle'); requestAnimationFrame(() => setVstate('mismatch'))
      speak(pub?.alerts?.MISMATCH?.[lang], lang); return
    }
    stopAudio(); setPlaying(false)
    setFlash('green'); setTimeout(() => setFlash(null), 1100); CHIME.match()
    setDone((d) => ({ ...d, [k]: 'taken' }))
    api.postEvent({ medicine_id: sel.id, slot, kind: 'taken', verdict: results[k] || '', thumb: thumbs[k] || '' }).catch(() => {})
    advance(sel)
  }
  const skip = () => {
    if (!sel) return
    const k = keyOf(sel, slot)
    stopAudio(); setPlaying(false)
    setFlash('red'); setTimeout(() => setFlash(null), 1100)
    setDone((d) => ({ ...d, [k]: 'skipped' }))
    api.postEvent({ medicine_id: sel.id, slot, kind: 'skipped', verdict: results[k] || '', thumb: thumbs[k] || '' }).catch(() => {})
    advance(sel)
  }

  return (
    <div className="patient-wrap">
      <div className="frame" data-state={vstate === 'loading' ? 'idle' : vstate}>
        {/* time-of-day */}
        <div className="slotbar">
          {SLOTS.map((s) => {
            const I = SLOT_ICON[s]
            return (
              <button key={s} className={'slotbtn ' + s} aria-pressed={slot === s} disabled={!slotsWithMeds.includes(s)} onClick={() => pickSlot(s)}>
                <I size={56} />
              </button>
            )
          })}
        </div>

        {/* medicine cards */}
        {pub ? (
          <div className="cards">
            {meds.map((m) => {
              const k = keyOf(m, slot)
              const Food = FOOD_ICON[m.food_rule]
              const n = Math.max(1, Math.min(3, m.slot_counts?.[slot] || 1))
              const v = results[k]
              return (
                <button key={m.id} className={'dose' + (done[k] ? ' done' : '') + (Food ? '' : ' nofood')} style={{ '--card': m.style?.card }} aria-pressed={sel?.id === m.id} onClick={() => pickMed(m)}>
                  {Food && <div className="food"><Food size={60} /></div>}
                  <img className="strip" src={api.asset(m.strip_url)} alt="" />
                  <div className="pills">
                    {Array.from({ length: n }).map((_, i) => (m.form === 'capsule'
                      ? <PillCapsule key={i} size={38} a={m.style?.pill} b={m.style?.pill_b} />
                      : <PillRound key={i} size={38} color={m.style?.pill} />))}
                  </div>
                  {done[k] && <div className="mark">{done[k] === 'taken' ? <OkBadge size={52} /> : <StopBadge size={52} />}</div>}
                  {!done[k] && v && <div className="mark">{v === 'MATCH' ? <OkBadge size={46} /> : v === 'UNCERTAIN' ? <WarnBadge size={46} /> : <StopBadge size={46} />}</div>}
                </button>
              )
            })}
          </div>
        ) : (
          <div className="empty-patient"><Clipboard size={170} /></div>
        )}

        {/* actions */}
        <div className="controls">
          <button className={'bigbtn speak' + (playing ? ' on' : '')} onClick={toggleSpeak} disabled={!pub}><Speaker size={76} playing={playing} /></button>
          <button className="bigbtn cam" onClick={openCam} disabled={!sel}>{vstate === 'loading' ? <Spinner size={68} /> : <Camera size={78} color="#fff" />}</button>
          <button className="bigbtn yes" onClick={confirm} disabled={!sel}><Check size={86} /></button>
          <button className="bigbtn no" onClick={skip} disabled={!sel}><Cross size={80} /></button>
        </div>

        {flash && <div className={'flash ' + flash}>{flash === 'green' ? <Check size={190} /> : <Cross size={170} />}</div>}

        {cam && (
          <div className="camlayer">
            <video ref={videoRef} playsInline muted />
            <div className="bar">
              <button className="roundbtn" onClick={closeCam}><Cross size={40} stroke={8} /></button>
              <button className="roundbtn" style={{ width: 96, height: 96, background: 'transparent' }} onClick={snap}><Shutter size={96} /></button>
              <button className="roundbtn" onClick={() => { closeCam(); fileRef.current?.click() }}><ImageIcon size={38} /></button>
            </div>
          </div>
        )}
      </div>

      {/* presenter controls — outside the patient frame, icon-only (force a result for stage demos) */}
      <div className="presenter">
        <button className="pbtn g" disabled={!sel || vstate === 'loading'} onClick={() => runVerify({ simulate: 'match' })}><Check size={34} stroke={9} /></button>
        <button className="pbtn a" disabled={!sel || vstate === 'loading'} onClick={() => runVerify({ simulate: 'uncertain' })}><WarnBadge size={44} /></button>
        <button className="pbtn r" disabled={!sel || vstate === 'loading'} onClick={() => runVerify({ simulate: 'mismatch' })}><Cross size={32} stroke={9} /></button>
        <button className="pbtn s" disabled={!sel || vstate === 'loading'} onClick={() => fileRef.current?.click()}><ImageIcon size={32} /></button>
        <input ref={fileRef} type="file" accept="image/*" capture="environment" hidden onChange={onFile} />
      </div>
    </div>
  )
}

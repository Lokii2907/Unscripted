import React, { useEffect, useMemo, useRef, useState } from 'react'
import * as api from './api.js'
import { prepDraft } from './draft.js'
import { Afternoon, Morning, Night } from './icons.jsx'

const SLOTS = [
  { id: 'morning', label: 'Morning', Icon: Morning },
  { id: 'afternoon', label: 'Afternoon', Icon: Afternoon },
  { id: 'night', label: 'Night', Icon: Night },
]
const FOOD = [
  ['before_food', 'Before food'], ['after_food', 'After food'], ['with_food', 'With food'], ['any', 'Any time'],
]
const STEPS = [
  'Reading handwriting with Gemini Vision…',
  'Normalising shorthand and running safety checks with Adaption…',
  'Drafting Tamil / Hindi instructions and rendering blister packs…',
]

const FOOD_WORD = { before_food: 'before food', after_food: 'after food', with_food: 'with food', any: 'any time' }
const riskOf = (m) => {
  const open = m.flags.filter((f) => f.level !== 'info' && !f.ack)
  if (open.some((f) => f.level === 'red')) return 'red'
  if (open.length) return 'amber'
  return 'ok'
}

function DropZone({ title, hint, file, onFile, preview }) {
  const [over, setOver] = useState(false)
  return (
    <label className={'dropzone' + (over ? ' over' : '') + (preview ? ' has' : '')}
      onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); if (e.dataTransfer.files[0]) onFile(e.dataTransfer.files[0]) }}>
      <input type="file" accept="image/*" onChange={(e) => e.target.files[0] && onFile(e.target.files[0])} />
      {preview ? <img src={preview} alt="" /> : (
        <>
          <svg width="40" height="40" viewBox="0 0 64 64" aria-hidden="true"><rect x="8" y="12" width="48" height="40" rx="8" fill="none" stroke="#64748B" strokeWidth="4" />
            <path d="M32 42V24m0 0l-8 8m8-8l8 8" stroke="#0F766E" strokeWidth="5" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <strong style={{ fontSize: 17 }}>{title}</strong>
          <span className="muted">{hint}</span>
        </>
      )}
      {file && <span className="chip slate">{file.name}</span>}
    </label>
  )
}

function Flag({ f, onAck }) {
  const needs = f.level !== 'info'
  return (
    <div className={'flag ' + f.level}>
      <span className="tag">{f.level === 'red' ? 'Alert' : f.level === 'amber' ? 'Review' : 'Note'}</span>
      <span style={{ flex: 1 }}>{f.message} <span className="src">· {f.source}</span></span>
      {needs && (
        <label><input type="checkbox" checked={!!f.ack} onChange={(e) => onAck(e.target.checked)} />Reviewed</label>
      )}
    </div>
  )
}

function MedCard({ m, onChange, onRemove }) {
  const toggleSlot = (s) => {
    const has = m.timing_slots.includes(s)
    const timing_slots = has ? m.timing_slots.filter((x) => x !== s) : [...m.timing_slots, s]
    const slot_counts = { ...m.slot_counts, [s]: m.slot_counts?.[s] || 1 }
    onChange({ timing_slots: ['morning', 'afternoon', 'night'].filter((x) => timing_slots.includes(x)), slot_counts })
  }
  const setFlag = (i, ack) => onChange({ flags: m.flags.map((f, j) => (j === i ? { ...f, ack } : f)) })
  const first = m.timing_slots.find((s) => m.voice?.[s])
  return (
    <article className="med" data-risk={riskOf(m)}>
      <div className="med-head">
        <div>
          <h4>{m.medicine_name || 'New medicine'}{m.strength ? ` · ${m.strength}` : ''}</h4>
          <div className="sub">
            {m.timing_slots.map((s) => SLOTS.find((x) => x.id === s)?.label).filter(Boolean).join(' · ') || 'No dose time set'} · {FOOD_WORD[m.food_rule] || 'any time'}
          </div>
        </div>
        {(() => {
          const r = riskOf(m); const has = m.flags.some((f) => f.level !== 'info')
          return r === 'red' ? <span className="chip red dotted">Alert — review needed</span>
            : r === 'amber' ? <span className="chip amber dotted">Needs review</span>
            : <span className="chip teal dotted">{has ? 'Reviewed' : 'No flags'}</span>
        })()}
      </div>
      <div className="med-top">
        <div className="blister">
          {m.strip_url && <img src={api.asset(m.strip_url)} alt="" />}
          <div className="row" style={{ justifyContent: 'center', gap: 6 }}>
            <span className="chip slate">{m.style?.shape || '—'}</span>
            <span className="chip slate">{m.style?.color_key || '—'} pack</span>
          </div>
          {m.reference_thumb && <img src={m.reference_thumb} alt="" style={{ marginTop: 6 }} />}
        </div>
        <div>
          <div className="fields">
            <label className="field c4">Medicine name
              <input type="text" value={m.medicine_name} onChange={(e) => onChange({ medicine_name: e.target.value })} /></label>
            <label className="field c2">Strength
              <input type="text" value={m.strength} placeholder="e.g. 40 mg" onChange={(e) => onChange({ strength: e.target.value })} /></label>
            <label className="field c2">Form
              <select value={m.form} onChange={(e) => onChange({ form: e.target.value })}>
                <option value="tablet">Tablet</option><option value="capsule">Capsule</option></select></label>
            <label className="field c2">Written shorthand
              <input type="text" value={m.raw_shorthand} onChange={(e) => onChange({ raw_shorthand: e.target.value })} /></label>
            <label className="field c2">Duration
              <input type="text" value={m.duration} onChange={(e) => onChange({ duration: e.target.value })} /></label>
            <div className="field c4">Dose times
              <div className="slots">
                {SLOTS.map(({ id, label, Icon }) => (
                  <button key={id} type="button" className="slot-btn" aria-pressed={m.timing_slots.includes(id)} onClick={() => toggleSlot(id)}>
                    <Icon size={22} />{label}
                  </button>
                ))}
              </div>
            </div>
            <label className="field c2">Food rule
              <select value={m.food_rule} onChange={(e) => onChange({ food_rule: e.target.value })}>
                {FOOD.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          </div>
        </div>
      </div>

      {m.flags.length > 0 && (
        <div className="flags">{m.flags.map((f, i) => <Flag key={i} f={f} onAck={(a) => setFlag(i, a)} />)}</div>
      )}

      {first && (
        <details className="voice">
          <summary>Spoken instructions the patient will hear</summary>
          <p><span className="chip blue">தமிழ்</span> {m.voice[first].ta}</p>
          <p style={{ marginTop: 8 }}><span className="chip blue">हिन्दी</span> {m.voice[first].hi}</p>
          {m.adaption?.tamil_voice && <p className="muted" style={{ marginTop: 10, fontSize: 14 }}>Adaption draft: {m.adaption.tamil_voice}</p>}
        </details>
      )}

      <div className="row" style={{ marginTop: 14, justifyContent: 'space-between' }}>
        <span className="muted" style={{ fontSize: 14 }}>
          {m.confidence ? `AI read confidence ${Math.round(m.confidence * 100)}%` : ''}
        </span>
        <button className="btn sm danger" type="button" onClick={onRemove}>Remove medicine</button>
      </div>
    </article>
  )
}

export default function Pharmacist({ draft, setDraft, onPublished, published, go, say, loadDemo }) {
  const [rxFile, setRxFile] = useState(null)
  const [stripFile, setStripFile] = useState(null)
  const [rxPrev, setRxPrev] = useState('')
  const [stripPrev, setStripPrev] = useState('')
  const [busy, setBusy] = useState(false)
  const [step, setStep] = useState(0)
  const [err, setErr] = useState('')
  const [publishing, setPublishing] = useState(false)
  const [justPublished, setJustPublished] = useState(false)

  useEffect(() => { if (!rxFile) return; const u = URL.createObjectURL(rxFile); setRxPrev(u); return () => URL.revokeObjectURL(u) }, [rxFile])
  useEffect(() => { if (!stripFile) return; const u = URL.createObjectURL(stripFile); setStripPrev(u); return () => URL.revokeObjectURL(u) }, [stripFile])
  useEffect(() => { if (!busy) return; setStep(0); const t = setInterval(() => setStep((s) => Math.min(s + 1, STEPS.length - 1)), 7000); return () => clearInterval(t) }, [busy])

  const analyze = async () => {
    if (!rxFile) return
    setBusy(true); setErr(''); setJustPublished(false)
    try {
      const res = await api.analyzeRx(rxFile, stripFile)
      setDraft(prepDraft({ ...res, rx_image_url: '' }))
    } catch (e) { setErr(e.message) } finally { setBusy(false) }
  }

  // live blister + voice preview after edits (debounced)
  const sig = useMemo(() => JSON.stringify((draft?.medicines || []).map((m) => [m.id, m.medicine_name, m.form, m.timing_slots, m.slot_counts, m.food_rule])), [draft?.medicines])
  const lastSig = useRef('')
  useEffect(() => {
    if (!draft || !draft.medicines.length) return
    if (lastSig.current === sig) return
    const t = setTimeout(async () => {
      try {
        const res = await api.preview(draft.medicines)
        lastSig.current = sig
        setDraft((d) => d && ({ ...d, medicines: d.medicines.map((m) => { const p = res.medicines.find((x) => x.id === m.id); return p ? { ...m, ...p } : m }) }))
      } catch { /* keep the current visuals */ }
    }, 450)
    return () => clearTimeout(t)
  }, [sig]) // eslint-disable-line react-hooks/exhaustive-deps

  const patch = (id, p) => { setJustPublished(false); setDraft((d) => ({ ...d, medicines: d.medicines.map((m) => (m.id === id ? { ...m, ...p } : m)) })) }
  const remove = (id) => setDraft((d) => ({ ...d, medicines: d.medicines.filter((m) => m.id !== id) }))
  const add = () => setDraft((d) => ({
    ...d, medicines: [...d.medicines, {
      id: 'm' + Date.now().toString(36), medicine_name: '', generic: '', form: 'tablet', strength: '', raw_shorthand: '', timing_slots: ['morning'], slot_counts: { morning: 1 },
      food_rule: 'any', duration: '', confidence: 1, unclear_fields: [], flags: [],
    }],
  }))

  const meds = draft?.medicines || []
  const open = meds.flatMap((m) => m.flags.filter((f) => f.level !== 'info' && !f.ack))
  const reds = meds.flatMap((m) => m.flags.filter((f) => f.level === 'red')).length
  const ambers = meds.flatMap((m) => m.flags.filter((f) => f.level === 'amber')).length
  const incomplete = meds.some((m) => !m.medicine_name.trim() || m.timing_slots.length === 0)
  const canPublish = meds.length > 0 && open.length === 0 && !incomplete && !publishing

  const doPublish = async () => {
    setPublishing(true)
    try {
      const pub = await api.publish({ language: draft.language, patient_name: draft.patient_name || '', medicines: meds })
      onPublished(pub); setJustPublished(true)
    } catch (e) { say('Publish failed: ' + e.message) } finally { setPublishing(false) }
  }

  return (
    <main className="page">
      <div className="page-head">
        <div><h1>Pharmacist Console</h1><p className="muted">Scan, review and approve. Nothing reaches the patient until you publish.</p></div>
        {published?.version ? <span className="chip green dotted">Live on patient screen · v{published.version}</span> : <span className="chip slate dotted">Nothing published yet</span>}
      </div>

      <div className="two-col">
        {/* ---------------- left: input ---------------- */}
        <section>
          <div className="card">
            <div className="card-head"><h3><span className="step">1</span>Prescription</h3></div>
            <div className="stack">
              <DropZone title="Upload prescription photo" hint="Drag & drop, or click to choose / capture" file={rxFile} onFile={setRxFile}
                preview={rxPrev || (draft?.rx_image && !rxFile ? draft.rx_image : '')} />
              <DropZone title="Optional: medicine strip photo" hint="Used as a reference for the strip check" file={stripFile} onFile={setStripFile} preview={stripPrev} />
              <div className="row">
                <button className="btn primary lg grow" disabled={!rxFile || busy} onClick={analyze}>{busy ? 'Analysing…' : 'Analyse prescription'}</button>
                <button className="btn lg" onClick={loadDemo}>Load Demo Sample</button>
              </div>
              {busy && (
                <div className="stack" style={{ gap: 10 }}>
                  <div className="progress"><i /></div>
                  <p className="muted" role="status">{STEPS[step]} <span style={{ opacity: .7 }}>(about 20–30 s for handwriting)</span></p>
                </div>
              )}
              {err && <div className="banner red" role="alert"><div><strong>Analysis failed.</strong> {err}</div></div>}
            </div>
          </div>

          {draft && (
            <div className="card">
              <div className="card-head"><h3><span className="step">2</span>Patient &amp; language</h3></div>
              <div className="stack">
                <label className="field">Patient name
                  <input type="text" value={draft.patient_name || ''} onChange={(e) => setDraft({ ...draft, patient_name: e.target.value })} /></label>
                <div className="field">Spoken language for the patient
                  <div className="slots" style={{ marginTop: 4 }}>
                    <button type="button" className="slot-btn" aria-pressed={draft.language === 'ta'} onClick={() => setDraft({ ...draft, language: 'ta' })}>தமிழ் Tamil</button>
                    <button type="button" className="slot-btn" aria-pressed={draft.language === 'hi'} onClick={() => setDraft({ ...draft, language: 'hi' })}>हिन्दी Hindi</button>
                  </div>
                </div>
                <div className="row">
                  <span className={'chip ' + (draft.sources?.extraction?.startsWith('gemini') ? 'teal' : 'amber')}>Extraction: {draft.sources?.extraction || '—'}</span>
                  <span className={'chip ' + (draft.sources?.adaption === 'ok' ? 'teal' : 'amber')}>Adaption: {draft.sources?.adaption || '—'}</span>
                </div>
                {draft.legibility_note && <p className="muted" style={{ fontSize: 14 }}>{draft.legibility_note}</p>}
              </div>
            </div>
          )}
        </section>

        {/* ---------------- right: review ---------------- */}
        <section>
          {!draft ? (
            <div className="card empty">
              <h3 style={{ color: 'var(--ink)' }}>No prescription loaded</h3>
              <p style={{ marginTop: 8 }}>Upload a prescription photo, or click <strong>Load Demo Sample</strong> for an instant end-to-end test.</p>
            </div>
          ) : (
            <>
              {draft.warnings?.map((w, i) => <div key={i} className="banner amber" style={{ marginBottom: 14 }} role="alert"><div><strong>Heads-up.</strong> {w}</div></div>)}
              <div className="card-head" style={{ marginBottom: 12 }}>
                <h3><span className="step">3</span>Review &amp; edit medicines</h3>
                <div className="row">
                  {reds > 0 && <span className="chip red dotted">{reds} alert{reds > 1 ? 's' : ''}</span>}
                  {ambers > 0 && <span className="chip amber dotted">{ambers} to review</span>}
                  {reds + ambers === 0 && <span className="chip teal dotted">No open flags</span>}
                </div>
              </div>
              {meds.map((m) => <MedCard key={m.id} m={m} onChange={(p) => patch(m.id, p)} onRemove={() => remove(m.id)} />)}
              <button className="btn" style={{ marginTop: 18 }} onClick={add}>+ Add a medicine</button>

              <div className="publish-bar">
                <div className="grow">
                  {justPublished ? (
                    <strong style={{ color: 'var(--teal-dark)' }}>Published. The patient screen is live.</strong>
                  ) : open.length > 0 ? (
                    <span><strong>{open.length}</strong> flag{open.length > 1 ? 's' : ''} still need your review — tick “Reviewed” on each.</span>
                  ) : incomplete ? (
                    <span>Every medicine needs a name and at least one dose time.</span>
                  ) : (
                    <span>All flags reviewed. Ready to approve.</span>
                  )}
                </div>
                {justPublished && (
                  <>
                    <button className="btn" onClick={() => go('patient')}>Open Patient Screen</button>
                    <button className="btn" onClick={() => go('caregiver')}>Open Caregiver</button>
                  </>
                )}
                <button className="btn teal lg" disabled={!canPublish} onClick={doPublish}>
                  {publishing ? 'Publishing…' : 'Approve & Publish to Patient'}
                </button>
              </div>
            </>
          )}
        </section>
      </div>
    </main>
  )
}

import React, { useEffect, useMemo, useState } from 'react'
import * as api from './api.js'

const SLOT_LABEL = { morning: 'Morning', afternoon: 'Afternoon', night: 'Night' }
const KIND = {
  taken: { label: 'Dose taken', chip: 'green', color: '#16A34A' },
  skipped: { label: 'Dose skipped', chip: 'amber', color: '#F59E0B' },
  mismatch: { label: 'Wrong strip alert', chip: 'red', color: '#DC2626' },
}
const FOOD_LABEL = { before_food: 'before food', after_food: 'after food', with_food: 'with food', any: 'any time' }
const fmtTime = (ts) => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const fmtDay = (ts) => new Date(ts).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })

export default function Caregiver({ published, setPublished, say }) {
  const [events, setEvents] = useState([])
  const [err, setErr] = useState(false)

  useEffect(() => {
    let alive = true
    const tick = () => Promise.all([api.getEvents(), api.getPublished()])
      .then(([e, p]) => { if (!alive) return; setEvents(e.events); setErr(false); if (p.version && p.version !== published?.version) setPublished(p) })
      .catch(() => alive && setErr(true))
    tick(); const t = setInterval(tick, 2500)
    return () => { alive = false; clearInterval(t) }
  }, [published?.version, setPublished])

  const counts = useMemo(() => {
    const c = { taken: 0, skipped: 0, mismatch: 0 }
    events.forEach((e) => { c[e.kind] = (c[e.kind] || 0) + 1 })
    const decided = c.taken + c.skipped
    return { ...c, adherence: decided ? Math.round((c.taken / decided) * 100) : null }
  }, [events])

  // latest status per (medicine, slot) for the schedule overview
  const status = useMemo(() => {
    const s = {}
    ;[...events].reverse().forEach((e) => { if (e.kind !== 'mismatch') s[e.medicine_id + ':' + e.slot] = e })
    return s
  }, [events])

  const lastAlert = events.find((e) => e.kind === 'mismatch')
  const meds = published?.medicines || []
  const medOf = (id) => meds.find((m) => m.id === id)

  const clear = async () => { await api.clearEvents(); setEvents([]); say('Demo events cleared') }

  return (
    <main className="page">
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 20 }}>
        <div>
          <h1>Caregiver Dashboard</h1>
          <p className="muted">{published?.patient_name ? `Following ${published.patient_name}. ` : ''}Updates every few seconds as the patient confirms, skips or scans.</p>
        </div>
        <div className="row">
          {err && <span className="chip red">Reconnecting…</span>}
          <button className="btn" onClick={clear} disabled={!events.length}>Clear demo events</button>
        </div>
      </div>

      <div className="stats">
        <div className="stat green"><div className="n">{counts.taken}</div><div className="l">Doses taken</div></div>
        <div className="stat amber"><div className="n">{counts.skipped}</div><div className="l">Doses skipped</div></div>
        <div className="stat red"><div className="n">{counts.mismatch}</div><div className="l">Wrong-strip alerts</div></div>
        <div className="stat teal"><div className="n">{counts.adherence === null ? '—' : counts.adherence + '%'}</div><div className="l">Adherence today</div></div>
      </div>

      {lastAlert && (
        <div className="alert-card" style={{ marginTop: 22 }} role="alert">
          <div className="row" style={{ gap: 18, alignItems: 'flex-start' }}>
            <div className="thumbs">
              <div><div className="eyebrow" style={{ marginBottom: 6 }}>Expected</div>
                <img className="thumb thumb-lg" src={api.asset(lastAlert.strip_url)} alt="" /></div>
              <div><div className="eyebrow" style={{ marginBottom: 6 }}>Shown by patient</div>
                <img className="thumb thumb-lg" src={lastAlert.thumb} alt="" style={{ borderColor: '#FCA5A5' }} /></div>
            </div>
            <div className="grow">
              <span className="chip red">Wrong strip detected</span>
              <h3 style={{ marginTop: 10 }}>{lastAlert.medicine_name || 'A medicine'} — {SLOT_LABEL[lastAlert.slot] || lastAlert.slot} dose</h3>
              <p style={{ marginTop: 6 }}>{lastAlert.detail || 'The strip shown did not match the approved medicine.'}</p>
              <p className="muted" style={{ marginTop: 6 }}>{fmtDay(lastAlert.epoch)} · {fmtTime(lastAlert.epoch)} — the patient was told in their own language to stop and ask for help.</p>
            </div>
          </div>
        </div>
      )}

      <div className="two-col" style={{ marginTop: 22, gridTemplateColumns: 'minmax(320px, 5fr) minmax(420px, 7fr)' }}>
        <section className="card">
          <div className="card-head"><h3>Today’s schedule</h3></div>
          {!meds.length ? (
            <div className="empty">Nothing published yet. Approve a prescription in the Pharmacist Console.</div>
          ) : (
            <div className="stack">
              {['morning', 'afternoon', 'night'].filter((s) => meds.some((m) => m.timing_slots.includes(s))).map((s) => (
                <div key={s}>
                  <div className="eyebrow" style={{ marginBottom: 8 }}>{SLOT_LABEL[s]}</div>
                  <div className="sched-grid">
                    {meds.filter((m) => m.timing_slots.includes(s)).map((m) => {
                      const st = status[m.id + ':' + s]
                      return (
                        <div className="sched" key={m.id}>
                          <img src={api.asset(m.strip_url)} alt="" />
                          <div className="row" style={{ justifyContent: 'space-between' }}>
                            <strong>{m.medicine_name}</strong>
                            {st ? <span className={'chip ' + KIND[st.kind].chip}>{st.kind === 'taken' ? 'Taken' : 'Skipped'} · {fmtTime(st.epoch)}</span> : <span className="chip slate">Pending</span>}
                          </div>
                          <span className="muted" style={{ fontSize: 14 }}>{m.strength || 'strength not written'} · {FOOD_LABEL[m.food_rule] || 'any time'}</span>
                        </div>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="card">
          <div className="card-head"><h3>Activity timeline</h3><span className="chip slate">{events.length} event{events.length === 1 ? '' : 's'}</span></div>
          {!events.length ? (
            <div className="empty">No activity yet. Events appear here the moment the patient taps ✓ or ✕, or shows a wrong strip.</div>
          ) : (
            <div className="timeline">
              {events.map((e) => {
                const k = KIND[e.kind]
                const m = medOf(e.medicine_id)
                return (
                  <div className="tl-item" key={e.id}>
                    <div className="tl-time">{fmtTime(e.epoch)}<small>{fmtDay(e.epoch)}</small></div>
                    <div className="tl-rail" style={{ color: k.color }}><b /></div>
                    <div className={'tl-card ' + e.kind}>
                      <div className="thumbs">
                        <img className="thumb" src={api.asset(e.strip_url || m?.strip_url)} alt="" />
                        {e.thumb && <img className="thumb" src={e.thumb} alt="" />}
                      </div>
                      <div className="grow">
                        <div className="row" style={{ gap: 8 }}>
                          <strong>{e.medicine_name || 'Medicine'}</strong>
                          <span className={'chip ' + k.chip}>{k.label}</span>
                        </div>
                        <p className="muted" style={{ fontSize: 14, marginTop: 3 }}>
                          {SLOT_LABEL[e.slot] || e.slot}
                          {e.verdict ? ` · strip check: ${e.verdict.toLowerCase()}` : e.kind === 'taken' ? ' · taken without a strip check' : ''}
                          {e.kind === 'mismatch' && e.detail ? ` · ${e.detail}` : ''}
                        </p>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </section>
      </div>
    </main>
  )
}

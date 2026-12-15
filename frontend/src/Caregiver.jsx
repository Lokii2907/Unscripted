import React, { useEffect, useMemo, useState } from 'react'
import * as api from './api.js'

const SLOTS = ['morning', 'afternoon', 'night']
const SLOT_LABEL = { morning: 'Morning', afternoon: 'Afternoon', night: 'Night' }
const FOOD_LABEL = { before_food: 'before food', after_food: 'after food', with_food: 'with food', any: 'any time' }
const KIND = {
  taken: { label: 'Dose taken', chip: 'green', color: '#16A34A' },
  skipped: { label: 'Dose skipped', chip: 'amber', color: '#F59E0B' },
  mismatch: { label: 'Wrong-strip alert', chip: 'red', color: '#DC2626' },
}
const fmtTime = (ts) => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const fmtDay = (ts) => new Date(ts).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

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

  const meds = published?.medicines || []
  const ver = published?.version || 0

  /* ------------------------------------------------------------------
     ONE source of truth. Everything is counted per *scheduled dose*
     (medicine x time of day) on the CURRENT published schedule:
        taken + skipped + waiting === total      (always)
     A dose's state is the patient's latest answer; wrong-strip alerts are
     separate scan events and are never mixed into the dose counts.
  ------------------------------------------------------------------ */
  const model = useMemo(() => {
    const doses = meds.flatMap((m) => m.timing_slots.filter((s) => SLOTS.includes(s)).map((s) => ({ m, s, key: m.id + ':' + s })))
    const live = events.filter((e) => e.version === ver)             // events are newest-first
    const latest = {}
    live.forEach((e) => { const k = e.medicine_id + ':' + e.slot; if (e.kind !== 'mismatch' && !(k in latest)) latest[k] = e })
    const state = (k) => latest[k]?.kind || 'waiting'
    const taken = doses.filter((d) => state(d.key) === 'taken').length
    const skipped = doses.filter((d) => state(d.key) === 'skipped').length
    const total = doses.length
    const waiting = total - taken - skipped
    const alerts = live.filter((e) => e.kind === 'mismatch')
    const alertDoses = new Set(alerts.map((e) => e.medicine_id + ':' + e.slot)).size
    const answered = taken + skipped
    return {
      doses, latest, state, taken, skipped, waiting, total, alerts, alertDoses, answered,
      pct: answered ? Math.round((taken / answered) * 100) : null,
      older: events.length - live.length,
    }
  }, [events, meds, ver])

  const { taken, skipped, waiting, total, alerts, alertDoses, answered, pct } = model
  const lastAlert = alerts[0]
  const medOf = (id) => meds.find((m) => m.id === id)
  const clear = async () => { await api.clearEvents(); setEvents([]); say('Demo events cleared') }
  const seg = (n) => (total ? (n / total) * 100 : 0) + '%'

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>Caregiver Dashboard</h1>
          <p className="muted">{published?.patient_name ? `Following ${published.patient_name}. ` : ''}Updates every few seconds as the patient confirms, skips or scans.</p>
        </div>
        <div className="row">
          {err && <span className="chip red dotted">Reconnecting…</span>}
          <button className="btn" onClick={clear} disabled={!events.length}>Clear demo events</button>
        </div>
      </div>

      <div className="stats">
        <div className="stat green"><div className="n">{taken}</div><div className="l">Doses taken</div><div className="s">of {plural(total, 'scheduled dose', 'scheduled doses')}</div></div>
        <div className="stat amber"><div className="n">{skipped}</div><div className="l">Doses skipped</div><div className="s">of {plural(total, 'scheduled dose', 'scheduled doses')}</div></div>
        <div className="stat slate"><div className="n">{waiting}</div><div className="l">Still waiting</div><div className="s">not answered yet</div></div>
        <div className="stat red"><div className="n">{alerts.length}</div><div className="l">Wrong-strip alerts</div>
          <div className="s">{alerts.length ? `across ${plural(alertDoses, 'dose', 'doses')}` : 'none so far'}</div></div>
      </div>

      <div className="card adherence">
        <div className="pct">{pct === null ? '—' : pct + '%'}<small>adherence</small></div>
        <div className="meter">
          <div className="bar" role="img" aria-label="Dose progress">
            <i style={{ width: seg(taken), background: 'var(--green)' }} />
            <i style={{ width: seg(skipped), background: 'var(--amber-bright)' }} />
            <i style={{ width: seg(waiting), background: '#CBD5E1' }} />
          </div>
          <div className="legend">
            <span><b style={{ background: 'var(--green)' }} />Taken {taken}</span>
            <span><b style={{ background: 'var(--amber-bright)' }} />Skipped {skipped}</span>
            <span><b style={{ background: '#CBD5E1' }} />Waiting {waiting}</span>
            <span className="muted">= {plural(total, 'dose', 'doses')} on today’s schedule</span>
          </div>
          <p className="muted" style={{ fontSize: 14, marginTop: 8 }}>
            {answered ? `Adherence = taken ÷ answered doses (${taken} of ${answered}). Doses still waiting are not counted against the patient.`
              : 'Adherence appears once the patient answers a dose.'}
          </p>
        </div>
      </div>

      {lastAlert && (
        <div className="alert-card" style={{ marginTop: 22 }} role="alert">
          <div className="row" style={{ gap: 20, alignItems: 'flex-start' }}>
            <div className="thumbs">
              <div><div className="eyebrow" style={{ marginBottom: 6 }}>Expected</div>
                <img className="thumb thumb-lg" src={api.asset(lastAlert.strip_url)} alt="" /></div>
              <div><div className="eyebrow" style={{ marginBottom: 6 }}>Shown by patient</div>
                <img className="thumb thumb-lg" src={lastAlert.thumb} alt="" style={{ borderColor: '#FCA5A5' }} /></div>
            </div>
            <div className="grow">
              <span className="chip red dotted">Wrong strip detected</span>
              <h3 style={{ marginTop: 10 }}>{lastAlert.medicine_name || 'A medicine'} — {SLOT_LABEL[lastAlert.slot] || lastAlert.slot} dose</h3>
              <p style={{ marginTop: 6 }}>{lastAlert.detail || 'The strip shown did not match the approved medicine.'}</p>
              <p className="muted" style={{ marginTop: 6 }}>
                {fmtDay(lastAlert.epoch)} · {fmtTime(lastAlert.epoch)} · the patient was told in their own language to stop and ask for help.
                {alerts.length > 1 ? ` (${alerts.length - 1} earlier ${alerts.length - 1 === 1 ? 'alert' : 'alerts'} on this schedule.)` : ''}
              </p>
            </div>
          </div>
        </div>
      )}

      <div className="two-col" style={{ marginTop: 22, gridTemplateColumns: 'minmax(320px, 5fr) minmax(420px, 7fr)' }}>
        <section className="card">
          <div className="card-head"><h3>Today’s schedule</h3><span className="chip slate">{plural(total, 'dose', 'doses')}</span></div>
          {!meds.length ? (
            <div className="empty">Nothing published yet. Approve a prescription in the Pharmacist Console.</div>
          ) : (
            <div className="stack">
              {SLOTS.filter((s) => meds.some((m) => m.timing_slots.includes(s))).map((s) => (
                <div key={s}>
                  <div className="eyebrow" style={{ marginBottom: 8 }}>{SLOT_LABEL[s]}</div>
                  <div className="sched-grid">
                    {meds.filter((m) => m.timing_slots.includes(s)).map((m) => {
                      const st = model.latest[m.id + ':' + s]
                      return (
                        <div className="sched" key={m.id} data-st={st?.kind || 'waiting'}>
                          <img src={api.asset(m.strip_url)} alt="" />
                          <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
                            <strong>{m.medicine_name}</strong>
                            {st ? <span className={'chip dotted ' + KIND[st.kind].chip}>{st.kind === 'taken' ? 'Taken' : 'Skipped'} · {fmtTime(st.epoch)}</span>
                              : <span className="chip slate dotted">Waiting</span>}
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
          <div className="card-head">
            <h3>Activity timeline</h3>
            <span className="chip slate">{plural(events.length, 'event', 'events')}{model.older ? ` · ${model.older} from earlier schedules` : ''}</span>
          </div>
          {!events.length ? (
            <div className="empty">No activity yet. Events appear here the moment the patient taps ✓ or ✕, or shows a wrong strip.</div>
          ) : (
            <div className="timeline">
              {events.map((e) => {
                const k = KIND[e.kind]
                const m = medOf(e.medicine_id)
                const old = e.version !== ver
                return (
                  <div className="tl-item" key={e.id}>
                    <div className="tl-time">{fmtTime(e.epoch)}<small>{fmtDay(e.epoch)}</small></div>
                    <div className="tl-rail" style={{ color: k.color }}><b /></div>
                    <div className={'tl-card ' + e.kind + (old ? ' old' : '')}>
                      <div className="thumbs">
                        <img className="thumb" src={api.asset(e.strip_url || m?.strip_url)} alt="" />
                        {e.thumb && <img className="thumb" src={e.thumb} alt="" />}
                      </div>
                      <div className="grow">
                        <div className="row" style={{ gap: 8 }}>
                          <strong>{e.medicine_name || 'Medicine'}</strong>
                          <span className={'chip dotted ' + k.chip}>{k.label}</span>
                          {old && <span className="chip slate">Earlier schedule</span>}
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

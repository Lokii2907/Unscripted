import React, { useCallback, useEffect, useState } from 'react'
import * as api from './api.js'
import Pharmacist from './Pharmacist.jsx'
import Patient from './Patient.jsx'
import Caregiver from './Caregiver.jsx'
import { prepDraft } from './draft.js'
import { Bolt, Logo, RoleCaregiver, RolePatient, RolePharmacist } from './icons.jsx'

const ROLES = [
  { id: 'pharmacist', label: 'Pharmacist Console', Icon: RolePharmacist },
  { id: 'patient', label: 'Patient Screen', Icon: RolePatient },
  { id: 'caregiver', label: 'Caregiver Dashboard', Icon: RoleCaregiver },
]

const fromHash = () => {
  const h = (location.hash || '').replace('#', '')
  return ROLES.some((r) => r.id === h) ? h : 'pharmacist'
}

export default function App() {
  const [role, setRole] = useState(fromHash)
  const [draft, setDraft] = useState(null)
  const [published, setPublished] = useState(null)
  const [toast, setToast] = useState('')
  const [online, setOnline] = useState(null)
  const [demoBusy, setDemoBusy] = useState(false)

  const go = useCallback((r) => { setRole(r); history.replaceState(null, '', '#' + r) }, [])
  useEffect(() => {
    const on = () => setRole(fromHash())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])

  const say = useCallback((msg) => { setToast(msg); setTimeout(() => setToast(''), 3200) }, [])

  useEffect(() => {
    // The hosted backend sleeps when idle (free tier). Keep knocking until it answers, and say so honestly meanwhile.
    let alive = true; const t0 = Date.now(); let first = true
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    ;(async () => {
      while (alive) {
        try {
          await api.health()
          if (!alive) return
          setOnline(true)
          if (first) { first = false; api.getPublished().then((p) => p.version && setPublished(p)).catch(() => {}) }
          await sleep(8000)
        } catch {
          if (!alive) return
          setOnline(Date.now() - t0 < 150000 ? 'waking' : false)   // first 2.5 min: assume it is still starting up
          await sleep(3000)
        }
      }
    })()
    return () => { alive = false }
  }, [])

  const loadDemo = async () => {
    setDemoBusy(true)
    try {
      const res = await api.demoSample()
      setDraft(prepDraft(res))
      go('pharmacist')
      say('Demo sample loaded — review the flags, then approve & publish')
    } catch (e) {
      say('Could not load the demo sample: ' + e.message)
    } finally { setDemoBusy(false) }
  }

  const patientMode = role === 'patient'   // zero-text rules apply: nav collapses to icons only

  return (
    <>
      <header className="nav">
        <div className="brand">
          <Logo />
          {!patientMode && <div>MarundhuMitra<small>See. Hear. Take safely.</small></div>}
        </div>

        <nav className={'seg' + (patientMode ? ' icons' : '')} role="tablist">
          {ROLES.map(({ id, label, Icon }) => (
            <button key={id} aria-pressed={role === id} onClick={() => go(id)}>
              <Icon />{!patientMode && label}
            </button>
          ))}
        </nav>

        <div className="nav-right">
          {!patientMode && (
            <span className="pill-status">
              <i className={'dot ' + (online === true ? 'ok' : online === false ? 'bad' : '')} />
              {online === true ? 'API online' : online === false ? 'API offline — retrying' : online === 'waking' ? 'Waking up the server… (up to 1 min)' : 'Connecting…'}
            </span>
          )}
          <button className="btn teal" onClick={loadDemo} disabled={demoBusy}>
            <Bolt />{!patientMode && (demoBusy ? 'Loading…' : 'Load Demo Sample')}
          </button>
        </div>
      </header>

      {role === 'pharmacist' && (
        <Pharmacist draft={draft} setDraft={setDraft} onPublished={(p) => { setPublished(p); say('Published to the patient screen') }}
          published={published} go={go} say={say} loadDemo={loadDemo} />
      )}
      {role === 'patient' && <Patient published={published} setPublished={setPublished} />}
      {role === 'caregiver' && <Caregiver published={published} setPublished={setPublished} say={say} />}

      {/* toasts are text: never render them inside the zero-text patient view */}
      {toast && !patientMode && <div className="toast" role="status">{toast}</div>}
    </>
  )
}

// Pure-SVG icon set. NOTHING here renders a text glyph (no <text>, no letters, no digits),
// so every icon is safe inside the zero-text patient view.
import React from 'react'

const S = ({ size = 48, children, style, className, viewBox = '0 0 64 64' }) => (
  <svg width={size} height={size} viewBox={viewBox} style={style} className={className} aria-hidden="true" focusable="false">
    {children}
  </svg>
)

// ---- time of day --------------------------------------------------------
export const Morning = (p) => (
  <S {...p}>
    <rect x="0" y="40" width="64" height="24" fill="#FDBA74" opacity=".35" />
    <path d="M14 42a18 18 0 0 1 36 0z" fill="#F59E0B" />
    <path d="M14 42a18 18 0 0 1 36 0z" fill="url(#mg)" opacity=".0" />
    {[[32, 10, 32, 17], [12, 18, 17, 23], [52, 18, 47, 23], [4, 34, 11, 34], [60, 34, 53, 34]].map((l, i) => (
      <line key={i} x1={l[0]} y1={l[1]} x2={l[2]} y2={l[3]} stroke="#F59E0B" strokeWidth="4" strokeLinecap="round" />
    ))}
    <line x1="6" y1="44" x2="58" y2="44" stroke="#B45309" strokeWidth="3.5" strokeLinecap="round" />
    <path d="M32 58V50m0 0l-4 4m4-4l4 4" stroke="#B45309" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
  </S>
)

export const Afternoon = (p) => (
  <S {...p}>
    <circle cx="32" cy="32" r="13" fill="#FACC15" stroke="#CA8A04" strokeWidth="2.5" />
    {Array.from({ length: 8 }).map((_, i) => {
      const a = (i * Math.PI) / 4
      return <line key={i} x1={32 + Math.cos(a) * 19} y1={32 + Math.sin(a) * 19} x2={32 + Math.cos(a) * 28} y2={32 + Math.sin(a) * 28}
        stroke="#EAB308" strokeWidth="4.5" strokeLinecap="round" />
    })}
  </S>
)

export const Night = (p) => (
  <S {...p}>
    <path d="M42 10a22 22 0 1 0 12 38A24 24 0 0 1 42 10z" fill="#E0E7FF" stroke="#A5B4FC" strokeWidth="2" strokeLinejoin="round" />
    <path d="M52 12l1.8 4.2L58 18l-4.2 1.8L52 24l-1.8-4.2L46 18l4.2-1.8z" fill="#FDE68A" />
    <path d="M44 34l1.2 2.8 2.8 1.2-2.8 1.2L44 42l-1.2-2.8L40 38l2.8-1.2z" fill="#FDE68A" />
  </S>
)

// ---- food ---------------------------------------------------------------
const Plate = () => (
  <>
    <circle cx="32" cy="32" r="25" fill="#fff" stroke="#94A3B8" strokeWidth="3" />
    <circle cx="32" cy="32" r="17" fill="#F1F5F9" stroke="#CBD5E1" strokeWidth="2" />
  </>
)

// after food: a full plate
export const PlateFull = (p) => (
  <S {...p}>
    <Plate />
    <path d="M18 36c2-9 9-13 14-13s12 4 14 13z" fill="#FBBF24" />
    <circle cx="25" cy="32" r="4.5" fill="#EF4444" />
    <circle cx="36" cy="29" r="4" fill="#22C55E" />
    <circle cx="40" cy="35" r="3.5" fill="#16A34A" />
    <circle cx="30" cy="38" r="3" fill="#F97316" />
  </S>
)

// before food: empty plate, crossed out
export const PlateEmptyCross = (p) => (
  <S {...p}>
    <Plate />
    <line x1="14" y1="14" x2="50" y2="50" stroke="#DC2626" strokeWidth="6" strokeLinecap="round" />
    <line x1="50" y1="14" x2="14" y2="50" stroke="#DC2626" strokeWidth="6" strokeLinecap="round" />
  </S>
)

// ---- pills --------------------------------------------------------------
export const PillRound = ({ size = 34, color = '#fff' }) => (
  <S size={size}>
    <circle cx="32" cy="32" r="24" fill={color} stroke="#475569" strokeWidth="3.5" />
    <line x1="16" y1="32" x2="48" y2="32" stroke="#475569" strokeWidth="3" strokeLinecap="round" />
    <path d="M18 22a16 16 0 0 1 10-7" stroke="#fff" strokeOpacity=".9" strokeWidth="4" strokeLinecap="round" fill="none" />
  </S>
)

export const PillCapsule = ({ size = 34, a = '#3B82F6', b = '#fff' }) => (
  <S size={size}>
    <g transform="rotate(-40 32 32)">
      <path d="M32 18H20a14 14 0 0 0 0 28h12z" fill={a} />
      <path d="M32 18h12a14 14 0 0 1 0 28H32z" fill={b} />
      <rect x="6" y="18" width="52" height="28" rx="14" fill="none" stroke="#475569" strokeWidth="3.5" />
      <line x1="32" y1="18" x2="32" y2="46" stroke="#475569" strokeWidth="3" />
    </g>
  </S>
)

// ---- controls -----------------------------------------------------------
export const Speaker = ({ size = 64, playing, color = '#fff' }) => (
  <S size={size}>
    <path d="M10 26h10l14-12v36L20 38H10z" fill={color} />
    <path d="M42 22a14 14 0 0 1 0 20" stroke={color} strokeWidth="4.5" strokeLinecap="round" fill="none" className={playing ? 'wave w1' : ''} />
    <path d="M48 14a24 24 0 0 1 0 36" stroke={color} strokeWidth="4.5" strokeLinecap="round" fill="none" className={playing ? 'wave w2' : ''} />
  </S>
)

export const Camera = ({ size = 64, color = '#fff' }) => (
  <S size={size}>
    <path d="M8 22a4 4 0 0 1 4-4h8l4-6h16l4 6h8a4 4 0 0 1 4 4v28a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4z" fill={color} />
    <circle cx="32" cy="36" r="12" fill="#0F172A" />
    <circle cx="32" cy="36" r="7" fill="#38BDF8" />
    <circle cx="29" cy="33" r="2.4" fill="#fff" opacity=".9" />
  </S>
)

export const Check = ({ size = 64, color = '#fff', stroke = 9 }) => (
  <S size={size}>
    <path d="M12 34l14 14L53 18" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" fill="none" />
  </S>
)

export const Cross = ({ size = 64, color = '#fff', stroke = 9 }) => (
  <S size={size}>
    <path d="M16 16l32 32M48 16L16 48" stroke={color} strokeWidth={stroke} strokeLinecap="round" fill="none" />
  </S>
)

export const ImageIcon = ({ size = 40, color = '#fff' }) => (
  <S size={size}>
    <rect x="8" y="12" width="48" height="40" rx="7" fill="none" stroke={color} strokeWidth="4.5" />
    <circle cx="23" cy="26" r="5" fill={color} />
    <path d="M10 46l14-13 10 9 8-7 12 11" stroke={color} strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
  </S>
)

export const Shutter = ({ size = 84 }) => (
  <S size={size}>
    <circle cx="32" cy="32" r="28" fill="#fff" opacity=".25" />
    <circle cx="32" cy="32" r="22" fill="#fff" />
    <circle cx="32" cy="32" r="16" fill="#fff" stroke="#0F172A" strokeWidth="3" />
  </S>
)

export const Spinner = ({ size = 56, color = '#fff' }) => (
  <S size={size} className="spin">
    <circle cx="32" cy="32" r="22" stroke={color} strokeOpacity=".3" strokeWidth="7" fill="none" />
    <path d="M32 10a22 22 0 0 1 22 22" stroke={color} strokeWidth="7" strokeLinecap="round" fill="none" />
  </S>
)

// state badges (zero-text)
export const OkBadge = ({ size = 72 }) => (
  <S size={size}>
    <circle cx="32" cy="32" r="30" fill="#16A34A" stroke="#fff" strokeWidth="4" />
    <path d="M17 33l10 10 20-22" stroke="#fff" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" fill="none" />
  </S>
)
export const WarnBadge = ({ size = 72 }) => (
  <S size={size}>
    <circle cx="32" cy="32" r="30" fill="#F59E0B" stroke="#fff" strokeWidth="4" />
    <ellipse cx="32" cy="32" rx="17" ry="10" fill="#fff" />
    <circle cx="32" cy="32" r="6.5" fill="#92400E" />
    <line x1="14" y1="50" x2="50" y2="14" stroke="#92400E" strokeWidth="5" strokeLinecap="round" />
  </S>
)
export const StopBadge = ({ size = 72 }) => (
  <S size={size}>
    <circle cx="32" cy="32" r="30" fill="#DC2626" stroke="#fff" strokeWidth="4" />
    <path d="M19 19l26 26M45 19L19 45" stroke="#fff" strokeWidth="7.5" strokeLinecap="round" fill="none" />
  </S>
)

export const Clipboard = ({ size = 120, color = '#94A3B8' }) => (
  <S size={size}>
    <rect x="12" y="10" width="40" height="48" rx="8" fill="#fff" stroke={color} strokeWidth="4" />
    <rect x="22" y="5" width="20" height="10" rx="4" fill={color} />
    <path d="M32 26v18M23 35h18" stroke="#16A34A" strokeWidth="6" strokeLinecap="round" />
  </S>
)

// ---- role icons (nav) ---------------------------------------------------
export const RolePharmacist = ({ size = 22, color = 'currentColor' }) => (
  <S size={size}>
    <rect x="6" y="6" width="52" height="52" rx="14" fill="none" stroke={color} strokeWidth="5" />
    <path d="M32 18v28M18 32h28" stroke={color} strokeWidth="7" strokeLinecap="round" />
  </S>
)
export const RolePatient = ({ size = 22, color = 'currentColor' }) => (
  <S size={size}>
    <circle cx="32" cy="20" r="11" fill="none" stroke={color} strokeWidth="5" />
    <path d="M10 56c2-14 12-20 22-20s20 6 22 20" fill="none" stroke={color} strokeWidth="5" strokeLinecap="round" />
  </S>
)
export const RoleCaregiver = ({ size = 22, color = 'currentColor' }) => (
  <S size={size}>
    <path d="M32 56S8 41 8 24a13 13 0 0 1 24-6 13 13 0 0 1 24 6c0 17-24 32-24 32z" fill="none" stroke={color} strokeWidth="5" strokeLinejoin="round" />
  </S>
)
export const Bolt = ({ size = 22, color = 'currentColor' }) => (
  <S size={size}>
    <path d="M36 4L12 36h16l-4 24 28-34H36z" fill={color} />
  </S>
)
export const Logo = ({ size = 34 }) => (
  <S size={size}>
    <rect width="64" height="64" rx="16" fill="#0F766E" />
    <g transform="rotate(-40 32 32)">
      <path d="M32 18H22a14 14 0 0 0 0 28h10z" fill="#5EEAD4" />
      <path d="M32 18h10a14 14 0 0 1 0 28H32z" fill="#fff" />
    </g>
  </S>
)

export const Sun = Afternoon
export const SLOT_ICON = { morning: Morning, afternoon: Afternoon, night: Night }
export const FOOD_ICON = { after_food: PlateFull, before_food: PlateEmptyCross, with_food: PlateFull, any: null }

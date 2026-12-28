// Module icons: plain light rounded squares with a simple dark line symbol.
// `from` / `to` are accepted but unused (every module looks the same; the
// name under the icon tells them apart).

function Tile({ id, label, children }) {
  return (
    <svg viewBox="0 0 64 64" role="img" aria-label={label} className="h-full w-full drop-shadow-[0_3px_5px_rgba(15,23,42,0.16)]">
      <defs>
        <linearGradient id={`${id}-body`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#e6eaf0" />
        </linearGradient>
      </defs>
      {/* the darker lower edge makes the tile stand up like a key */}
      <rect x="2" y="4.5" width="60" height="58.5" rx="11" fill="#c3cad5" />
      <rect x="2" y="2" width="60" height="58.5" rx="11" fill={`url(#${id}-body)`} stroke="#cbd5e1" strokeWidth="1" />
      <path d="M13 3.2h38" stroke="#ffffff" strokeWidth="1.2" strokeLinecap="round" />
      {/* the symbol, drawn on a 64 grid and shown smaller (thicker stroke keeps the lines the same weight) */}
      <g transform="translate(32 32) scale(0.56) translate(-32 -32)" fill="none" stroke="#334155" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
        {children}
      </g>
    </svg>
  )
}

// Machinery Manage: excavator arm + bucket over tracks.
export function MachineryIcon({ className }) {
  return (
    <span className={className}>
      <Tile id="ic-mach" from="#f59e0b" to="#d97706" label="Machinery Manage">
        <rect x="14" y="40" width="26" height="9" rx="4.5" />
        <path d="M18 40v-8h9v-6h6l3 6h3v8" />
        <path d="M36 26l8-11 7 9" />
        <path d="M51 24v6h-5" />
      </Tile>
    </span>
  )
}

// Diesel Manage: fuel pump with nozzle.
export function DieselIcon({ className }) {
  return (
    <span className={className}>
      <Tile id="ic-dsl" from="#10b981" to="#047857" label="Fuel Manage">
        <path d="M17 50V18a3 3 0 0 1 3-3h14a3 3 0 0 1 3 3v32" />
        <path d="M14 50h26" />
        <rect x="22" y="21" width="10" height="9" rx="1.5" />
        <path d="M37 27h4a3 3 0 0 1 3 3v12a3 3 0 0 0 6 0V25l-4-4" />
      </Tile>
    </span>
  )
}

// Settings: cog.
export function SettingsIcon({ className }) {
  return (
    <span className={className}>
      <Tile id="ic-set" from="#64748b" to="#334155" label="Settings">
        <circle cx="32" cy="32" r="6" />
        <path d="M32 14v5M32 45v5M14 32h5M45 32h5M19.3 19.3l3.5 3.5M41.2 41.2l3.5 3.5M19.3 44.7l3.5-3.5M41.2 22.8l3.5-3.5" />
        <circle cx="32" cy="32" r="13" strokeDasharray="4.5 3.6" />
      </Tile>
    </span>
  )
}

// Company Setting: an office building.
export function CompanyIcon({ className }) {
  return (
    <span className={className}>
      <Tile id="ic-co" from="#0369a1" to="#075985" label="Company Setting">
        <path d="M16 50V18a2 2 0 0 1 2-2h18a2 2 0 0 1 2 2v32" />
        <path d="M38 28h8a2 2 0 0 1 2 2v20M12 50h40" />
        <path d="M23 24h8M23 31h8M23 38h8M27 50v-6" />
      </Tile>
    </span>
  )
}

// ---- Diesel Manage sub-module icons ---------------------------------------

export function DieselClaimsIcon({ className }) {
  return (
    <span className={className}>
      <Tile id="ic-dcl" from="#f59e0b" to="#d97706" label="Fuel Claims">
        <path d="M20 12h24v40l-4-3-4 3-4-3-4 3-4-3-4 3z" />
        <path d="M26 22h12M26 29h12M26 36h7" />
      </Tile>
    </span>
  )
}

export function DieselUsageIcon({ className }) {
  return (
    <span className={className}>
      <Tile id="ic-dus" from="#0ea5e9" to="#0369a1" label="Reports">
        <path d="M32 13c-8 10-13 16-13 23a13 13 0 0 0 26 0c0-7-5-13-13-23z" />
        <path d="M25 38a7 7 0 0 0 7 7" />
      </Tile>
    </span>
  )
}

// Estate Fuel Record: a fuel pump (fuel issued to machines).
export function FuelRecordIcon({ className }) {
  return (
    <span className={className}>
      <Tile id="ic-frc" label="Estate Fuel Record">
        <rect x="14" y="12" width="22" height="40" rx="3" />
        <path d="M19 19h12v9H19zM10 52h30" />
        <path d="M36 30h5a4 4 0 0 1 4 4v9a3.5 3.5 0 0 0 7 0V24l-6-6" />
      </Tile>
    </span>
  )
}

export function FleetCardIcon({ className }) {
  return (
    <span className={className}>
      <Tile id="ic-fcd" from="#10b981" to="#047857" label="Fleet Card Manage">
        <rect x="12" y="18" width="40" height="28" rx="4" />
        <path d="M12 27h40M19 38h9" />
      </Tile>
    </span>
  )
}

export function ReportIcon({ className }) {
  return (
    <span className={className}>
      <Tile id="ic-rpt" from="#8b5cf6" to="#5b21b6" label="Report">
        <path d="M14 50h36" />
        <path d="M20 44V32M30 44V22M40 44V28M50 44V16" />
      </Tile>
    </span>
  )
}

// ---- Machinery Manage modules ------------------------------------------------

// Maintenance Work Manage: clipboard with a wrench.
export function WorkManageIcon({ className }) {
  return (
    <span className={className}>
      <Tile id="ic-work" from="#2563eb" to="#1d4ed8" label="Maintenance Work Manage">
        <rect x="17" y="14" width="30" height="38" rx="4" />
        <path d="M25 14v-3h14v3" />
        <path d="M24 26h16M24 33h10" />
        <path d="M31 46l9-9a4 4 0 1 1 3 3l-9 9z" />
      </Tile>
    </span>
  )
}

// Machinery Profile: excavator with an ID card corner.
export function MachineProfileIcon({ className }) {
  return (
    <span className={className}>
      <Tile id="ic-prof" from="#f59e0b" to="#d97706" label="Machinery Profile">
        <rect x="12" y="40" width="26" height="9" rx="4.5" />
        <path d="M16 40v-8h9v-6h6l3 6h3v8" />
        <path d="M34 26l8-11 7 9" />
        <path d="M49 24v6h-5" />
        <path d="M14 16h14M14 22h8" />
      </Tile>
    </span>
  )
}

// Supplier / Workshop Profile List: workshop roof over a wrench.
export function SupplierIcon({ className }) {
  return (
    <span className={className}>
      <Tile id="ic-supp" from="#0f766e" to="#115e59" label="Supplier / Workshop Profile List">
        <path d="M12 28l20-14 20 14" />
        <path d="M17 26v24h30V26" />
        <path d="M27 50V38h10v12" />
      </Tile>
    </span>
  )
}

// Machinery Record: a gauge (meter reading) over record lines.
export function MachineRecordIcon({ className }) {
  return (
    <span className={className}>
      <Tile id="ic-mrec" from="#0284c7" to="#0369a1" label="Machinery Record">
        <path d="M14 38a18 18 0 0 1 36 0" />
        <path d="M32 38l9-10" />
        <circle cx="32" cy="38" r="2.5" />
        <path d="M16 46h32M22 52h20" />
      </Tile>
    </span>
  )
}

// MachTrek: route pin and track.
export function MachTrekIcon({ className }) {
  return (
    <span className={className}>
      <Tile id="ic-trek" from="#7c3aed" to="#6d28d9" label="MachTrek">
        <path d="M32 50s-12-11-12-21a12 12 0 0 1 24 0c0 10-12 21-12 21z" />
        <circle cx="32" cy="29" r="4" />
        <path d="M18 52h28" />
      </Tile>
    </span>
  )
}

// Piece Rate: a price tag.
export function PieceRateIcon({ className }) {
  return (
    <span className={className}>
      <Tile id="ic-rate" from="#0d9488" to="#0f766e" label="Piece Rate">
        <path d="M14 14h18l18 18-18 18-18-18z" />
        <circle cx="24" cy="24" r="3" />
        <path d="M30 36l8-8" />
      </Tile>
    </span>
  )
}

// Fuel Manage → User access: two people.
export function FuelUsersIcon({ className }) {
  return (
    <span className={className}>
      <Tile id="ic-fuser" from="#64748b" to="#334155" label="User access">
        <circle cx="26" cy="24" r="7" />
        <path d="M12 48c0-8 6-13 14-13s14 5 14 13" />
        <circle cx="43" cy="26" r="5.5" />
        <path d="M40 35c7 0 12 4 12 11" />
      </Tile>
    </span>
  )
}

// Fuel Manage → System master setting: a diesel tank (a drum lying on its stand).
export function FuelSettingsIcon({ className }) {
  return (
    <span className={className}>
      <Tile id="ic-fset" label="System master setting">
        <rect x="10" y="18" width="44" height="24" rx="12" />
        <path d="M24 18v24M40 18v24" />
        <path d="M18 42v8M46 42v8M14 50h36" />
      </Tile>
    </span>
  )
}

// Machinery Renewal: calendar with a refresh arrow.
export function RenewalIcon({ className }) {
  return (
    <span className={className}>
      <Tile id="ic-renew" from="#0ea5e9" to="#0369a1" label="Machinery Renewal">
        <rect x="12" y="16" width="40" height="34" rx="4" />
        <path d="M12 26h40M22 11v9M42 11v9" />
        <path d="M38 38a6 6 0 1 1-2-4.5" />
        <path d="M38 30v4h-4" />
      </Tile>
    </span>
  )
}

// User Access: a person with a key.
// Worker CMMS: a phone with a tick (what site workers use to record).
export function WorkerIcon({ className }) {
  return (
    <span className={className}>
      <Tile id="ic-wkr" label="Worker CMMS">
        <rect x="19" y="9" width="26" height="46" rx="5" />
        <path d="M28 15h8M26 34l4.5 4.5L38.5 30" />
      </Tile>
    </span>
  )
}

export function UserAccessIcon({ className }) {
  return (
    <span className={className}>
      <Tile id="ic-uacc" from="#dc2626" to="#991b1b" label="User Access">
        <circle cx="26" cy="23" r="7" />
        <path d="M12 48c0-8 6-13 14-13 3 0 6 .7 8 2" />
        <circle cx="44" cy="36" r="5" />
        <path d="M44 41v10M44 47h4" />
      </Tile>
    </span>
  )
}

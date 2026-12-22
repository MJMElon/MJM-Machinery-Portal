import { useNavigate } from 'react-router-dom'
import { IconBack } from './icons.jsx'

// Titles only: no subtitle line anywhere in MachTrek (a `subtitle` passed in is not shown).
export default function PageHeader({ title, onBack, right, language = 'en' }) {
  const navigate = useNavigate()
  return (
    <div className="mb-3 flex items-center gap-2">
      <button
        onClick={() => (onBack ? onBack() : navigate(-1))}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-600 active:bg-slate-100"
        aria-label={language === 'ms' ? 'Kembali' : 'Back'}
      >
        <IconBack width={22} height={22} />
      </button>
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-lg font-bold text-slate-800">{title}</h1>
      </div>
      {right}
    </div>
  )
}

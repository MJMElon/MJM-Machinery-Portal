import { useState } from 'react'
import { Button, Modal } from '../ui.jsx'
import { inputCls } from './shared.jsx'

/**
 * A small window that asks for a reason before something is done: reject a claim, send a
 * top-up back, cancel a claim. The reason is required.
 */
export function RejectModal({ onClose, onReject, title = 'Reject claim', action = 'Reject', hint = 'Reason (the claimant will see this)', closeLabel = 'Cancel' }) {
  const [note, setNote] = useState('')
  return (
    <Modal open onClose={onClose} title={title}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (note.trim()) onReject(note.trim())
        }}
        className="space-y-3"
      >
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">{hint}</span>
          <input autoFocus required maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} />
        </label>
        <div className="flex justify-end gap-2">
          <Button type="button" size="sm" variant="secondary" onClick={onClose}>
            {closeLabel}
          </Button>
          <Button type="submit" size="sm" variant="danger" disabled={!note.trim()}>
            {action}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

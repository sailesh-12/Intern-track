import { useEffect } from 'react';
import { Loader2, Trash2, X } from 'lucide-react';

export default function ConfirmDialog({ open, title, message, confirmLabel = 'Delete', busy = false, onCancel, onConfirm }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title">
      <div
        className="animate-fade absolute inset-0 bg-ink/60"
        onClick={() => {
          if (!busy) onCancel();
        }}
        aria-hidden="true"
      />
      <div className="animate-pop relative w-full max-w-md border-2 border-ink bg-white p-6 shadow-hard-lg">
        <div className="flex items-start justify-between gap-3">
          <span className="grid h-12 w-12 shrink-0 place-items-center border-2 border-ink bg-brick text-white shadow-hard-2">
            <Trash2 size={22} aria-hidden="true" />
          </span>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="icon-btn h-8 w-8"
            aria-label="Close dialog"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <h2 id="confirm-title" className="mt-4 font-display text-2xl font-semibold tracking-tight">
          {title}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-mute">{message}</p>

        <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button type="button" onClick={onCancel} disabled={busy} className="btn btn-light btn-press px-5 py-3">
            Keep it
          </button>
          <button type="button" onClick={onConfirm} disabled={busy} className="btn btn-red btn-press px-5 py-3">
            {busy ? (
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
            ) : (
              <Trash2 size={16} aria-hidden="true" />
            )}
            {busy ? 'Deleting…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

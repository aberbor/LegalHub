import { createPortal } from 'react-dom';
import { ArrowUpRight, X } from 'lucide-react';
import type { ToastMessage } from '../types';

interface ToastContainerProps {
  toasts: ToastMessage[];
  onDismiss: (id: number) => void;
}

export function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
  if (toasts.length === 0) return null;

  return createPortal(
    <div
      className="fixed bottom-5 right-5 z-[60] flex flex-col gap-2.5 max-w-sm w-[calc(100vw-2.5rem)] no-print"
      aria-live="polite"
    >
      {toasts.map((t) => {
        const label =
          t.tone === 'ok'
            ? 'Hecho'
            : t.tone === 'warn'
              ? 'Atención'
              : t.tone === 'danger'
                ? 'Error'
                : 'Aviso';
        const toneColor =
          t.tone === 'ok'
            ? 'text-status-ok'
            : t.tone === 'warn'
              ? 'text-status-warn'
              : t.tone === 'danger'
                ? 'text-status-danger'
                : 'text-accent';

        const handleAction = () => {
          if (!t.action) return;
          onDismiss(t.id);
          t.action.onClick();
        };

        const isInteractive = Boolean(t.action);

        return (
          <div
            key={t.id}
            role={isInteractive ? 'button' : undefined}
            tabIndex={isInteractive ? 0 : undefined}
            onClick={isInteractive ? handleAction : undefined}
            onKeyDown={
              isInteractive
                ? (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleAction();
                    }
                  }
                : undefined
            }
            className={`animate-toast-in bg-surface border border-line-strong rounded-lg px-4 py-3 flex items-start justify-between gap-3 shadow-lg shadow-black/20 ${
              isInteractive
                ? 'cursor-pointer hover:border-accent/70 hover:bg-surface-elevated transition-colors'
                : ''
            }`}
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-xs font-medium">
                <span className={toneColor}>{label}</span>
                <span aria-hidden="true" className="text-ink-muted">·</span>
                <span className="text-ink truncate">{t.title}</span>
              </div>
              {t.detail && (
                <p className="text-xs text-ink-muted mt-1 leading-relaxed">
                  {t.detail}
                </p>
              )}
              {t.action && (
                <p className="inline-flex items-center gap-1 text-[11px] font-medium text-accent mt-1.5">
                  <span>{t.action.label}</span>
                  <ArrowUpRight className="w-3 h-3" />
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDismiss(t.id);
              }}
              className="text-ink-muted hover:text-ink transition-colors p-0.5 shrink-0"
              aria-label="Cerrar notificación"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>,
    document.body,
  );
}

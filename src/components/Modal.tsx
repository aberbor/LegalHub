import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  size?: 'md' | 'lg' | 'xl';
  minHeightClass?: string;
  children: React.ReactNode;
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  size = 'md',
  minHeightClass = '',
  children,
}: ModalProps) {
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);

  // Snapshot last non-empty modal contents so exit animation never collapses/shrinks
  const snapshotRef = useRef({
    title,
    subtitle,
    children,
  });

  if (open) {
    snapshotRef.current = { title, subtitle, children };
  }

  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
      return;
    }
    if (rendered) {
      setClosing(true);
      const timer = window.setTimeout(() => {
        setRendered(false);
        setClosing(false);
      }, 190);
      return () => window.clearTimeout(timer);
    }
  }, [open, rendered]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!rendered) return null;

  const displayTitle = open ? title : snapshotRef.current.title;
  const displaySubtitle = open ? subtitle : snapshotRef.current.subtitle;
  const displayChildren = open ? children : snapshotRef.current.children;

  const widthClass =
    size === 'xl'
      ? 'max-w-4xl'
      : size === 'lg'
        ? 'max-w-2xl'
        : 'max-w-lg';

  return createPortal(
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[3px] p-4 sm:p-6 overflow-y-auto no-print ${
        closing ? 'animate-backdrop-out' : 'animate-backdrop-in'
      }`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full ${widthClass} ${minHeightClass} bg-surface border border-line-strong rounded-xl my-auto flex flex-col max-h-[90vh] overflow-hidden shadow-2xl shadow-black/25 ${
          closing ? 'animate-modal-out' : 'animate-modal-in'
        }`}
      >
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-line shrink-0">
          <div className="min-w-0">
            <h2 id="modal-title" className="text-lg font-semibold text-ink font-display truncate">
              {displayTitle}
            </h2>
            {displaySubtitle && (
              <p className="text-xs text-ink-muted mt-0.5 truncate">{displaySubtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-surface-hover transition-colors shrink-0"
            aria-label="Cerrar ventana"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-6 py-5 overflow-y-auto flex-1 min-w-0">{displayChildren}</div>
      </div>
    </div>,
    document.body,
  );
}

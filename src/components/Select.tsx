import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
}

interface SelectProps {
  value: string;
  onChange: (value: string) => void;
  options: readonly SelectOption[];
  placeholder?: string;
  className?: string;
  buttonClassName?: string;
  size?: 'sm' | 'md';
  surface?: 'canvas' | 'surface';
  mono?: boolean;
  disabled?: boolean;
  required?: boolean;
  ariaLabel?: string;
}

interface MenuCoords {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  openUp: boolean;
}

export function Select({
  value,
  onChange,
  options,
  placeholder = 'Seleccionar...',
  className = '',
  buttonClassName = '',
  size = 'md',
  surface = 'canvas',
  mono = false,
  disabled = false,
  required = false,
  ariaLabel,
}: SelectProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [coords, setCoords] = useState<MenuCoords>({
    top: 0,
    left: 0,
    width: 180,
    maxHeight: 240,
    openUp: false,
  });

  const selectedIndex = useMemo(
    () => options.findIndex((o) => o.value === value),
    [options, value],
  );
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : null;

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const gap = 6;
    const viewportH = window.innerHeight;
    const viewportW = window.innerWidth;
    const spaceBelow = viewportH - rect.bottom - gap - 12;
    const spaceAbove = rect.top - gap - 12;
    const desiredMax = Math.min(264, options.length * 36 + 12);
    const openUp = spaceBelow < Math.min(180, desiredMax) && spaceAbove > spaceBelow;
    const maxHeight = Math.max(120, Math.min(264, openUp ? spaceAbove : spaceBelow));
    const width = Math.min(Math.max(rect.width, 168), viewportW - 16);
    const left = Math.min(Math.max(8, rect.left), viewportW - width - 8);
    const top = openUp ? Math.max(8, rect.top - gap) : rect.bottom + gap;

    setCoords({ top, left, width, maxHeight, openUp });
  }, [options.length]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    setHighlightedIndex(selectedIndex >= 0 ? selectedIndex : 0);
  }, [open, selectedIndex, updatePosition]);

  useEffect(() => {
    if (!open) return;

    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };

    const handleViewportChange = () => {
      updatePosition();
    };

    const handleScroll = (e: Event) => {
      // Allow scrolling inside the dropdown itself without closing or jumping
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      updatePosition();
    };

    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('scroll', handleScroll, true);

    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open || highlightedIndex < 0 || !menuRef.current) return;
    const itemEl = menuRef.current.querySelector<HTMLButtonElement>(
      `[data-option-index="${highlightedIndex}"]`,
    );
    itemEl?.scrollIntoView({ block: 'nearest' });
  }, [open, highlightedIndex]);

  const handleSelect = (val: string) => {
    onChange(val);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        setOpen(false);
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
      } else {
        setHighlightedIndex((i) => (i + 1) % Math.max(1, options.length));
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
      } else {
        setHighlightedIndex((i) => (i - 1 + options.length) % Math.max(1, options.length));
      }
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
      } else if (highlightedIndex >= 0 && options[highlightedIndex]) {
        handleSelect(options[highlightedIndex].value);
      }
    }
  };

  const surfaceClass = surface === 'surface' ? 'bg-surface' : 'bg-canvas';
  const sizeClass =
    size === 'sm' ? 'px-2.5 py-1.5 text-xs rounded-md' : 'px-3 py-2 text-sm rounded-lg';

  return (
    <div className={`relative ${className}`}>
      {required && (
        <input
          type="text"
          value={value}
          onChange={() => {}}
          required
          tabIndex={-1}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-0 w-full h-full"
        />
      )}

      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => !disabled && setOpen((prev) => !prev)}
        onKeyDown={handleKeyDown}
        className={`w-full flex items-center justify-between gap-2 text-left border transition-colors focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed ${surfaceClass} ${sizeClass} ${
          mono ? 'font-mono' : ''
        } ${
          open
            ? 'border-accent ring-1 ring-accent/25'
            : 'border-line hover:border-line-strong focus:border-accent'
        } ${buttonClassName}`}
      >
        <span className={`truncate ${selectedOption ? 'text-ink' : 'text-ink-muted'}`}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-ink-muted shrink-0 transition-transform duration-200 ${
            open ? 'rotate-180 text-accent' : ''
          }`}
        />
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            className="animate-popover-in fixed z-[80] bg-surface-elevated border border-line-strong rounded-lg shadow-xl shadow-black/30 p-1 overflow-y-auto no-print"
            style={{
              left: `${coords.left}px`,
              width: `${coords.width}px`,
              maxHeight: `${coords.maxHeight}px`,
              top: coords.openUp ? undefined : `${coords.top}px`,
              bottom: coords.openUp ? `${window.innerHeight - coords.top}px` : undefined,
            }}
          >
            {options.length === 0 ? (
              <div className="px-3 py-2 text-xs text-ink-muted">Sin opciones</div>
            ) : (
              options.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isHighlighted = idx === highlightedIndex;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-option-index={idx}
                    onMouseEnter={() => setHighlightedIndex(idx)}
                    onClick={() => handleSelect(opt.value)}
                    className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-md text-left transition-colors ${
                      size === 'sm' ? 'text-xs' : 'text-sm'
                    } ${mono ? 'font-mono' : ''} ${
                      isSelected
                        ? 'text-accent font-medium bg-accent/10'
                        : isHighlighted
                          ? 'text-ink bg-surface-hover'
                          : 'text-ink-secondary hover:text-ink hover:bg-surface-hover'
                    }`}
                  >
                    <span className="truncate">{opt.label}</span>
                    {isSelected && <Check className="w-3.5 h-3.5 text-accent shrink-0" />}
                  </button>
                );
              })
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}

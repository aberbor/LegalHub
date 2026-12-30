export function formatCurrency(value: number): string {
  return new Intl.NumberFormat('es-ES', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value) || 0);
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const clean = iso.slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const normalized = iso.includes('T') ? iso : iso.replace(' ', 'T');
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return formatDate(iso);
  return new Intl.DateTimeFormat('es-ES', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function daysUntil(isoDate: string): number {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(`${isoDate.slice(0, 10)}T00:00:00`);
  const diffMs = target.getTime() - today.getTime();
  return Math.round(diffMs / (1000 * 60 * 60 * 24));
}

export function relativeDeadlineLabel(isoDate: string): {
  text: string;
  tone: 'ok' | 'warn' | 'danger';
} {
  const diff = daysUntil(isoDate);
  if (diff < 0) {
    return {
      text: `Vencido hace ${Math.abs(diff)} ${Math.abs(diff) === 1 ? 'día' : 'días'}`,
      tone: 'danger',
    };
  }
  if (diff === 0) return { text: 'Vence hoy', tone: 'danger' };
  if (diff === 1) return { text: 'Vence mañana', tone: 'warn' };
  if (diff <= 5) return { text: `En ${diff} días`, tone: 'warn' };
  return { text: `En ${diff} días`, tone: 'ok' };
}

// Deterministic Spanish procedural business days calculator
// Includes national holidays, Andalusia regional holidays, and optional Seville local holidays.

export interface HolidayEntry {
  date: string; // MM-DD
  label: string;
  scope: 'nacional' | 'andalucia' | 'sevilla';
}

const FIXED_HOLIDAYS: HolidayEntry[] = [
  { date: '01-01', label: 'Año Nuevo', scope: 'nacional' },
  { date: '01-06', label: 'Epifanía del Señor', scope: 'nacional' },
  { date: '02-28', label: 'Día de Andalucía', scope: 'andalucia' },
  { date: '05-01', label: 'Fiesta del Trabajo', scope: 'nacional' },
  { date: '05-30', label: 'San Fernando (Sevilla)', scope: 'sevilla' },
  { date: '08-15', label: 'Asunción de la Virgen', scope: 'nacional' },
  { date: '10-12', label: 'Fiesta Nacional de España', scope: 'nacional' },
  { date: '11-01', label: 'Todos los Santos', scope: 'nacional' },
  { date: '12-06', label: 'Día de la Constitución', scope: 'nacional' },
  { date: '12-08', label: 'Inmaculada Concepción', scope: 'nacional' },
  { date: '12-25', label: 'Navidad', scope: 'nacional' },
  { date: '12-24', label: 'Nochebuena (inhábil judicial Art. 182 LOPJ)', scope: 'nacional' },
  { date: '12-31', label: 'Nochevieja (inhábil judicial Art. 182 LOPJ)', scope: 'nacional' },
];

// Computus for Easter Sunday (used for Holy Thursday & Good Friday)
function getEasterDate(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day, 12, 0, 0);
}

function getMovableHolidays(year: number, includeAndalucia: boolean): Map<string, string> {
  const map = new Map<string, string>();
  const easter = getEasterDate(year);
  const add = (offsetDays: number, label: string) => {
    const dt = new Date(easter);
    dt.setDate(dt.getDate() + offsetDays);
    map.set(dt.toISOString().slice(0, 10), label);
  };
  if (includeAndalucia) {
    add(-3, 'Jueves Santo (Andalucía)');
  }
  add(-2, 'Viernes Santo');
  return map;
}

export interface DeadlineCalculationResult {
  startDate: string;
  dueDate: string;
  businessDays: number;
  calendarDaysElapsed: number;
  skippedDetails: { date: string; reason: string }[];
}

export function calculateProceduralDeadline(params: {
  notificationDate: string;
  days: number;
  mode: 'habiles' | 'naturales';
  excludeAugust: boolean;
  includeAndalucia: boolean;
  includeSevilla: boolean;
}): DeadlineCalculationResult {
  const {
    notificationDate,
    days,
    mode,
    excludeAugust,
    includeAndalucia,
    includeSevilla,
  } = params;

  const start = new Date(`${notificationDate}T12:00:00`);
  const safeDays = Math.max(1, Math.min(365, Math.floor(days)));

  const movableCache = new Map<number, Map<string, string>>();
  const getMovable = (year: number) => {
    if (!movableCache.has(year)) {
      movableCache.set(year, getMovableHolidays(year, includeAndalucia));
    }
    return movableCache.get(year)!;
  };

  const getInhabilReason = (dt: Date): string | null => {
    const dow = dt.getDay();
    if (dow === 0) return 'Domingo';
    if (dow === 6) return 'Sábado';
    if (excludeAugust && dt.getMonth() === 7) return 'Agosto inhábil (art. 130.2 LEC)';

    const iso = dt.toISOString().slice(0, 10);
    const mmdd = iso.slice(5, 10);

    for (const h of FIXED_HOLIDAYS) {
      if (h.date !== mmdd) continue;
      if (h.scope === 'andalucia' && !includeAndalucia) continue;
      if (h.scope === 'sevilla' && !includeSevilla) continue;
      return h.label;
    }

    const movable = getMovable(dt.getFullYear()).get(iso);
    if (movable) return movable;

    return null;
  };

  const cursor = new Date(start);
  const skippedDetails: { date: string; reason: string }[] = [];
  let counted = 0;

  while (counted < safeDays) {
    cursor.setDate(cursor.getDate() + 1);
    if (mode === 'naturales') {
      counted += 1;
    } else {
      const reason = getInhabilReason(cursor);
      if (reason) {
        if (skippedDetails.length < 40) {
          skippedDetails.push({ date: cursor.toISOString().slice(0, 10), reason });
        }
      } else {
        counted += 1;
      }
    }
  }

  // If natural days land on a weekend/holiday, move to next business day (art. 133/185)
  if (mode === 'naturales') {
    while (true) {
      const reason = getInhabilReason(cursor);
      if (!reason) break;
      skippedDetails.push({ date: cursor.toISOString().slice(0, 10), reason: `${reason} (prórroga al siguiente día hábil)` });
      cursor.setDate(cursor.getDate() + 1);
    }
  }

  const dueDate = cursor.toISOString().slice(0, 10);
  const elapsed = Math.round((cursor.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));

  return {
    startDate: notificationDate,
    dueDate,
    businessDays: safeDays,
    calendarDaysElapsed: elapsed,
    skippedDetails,
  };
}

export const PROCEDURAL_PRESETS = [
  { label: 'Subsanación / Reposición (5 días hábiles)', days: 5, mode: 'habiles' as const, excludeAugust: true },
  { label: 'Juicio verbal — contestación (10 días hábiles)', days: 10, mode: 'habiles' as const, excludeAugust: true },
  { label: 'Juicio ordinario — contestación (20 días hábiles)', days: 20, mode: 'habiles' as const, excludeAugust: true },
  { label: 'Recurso de apelación civil (20 días hábiles)', days: 20, mode: 'habiles' as const, excludeAugust: true },
  { label: 'Impugnación de despido laboral (20 días hábiles)', days: 20, mode: 'habiles' as const, excludeAugust: false },
  { label: 'Recurso administrativo alzada (1 mes / 30 nat.)', days: 30, mode: 'naturales' as const, excludeAugust: false },
];

import crypto from 'crypto';
import type {
  FiscalCalendarItem,
  FiscalSummaryResponse,
  OfficialGovPortal,
  TaxCheckIssue,
  TaxModel347Row,
} from '../src/types';

// Official Spanish national non-working days (fixed MM-DD)
const FIXED_HOLIDAYS = new Set([
  '01-01', // Año Nuevo
  '01-06', // Reyes
  '05-01', // Día del Trabajo
  '08-15', // Asunción
  '10-12', // Fiesta Nacional
  '11-01', // Todos los Santos
  '12-06', // Constitución
  '12-08', // Inmaculada
  '12-25', // Navidad
]);

export function computeDeadlineDate(
  startIso: string,
  amount: number,
  unit: 'habiles' | 'naturales' | 'meses',
  regime: 'procesal' | 'administrativo',
): string {
  const safeStart = /^\d{4}-\d{2}-\d{2}$/.test(startIso)
    ? startIso
    : new Date().toISOString().slice(0, 10);
  const d = new Date(`${safeStart}T12:00:00Z`);
  const n = Math.max(1, Math.round(amount || 1));

  if (unit === 'meses') {
    d.setUTCMonth(d.getUTCMonth() + n);
    // If lands on weekend in administrative or judicial regime, move to next business day
    while (isNonWorkingDay(d, false)) {
      d.setUTCDate(d.getUTCDate() + 1);
    }
    return d.toISOString().slice(0, 10);
  }

  if (unit === 'naturales') {
    d.setUTCDate(d.getUTCDate() + n);
    while (isNonWorkingDay(d, false)) {
      d.setUTCDate(d.getUTCDate() + 1);
    }
    return d.toISOString().slice(0, 10);
  }

  // 'habiles': judicial (procesal) treats August as non-working; administrative (Ley 39/2015) counts August as working
  const excludeAugust = regime === 'procesal';
  let remaining = n;
  while (remaining > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (!isNonWorkingDay(d, excludeAugust)) {
      remaining -= 1;
    }
  }
  return d.toISOString().slice(0, 10);
}

function isNonWorkingDay(date: Date, excludeAugust: boolean): boolean {
  const dow = date.getUTCDay();
  if (dow === 0 || dow === 6) return true;
  const mmdd = date.toISOString().slice(5, 10);
  if (FIXED_HOLIDAYS.has(mmdd)) return true;
  if (excludeAugust && date.getUTCMonth() === 7) return true;
  return false;
}

export function validateSpanishTaxId(raw: string): {
  valid: boolean;
  kind: 'DNI' | 'NIE' | 'CIF' | 'DESCONOCIDO';
  normalized: string;
} {
  const v = String(raw || '')
    .toUpperCase()
    .replace(/[\s-]/g, '');
  if (!v) return { valid: false, kind: 'DESCONOCIDO', normalized: '' };

  const letters = 'TRWAGMYFPDXBNJZSQVHLCKE';

  // DNI: 8 digits + letter
  if (/^\d{8}[A-Z]$/.test(v)) {
    const num = Number(v.slice(0, 8));
    const expected = letters[num % 23];
    return { valid: v[8] === expected, kind: 'DNI', normalized: v };
  }

  // NIE: X/Y/Z + 7 digits + letter
  if (/^[XYZ]\d{7}[A-Z]$/.test(v)) {
    const prefix = v[0] === 'X' ? '0' : v[0] === 'Y' ? '1' : '2';
    const num = Number(prefix + v.slice(1, 8));
    const expected = letters[num % 23];
    return { valid: v[8] === expected, kind: 'NIE', normalized: v };
  }

  // CIF: [ABCDEFGHJKLMNPQRSUVW] + 7 digits + control char
  if (/^[ABCDEFGHJKLMNPQRSUVW]\d{7}[0-9A-J]$/.test(v)) {
    const digits = v.slice(1, 8);
    let evenSum = 0;
    let oddSum = 0;
    for (let i = 0; i < 7; i++) {
      const n = Number(digits[i]);
      if ((i + 1) % 2 === 0) {
        evenSum += n;
      } else {
        const dbl = n * 2;
        oddSum += Math.floor(dbl / 10) + (dbl % 10);
      }
    }
    const total = evenSum + oddSum;
    const unit = (10 - (total % 10)) % 10;
    const controlDigit = String(unit);
    const controlLetter = 'JABCDEFGHI'[unit];
    const last = v[8];
    const letterOnly = /[KPQS]/.test(v[0]);
    const digitOnly = /[ABEH]/.test(v[0]);
    const valid = letterOnly
      ? last === controlLetter
      : digitOnly
        ? last === controlDigit
        : last === controlDigit || last === controlLetter;
    return { valid, kind: 'CIF', normalized: v };
  }

  return { valid: false, kind: 'DESCONOCIDO', normalized: v };
}

export function computeInvoiceIntegrityHash(params: {
  prevHash: string;
  invoiceNumber: string;
  issueDate: string;
  clientTaxId: string;
  subtotalFees: number;
  vatAmount: number;
  irpfAmount: number;
  totalAmount: number;
  issuedAtIso: string;
}): string {
  const canonical = [
    params.prevHash,
    params.invoiceNumber,
    params.issueDate,
    params.clientTaxId || '',
    params.subtotalFees.toFixed(2),
    params.vatAmount.toFixed(2),
    params.irpfAmount.toFixed(2),
    params.totalAmount.toFixed(2),
    params.issuedAtIso,
  ].join('|');
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function buildVerifactuQrPayload(params: {
  invoiceNumber: string;
  issueDate: string;
  totalAmount: number;
  hash: string;
}): string {
  const qs = new URLSearchParams({
    nif: 'B91000000',
    numserie: params.invoiceNumber,
    fecha: params.issueDate,
    importe: params.totalAmount.toFixed(2),
    h: params.hash.slice(0, 12),
  });
  return `https://sede.agenciatributaria.gob.es/verifactu-check?${qs.toString()}`;
}

export const OFFICIAL_GOV_PORTALS: OfficialGovPortal[] = [
  {
    id: 'aeat',
    name: 'Sede Electrónica AEAT',
    agency: 'Agencia Tributaria',
    description: 'Presentación de modelos 303, 130, 111, 390, 347 y trámites fiscales con certificado o Cl@ve.',
    url: 'https://sede.agenciatributaria.gob.es/',
  },
  {
    id: 'lexnet',
    name: 'LexNET Justicia',
    agency: 'Ministerio de la Presidencia y Justicia',
    description: 'Recepción de notificaciones judiciales y presentación telemática de escritos procesales.',
    url: 'https://lexnet.justicia.es/',
  },
  {
    id: 'dehu',
    name: 'DEHú — Dirección Electrónica Habilitada Única',
    agency: 'Administración General del Estado',
    description: 'Buzón único de notificaciones de Hacienda, Seguridad Social, DGT, CC. AA. y ayuntamientos.',
    url: 'https://dehu.redsara.es/',
  },
  {
    id: 'tgss',
    name: 'Sede Electrónica Seguridad Social',
    agency: 'TGSS / INSS',
    description: 'Gestión de cuotas de autónomos, prestaciones, vida laboral y trámites de clientes laborales.',
    url: 'https://sede.seg-social.gob.es/',
  },
  {
    id: 'boe',
    name: 'Boletín Oficial del Estado (BOE)',
    agency: 'Agencia Estatal BOE',
    description: 'Consulta de legislación consolidada, reformas procesales y publicaciones oficiales.',
    url: 'https://www.boe.es/',
  },
  {
    id: 'cendoj',
    name: 'CENDOJ — Buscador de Jurisprudencia',
    agency: 'Consejo General del Poder Judicial',
    description: 'Buscador oficial y gratuito de sentencias del Tribunal Supremo, Audiencias y TSJ.',
    url: 'https://www.poderjudicial.es/search/indexAN.jsp',
  },
  {
    id: 'carpeta',
    name: 'Mi Carpeta Ciudadana',
    agency: 'Punto de Acceso General',
    description: 'Consulta centralizada de expedientes administrativos, citas previas y certificaciones.',
    url: 'https://carpetaciudadana.gob.es/',
  },
];

export function getFiscalCalendar(year: number): FiscalCalendarItem[] {
  const todayIso = new Date().toISOString().slice(0, 10);
  const items = [
    {
      model: '390 / 190',
      label: 'Resúmenes anuales IVA e IRPF',
      period: `Ejercicio ${year - 1}`,
      due_date: `${year}-01-30`,
      description: 'Resumen anual de operaciones de IVA (390) y retenciones practicadas (190).',
    },
    {
      model: '347',
      label: 'Operaciones con terceros (> 3.005,06 €)',
      period: `Ejercicio ${year - 1}`,
      due_date: `${year}-02-28`,
      description: 'Declaración anual de clientes y proveedores que superen los 3.005,06 €.',
    },
    {
      model: '303 / 130 / 111',
      label: 'Autoliquidaciones 1.º trimestre',
      period: `1T ${year}`,
      due_date: `${year}-04-20`,
      description: 'IVA trimestral (303), pago fraccionado IRPF (130) y retenciones (111).',
    },
    {
      model: '303 / 130 / 111',
      label: 'Autoliquidaciones 2.º trimestre',
      period: `2T ${year}`,
      due_date: `${year}-07-20`,
      description: 'IVA trimestral (303), pago fraccionado IRPF (130) y retenciones (111).',
    },
    {
      model: '303 / 130 / 111',
      label: 'Autoliquidaciones 3.º trimestre',
      period: `3T ${year}`,
      due_date: `${year}-10-20`,
      description: 'IVA trimestral (303), pago fraccionado IRPF (130) y retenciones (111).',
    },
    {
      model: '303 / 130 / 111',
      label: 'Autoliquidaciones 4.º trimestre',
      period: `4T ${year}`,
      due_date: `${year + 1}-01-30`,
      description: 'Cierre trimestral de IVA (303), pago fraccionado IRPF (130) y retenciones (111).',
    },
  ];

  return items.map((item) => {
    const overdue = item.due_date < todayIso;
    let surcharge_hint: string | undefined;
    if (overdue) {
      const diffMs =
        new Date(`${todayIso}T12:00:00Z`).getTime() -
        new Date(`${item.due_date}T12:00:00Z`).getTime();
      const monthsLate = Math.max(1, Math.ceil(diffMs / (1000 * 60 * 60 * 24 * 30)));
      const pct = monthsLate > 12 ? 15 : Math.min(12, monthsLate);
      surcharge_hint = `Plazo vencido: posible recargo extemporáneo orientativo del ${pct}% (art. 27 LGT) si no se ha presentado.`;
    }
    return { ...item, overdue, surcharge_hint };
  });
}

function getQuarterRange(year: number, quarter: '1T' | '2T' | '3T' | '4T' | 'ANUAL') {
  if (quarter === '1T') return { start: `${year}-01-01`, end: `${year}-03-31`, ytdEnd: `${year}-03-31`, due: `${year}-04-20`, label: `1.º Trimestre ${year}` };
  if (quarter === '2T') return { start: `${year}-04-01`, end: `${year}-06-30`, ytdEnd: `${year}-06-30`, due: `${year}-07-20`, label: `2.º Trimestre ${year}` };
  if (quarter === '3T') return { start: `${year}-07-01`, end: `${year}-09-30`, ytdEnd: `${year}-09-30`, due: `${year}-10-20`, label: `3.º Trimestre ${year}` };
  if (quarter === '4T') return { start: `${year}-10-01`, end: `${year}-12-31`, ytdEnd: `${year}-12-31`, due: `${year + 1}-01-30`, label: `4.º Trimestre ${year}` };
  return { start: `${year}-01-01`, end: `${year}-12-31`, ytdEnd: `${year}-12-31`, due: `${year + 1}-01-30`, label: `Ejercicio anual ${year}` };
}

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export function computeAeatSummary(params: {
  invoices: Array<{
    id: number;
    invoice_number: string;
    client_id: number;
    client_name?: string;
    client_tax_id?: string;
    issue_date: string;
    subtotal_fees: number;
    vat_amount: number;
    irpf_amount: number;
    total_amount: number;
    status: string;
  }>;
  expenses: Array<{
    id: number;
    vendor_name: string;
    vendor_tax_id: string;
    issue_date: string;
    base_amount: number;
    vat_amount: number;
    irpf_amount: number;
    total_amount: number;
    deductible: number | boolean;
  }>;
  year: number;
  quarter: '1T' | '2T' | '3T' | '4T' | 'ANUAL';
}): FiscalSummaryResponse {
  const { invoices, expenses, year, quarter } = params;
  const range = getQuarterRange(year, quarter);
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;

  // Only issued/paid/overdue invoices count fiscally (drafts excluded)
  const activeInvoices = invoices.filter((i) => i.status !== 'borrador');
  const periodInvoices = activeInvoices.filter(
    (i) => i.issue_date >= range.start && i.issue_date <= range.end,
  );
  const ytdInvoices = activeInvoices.filter(
    (i) => i.issue_date >= yearStart && i.issue_date <= range.ytdEnd,
  );
  const yearInvoices = activeInvoices.filter(
    (i) => i.issue_date >= yearStart && i.issue_date <= yearEnd,
  );

  const periodExpenses = expenses.filter(
    (e) => e.issue_date >= range.start && e.issue_date <= range.end,
  );
  const ytdExpenses = expenses.filter(
    (e) => e.issue_date >= yearStart && e.issue_date <= range.ytdEnd && Boolean(e.deductible),
  );
  const yearExpenses = expenses.filter(
    (e) => e.issue_date >= yearStart && e.issue_date <= yearEnd,
  );

  // Modelo 303
  const baseDev = round2(periodInvoices.reduce((s, i) => s + i.subtotal_fees, 0));
  const cuotaDev = round2(periodInvoices.reduce((s, i) => s + i.vat_amount, 0));
  const periodDeductibleExp = periodExpenses.filter((e) => Boolean(e.deductible));
  const baseSop = round2(periodDeductibleExp.reduce((s, e) => s + e.base_amount, 0));
  const cuotaSop = round2(periodDeductibleExp.reduce((s, e) => s + e.vat_amount, 0));

  // Modelo 130 (cumulative YTD)
  const ingYtd = round2(ytdInvoices.reduce((s, i) => s + i.subtotal_fees, 0));
  const gasYtd = round2(ytdExpenses.reduce((s, e) => s + e.base_amount, 0));
  const rendNeto = round2(ingYtd - gasYtd);
  const pago20 = rendNeto > 0 ? round2(rendNeto * 0.2) : 0;
  const retIrpfYtd = round2(ytdInvoices.reduce((s, i) => s + i.irpf_amount, 0));
  const res130 = round2(pago20 - retIrpfYtd);

  // Modelo 111 (withholdings practiced on professional/supplier expenses in period)
  const irpfExpenses = periodExpenses.filter((e) => e.irpf_amount > 0);
  const perceptores111 = new Set(irpfExpenses.map((e) => (e.vendor_tax_id || e.vendor_name).toUpperCase())).size;
  const base111 = round2(irpfExpenses.reduce((s, e) => s + e.base_amount, 0));
  const cuota111 = round2(irpfExpenses.reduce((s, e) => s + e.irpf_amount, 0));

  // Modelo 390 (annual VAT summary)
  const baseDevAnual = round2(yearInvoices.reduce((s, i) => s + i.subtotal_fees, 0));
  const ivaDevAnual = round2(yearInvoices.reduce((s, i) => s + i.vat_amount, 0));
  const yearDedExp = yearExpenses.filter((e) => Boolean(e.deductible));
  const baseSopAnual = round2(yearDedExp.reduce((s, e) => s + e.base_amount, 0));
  const ivaSopAnual = round2(yearDedExp.reduce((s, e) => s + e.vat_amount, 0));

  // Modelo 347 (> 3,005.06 EUR annual per counterparty)
  const agg347 = new Map<string, TaxModel347Row>();
  for (const inv of yearInvoices) {
    const key = `E:${inv.client_tax_id || inv.client_name || inv.client_id}`;
    const existing = agg347.get(key) || {
      entity: inv.client_name || `Cliente #${inv.client_id}`,
      tax_id: inv.client_tax_id || '',
      direction: 'emitida' as const,
      annual_total: 0,
    };
    existing.annual_total = round2(existing.annual_total + inv.subtotal_fees + inv.vat_amount);
    agg347.set(key, existing);
  }
  for (const exp of yearExpenses) {
    const key = `R:${exp.vendor_tax_id || exp.vendor_name}`;
    const existing = agg347.get(key) || {
      entity: exp.vendor_name,
      tax_id: exp.vendor_tax_id || '',
      direction: 'recibida' as const,
      annual_total: 0,
    };
    existing.annual_total = round2(existing.annual_total + exp.base_amount + exp.vat_amount);
    agg347.set(key, existing);
  }
  const modelo347 = Array.from(agg347.values())
    .filter((r) => r.annual_total > 3005.06)
    .sort((a, b) => b.annual_total - a.annual_total);

  // Pre-filing validation checks (NIF/CIF/NIE + filing deadline art. 27 LGT)
  const checks: TaxCheckIssue[] = [];
  const checkedTaxIds = new Set<string>();
  let invalidTaxIdCount = 0;

  for (const inv of periodInvoices) {
    const id = inv.client_tax_id || '';
    if (!id.trim()) {
      checks.push({
        severity: 'warn',
        code: 'NIF_VACIO',
        message: `Factura ${inv.invoice_number} sin NIF/CIF del cliente (${inv.client_name || ''}).`,
        detail: 'Imprescindible para la validación en Sede Electrónica AEAT y el Modelo 347.',
      });
    } else if (!checkedTaxIds.has(id)) {
      checkedTaxIds.add(id);
      const res = validateSpanishTaxId(id);
      if (!res.valid) {
        invalidTaxIdCount += 1;
        checks.push({
          severity: 'danger',
          code: 'NIF_INVALIDO',
          message: `NIF/CIF no válido: ${id} (${inv.client_name || inv.invoice_number}).`,
          detail: 'Comprueba los dígitos o la letra de control antes de presentar el modelo.',
        });
      }
    }
  }

  for (const exp of periodExpenses) {
    if (!exp.vendor_tax_id.trim()) {
      checks.push({
        severity: 'warn',
        code: 'PROV_NIF_VACIO',
        message: `Gasto "${exp.vendor_name}" sin NIF/CIF del proveedor.`,
        detail: 'Necesario para justificar la deducción de IVA soportado o el Modelo 111.',
      });
    } else if (!checkedTaxIds.has(exp.vendor_tax_id)) {
      checkedTaxIds.add(exp.vendor_tax_id);
      const res = validateSpanishTaxId(exp.vendor_tax_id);
      if (!res.valid) {
        invalidTaxIdCount += 1;
        checks.push({
          severity: 'danger',
          code: 'PROV_NIF_INVALIDO',
          message: `NIF/CIF de proveedor no válido: ${exp.vendor_tax_id} (${exp.vendor_name}).`,
        });
      }
    }
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  if (range.due < todayIso) {
    checks.push({
      severity: 'warn',
      code: 'ART_27_LGT',
      message: `El plazo ordinario de ${range.label} venció el ${range.due}.`,
      detail: 'Una presentación fuera de plazo sin requerimiento previo conlleva recargos del art. 27 LGT (1% fijo + 1% adicional por mes completo de retraso hasta 12 meses; 15% pasado el año).',
    });
  }

  if (checks.length === 0 && invalidTaxIdCount === 0) {
    checks.push({
      severity: 'ok',
      code: 'OK',
      message: 'Comprobaciones previas superadas sin incidencias de NIF/CIF ni vencimiento.',
      detail: 'Recuerda verificar las casillas en la Sede Electrónica de la AEAT antes de firmar con tu certificado digital.',
    });
  }

  return {
    year,
    quarter,
    period_label: range.label,
    counts: {
      issued_invoices: periodInvoices.length,
      expenses: periodExpenses.length,
    },
    modelo_303: {
      casilla_01_base_devengada: baseDev,
      casilla_03_cuota_devengada: cuotaDev,
      casilla_28_base_soportada: baseSop,
      casilla_29_cuota_soportada: cuotaSop,
      resultado: round2(cuotaDev - cuotaSop),
      due_date: range.due,
    },
    modelo_130: {
      ingresos_acumulados: ingYtd,
      gastos_deducibles_acumulados: gasYtd,
      rendimiento_neto: rendNeto,
      pago_20_por_ciento: pago20,
      retenciones_soportadas_irpf: retIrpfYtd,
      resultado: res130,
      due_date: range.due,
    },
    modelo_111: {
      perceptores: perceptores111,
      base_retenciones: base111,
      cuota_ingresar: cuota111,
      due_date: range.due,
    },
    modelo_390: {
      base_devengada_anual: baseDevAnual,
      iva_devengado_anual: ivaDevAnual,
      base_soportada_anual: baseSopAnual,
      iva_soportado_anual: ivaSopAnual,
      resultado_anual: round2(ivaDevAnual - ivaSopAnual),
    },
    modelo_347: modelo347,
    checks,
    calendar: getFiscalCalendar(year),
    portals: OFFICIAL_GOV_PORTALS,
  };
}

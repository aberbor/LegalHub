import { useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Loader2, Upload } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { NotifyFn } from '../types';
import { Modal } from './Modal';
import { Select } from './Select';

interface ImportModalProps {
  open: boolean;
  onClose: () => void;
  entity: 'clients' | 'matters';
  notify: NotifyFn;
  onImported: () => void;
}

const CLIENT_FIELDS = [
  { key: 'name', label: 'Nombre / Razón social *' },
  { key: 'tax_id', label: 'NIF / CIF' },
  { key: 'type', label: 'Tipo (fisica/juridica)' },
  { key: 'email', label: 'Correo electrónico' },
  { key: 'phone', label: 'Teléfono' },
  { key: 'address', label: 'Dirección' },
  { key: 'city', label: 'Ciudad' },
  { key: 'province', label: 'Provincia' },
  { key: 'notes', label: 'Notas' },
];

const MATTER_FIELDS = [
  { key: 'title', label: 'Título del expediente *' },
  { key: 'code', label: 'Código' },
  { key: 'client_name', label: 'Nombre del cliente *' },
  { key: 'client_tax_id', label: 'NIF/CIF del cliente' },
  { key: 'jurisdiction', label: 'Jurisdicción' },
  { key: 'court', label: 'Juzgado / Órgano' },
  { key: 'docket_number', label: 'N.º autos' },
  { key: 'opposing_party', label: 'Parte contraria' },
  { key: 'status', label: 'Estado' },
  { key: 'agreed_fee', label: 'Honorarios (€)' },
  { key: 'opened_at', label: 'Fecha apertura (YYYY-MM-DD)' },
  { key: 'description', label: 'Descripción' },
];

function guessMapping(
  columns: string[],
  fields: Array<{ key: string; label: string }>,
): Record<string, string> {
  const map: Record<string, string> = {};
  const norm = (s: string) =>
    s
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]/g, '');

  const aliases: Record<string, string[]> = {
    name: ['nombre', 'razonsocial', 'cliente', 'name'],
    tax_id: ['nif', 'cif', 'dni', 'taxid', 'identificador'],
    type: ['tipo', 'type'],
    email: ['email', 'correo', 'mail'],
    phone: ['telefono', 'tel', 'movil', 'phone'],
    address: ['direccion', 'domicilio', 'address'],
    city: ['ciudad', 'poblacion', 'localidad', 'city'],
    province: ['provincia', 'province'],
    notes: ['notas', 'observaciones', 'notes'],
    title: ['titulo', 'asunto', 'expediente', 'title'],
    code: ['codigo', 'ref', 'referencia', 'code'],
    client_name: ['cliente', 'clientname', 'nombrecliente'],
    client_tax_id: ['nifcliente', 'cifcliente', 'taxid'],
    jurisdiction: ['jurisdiccion', 'orden', 'area', 'jurisdiction'],
    court: ['juzgado', 'organo', 'tribunal', 'court'],
    docket_number: ['autos', 'procedimiento', 'docket'],
    opposing_party: ['contraria', 'partecontraria', 'demandado', 'opposing'],
    status: ['estado', 'status'],
    agreed_fee: ['honorarios', 'importe', 'cuantia', 'fee'],
    opened_at: ['apertura', 'fecha', 'opened'],
    description: ['descripcion', 'resumen', 'description'],
  };

  for (const f of fields) {
    const candidates = aliases[f.key] || [f.key];
    const hit = columns.find((col) => {
      const nc = norm(col);
      return candidates.some((c) => nc === c || nc.includes(c));
    });
    if (hit) map[f.key] = hit;
  }
  return map;
}

export function ImportModal({ open, onClose, entity, notify, onImported }: ImportModalProps) {
  const fields = entity === 'clients' ? CLIENT_FIELDS : MATTER_FIELDS;
  const fileRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [loading, setLoading] = useState(false);
  const [filename, setFilename] = useState('');
  const [columns, setColumns] = useState<string[]>([]);
  const [rows, setRows] = useState<Array<Record<string, any>>>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [result, setResult] = useState<{
    inserted: number;
    skipped: number;
    warnings: string[];
  } | null>(null);

  const reset = () => {
    setStep(1);
    setFilename('');
    setColumns([]);
    setRows([]);
    setMapping({});
    setResult(null);
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const handleDownloadTemplate = () => {
    const csv =
      entity === 'clients'
        ? '\uFEFFnombre;nif;tipo;email;telefono;ciudad;provincia;notas\nComercial Alameda S.L.;B91001122;juridica;info@alameda.example;954000111;Sevilla;Sevilla;Ejemplo importación'
        : '\uFEFFcodigo;titulo;cliente;nif_cliente;jurisdiccion;juzgado;autos;parte_contraria;honorarios\nCIV-2026-901;Reclamación de cantidad demo;Comercial Alameda S.L.;B91001122;Civil;Juzgado 1.ª Instancia 5;123/2026;Inmobiliaria Demo S.L.;1800';
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `plantilla-${entity}-legalhub.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setLoading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiRequest<{
        filename: string;
        columns: string[];
        rows: Array<Record<string, any>>;
      }>('/api/import/preview', { method: 'POST', body: fd });
      setFilename(res.filename);
      setColumns(res.columns);
      setRows(res.rows);
      setMapping(guessMapping(res.columns, fields));
      setStep(2);
    } catch (err: any) {
      notify('danger', 'No se pudo leer el archivo', err?.message);
    } finally {
      setLoading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleCommit = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ inserted: number; skipped: number; warnings: string[] }>(
        '/api/import/commit',
        {
          method: 'POST',
          body: JSON.stringify({ entity, rows, mapping }),
        },
      );
      setResult(res);
      setStep(3);
      onImported();
      notify(
        res.inserted > 0 ? 'ok' : 'warn',
        `Importación completada: ${res.inserted} alta(s)`,
        res.skipped > 0 ? `${res.skipped} omitido(s) por duplicidad o falta de datos.` : undefined,
      );
    } catch (err: any) {
      notify('danger', 'Error al importar', err?.message);
    } finally {
      setLoading(false);
    }
  };

  const colOptions = [
    { value: '', label: '— Ignorar campo —' },
    ...columns.map((c) => ({ value: c, label: c })),
  ];

  const requiredKey = entity === 'clients' ? 'name' : 'title';

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={entity === 'clients' ? 'Importar clientes (CSV / Excel)' : 'Importar expedientes (CSV / Excel)'}
      subtitle={`Paso ${step} de 3 · Validación automática de duplicados y conflictos de interés`}
      size="lg"
    >
      {step === 1 && (
        <div className="space-y-5">
          <div className="border border-dashed border-line-strong rounded-xl bg-canvas p-8 text-center">
            <FileSpreadsheet className="w-8 h-8 text-accent mx-auto mb-3" />
            <p className="text-sm font-medium text-ink">
              Sube un archivo CSV, XLSX o XLS con tus {entity === 'clients' ? 'clientes' : 'expedientes'}
            </p>
            <p className="text-xs text-ink-muted mt-1">
              Máximo 500 filas por importación. En el siguiente paso podrás asignar cada columna.
            </p>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,.xlsx,.xls"
              className="hidden"
              onChange={(e) => void handleFile(e.target.files?.[0])}
            />
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                disabled={loading}
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-accent text-accent-ink hover:bg-accent-hover disabled:opacity-60"
              >
                {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                Seleccionar archivo
              </button>
              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium border border-line-strong bg-surface text-ink-secondary hover:text-ink"
              >
                <Download className="w-3.5 h-3.5 text-accent" />
                Descargar plantilla CSV
              </button>
            </div>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-4">
          <div className="text-xs text-ink-muted">
            Archivo: <span className="font-medium text-ink">{filename}</span> · {rows.length} fila(s)
            detectadas. Asigna las columnas a los campos de LegalHub:
          </div>

          <div className="grid sm:grid-cols-2 gap-3 text-xs">
            {fields.map((f) => (
              <label key={f.key} className="space-y-1">
                <span className="text-ink-muted block">{f.label}</span>
                <Select
                  size="sm"
                  value={mapping[f.key] || ''}
                  onChange={(val) => setMapping((prev) => ({ ...prev, [f.key]: val }))}
                  options={colOptions}
                />
              </label>
            ))}
          </div>

          <div className="pt-4 border-t border-line flex items-center justify-between">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="px-3 py-2 rounded-lg text-xs font-medium border border-line text-ink-secondary hover:bg-surface-hover"
            >
              Cambiar archivo
            </button>
            <button
              type="button"
              disabled={!mapping[requiredKey] || loading}
              onClick={() => void handleCommit()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-accent text-accent-ink hover:bg-accent-hover disabled:opacity-50"
            >
              {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Importar {rows.length} fila(s)
            </button>
          </div>
        </div>
      )}

      {step === 3 && result && (
        <div className="space-y-4">
          <div className="rounded-xl border border-line bg-canvas p-5 flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-status-ok shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-semibold text-ink">
                {result.inserted} registro(s) importado(s) correctamente
              </div>
              <div className="text-xs text-ink-muted mt-0.5">
                {result.skipped} fila(s) omitida(s) por duplicidad o campos obligatorios vacíos.
              </div>
            </div>
          </div>

          {result.warnings.length > 0 && (
            <div className="rounded-xl border border-line bg-surface p-4 space-y-2 max-h-52 overflow-y-auto">
              <div className="text-xs font-semibold text-status-warn flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5" />
                Avisos detectados ({result.warnings.length})
              </div>
              <ul className="space-y-1 text-xs text-ink-secondary">
                {result.warnings.map((w, i) => (
                  <li key={i}>• {w}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="pt-3 border-t border-line flex justify-end">
            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-2 rounded-lg text-xs font-medium bg-accent text-accent-ink hover:bg-accent-hover"
            >
              Cerrar
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

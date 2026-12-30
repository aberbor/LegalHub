import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut, Loader2, AlertCircle } from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
// Bundle pdf.js worker directly with Vite so it works offline & inside sandboxed iframes
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

interface PdfCanvasViewerProps {
  data: ArrayBuffer | null;
  onDownload?: () => void;
}

export function PdfCanvasViewer({ data, onDownload }: PdfCanvasViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const renderTaskRef = useRef<any>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pageNum, setPageNum] = useState(1);
  const [numPages, setNumPages] = useState(0);
  const [scale, setScale] = useState(1.15);
  const [loading, setLoading] = useState(true);
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Load PDF document from raw ArrayBuffer (zero iframe/plugin dependency)
  useEffect(() => {
    if (!data) {
      setPdfDoc(null);
      setNumPages(0);
      setPageNum(1);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    const copy = data.slice(0);
    const loadingTask = pdfjsLib.getDocument({ data: copy });
    loadingTask.promise
      .then((doc) => {
        if (cancelled) {
          loadingTask.destroy().catch(() => {});
          return;
        }
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setPageNum(1);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err?.message || 'No se pudo interpretar el archivo PDF.');
        setLoading(false);
      });

    return () => {
      cancelled = true;
      loadingTask.destroy().catch(() => {});
    };
  }, [data]);

  // Render active page onto HiDPI canvas
  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;
    let cancelled = false;

    const render = async () => {
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
      }
      setRendering(true);
      try {
        const page = await pdfDoc.getPage(pageNum);
        if (cancelled || !canvasRef.current) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const task = page.render({
          canvasContext: ctx,
          viewport,
          canvas,
        } as any);
        renderTaskRef.current = task;
        await task.promise;
      } catch (err: any) {
        if (err?.name !== 'RenderingCancelledException' && !cancelled) {
          setError('No se pudo renderizar esta página del PDF.');
        }
      } finally {
        if (!cancelled) setRendering(false);
      }
    };

    render();
    return () => {
      cancelled = true;
    };
  }, [pdfDoc, pageNum, scale]);

  if (loading) {
    return (
      <div className="h-[420px] flex flex-col items-center justify-center gap-2.5 bg-canvas border border-line rounded-lg text-xs text-ink-muted">
        <Loader2 className="w-5 h-5 animate-spin text-accent" />
        <span>Cargando vista previa del PDF...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="h-[260px] flex flex-col items-center justify-center gap-3 bg-canvas border border-line rounded-lg p-6 text-center">
        <AlertCircle className="w-5 h-5 text-status-danger" />
        <p className="text-xs text-ink-secondary max-w-md">{error}</p>
        {onDownload && (
          <button
            type="button"
            onClick={onDownload}
            className="px-3.5 py-2 rounded-lg border border-line text-xs font-medium text-ink hover:bg-surface-hover transition-colors"
          >
            Descargar archivo
          </button>
        )}
      </div>
    );
  }

  if (!pdfDoc) {
    return (
      <div className="h-[260px] flex items-center justify-center bg-canvas border border-line rounded-lg text-xs text-ink-muted">
        Sin contenido PDF para mostrar.
      </div>
    );
  }

  return (
    <div className="bg-canvas border border-line rounded-lg overflow-hidden flex flex-col">
      {/* Toolbar */}
      <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-line bg-surface shrink-0">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={pageNum <= 1}
            onClick={() => setPageNum((p) => Math.max(1, p - 1))}
            className="p-1.5 rounded-md text-ink-secondary hover:text-ink hover:bg-surface-hover disabled:opacity-35 transition-colors"
            aria-label="Página anterior"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="font-mono text-xs text-ink-secondary tabular-nums px-1.5">
            Página {pageNum} / {numPages}
          </span>
          <button
            type="button"
            disabled={pageNum >= numPages}
            onClick={() => setPageNum((p) => Math.min(numPages, p + 1))}
            className="p-1.5 rounded-md text-ink-secondary hover:text-ink hover:bg-surface-hover disabled:opacity-35 transition-colors"
            aria-label="Página siguiente"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setScale((s) => Math.max(0.65, +(s - 0.15).toFixed(2)))}
            className="p-1.5 rounded-md text-ink-secondary hover:text-ink hover:bg-surface-hover transition-colors"
            aria-label="Reducir zoom"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <span className="font-mono text-xs text-ink-muted tabular-nums w-12 text-center">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setScale((s) => Math.min(2.2, +(s + 0.15).toFixed(2)))}
            className="p-1.5 rounded-md text-ink-secondary hover:text-ink hover:bg-surface-hover transition-colors"
            aria-label="Aumentar zoom"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Full-page canvas stage (scrolls cleanly with the dialog) */}
      <div className="p-4 sm:p-6 overflow-x-auto flex justify-center bg-canvas">
        <div
          className={`transition-opacity duration-200 ${rendering ? 'opacity-65' : 'opacity-100'}`}
        >
          <canvas
            ref={canvasRef}
            className="rounded shadow-lg shadow-black/25 bg-white block max-w-none"
          />
        </div>
      </div>
    </div>
  );
}

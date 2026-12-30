import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  PhoneOff,
  Mic,
  MicOff,
  X,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  Loader2,
  Upload,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { Select } from './Select';
import type { Communication, NotifyFn } from '../types';

export interface ActiveCallTarget {
  clientId: number;
  clientName: string;
  phone: string;
  matterId?: number | null;
  matterCode?: string | null;
  triggerKey: number;
}

interface FloatingCallDialerProps {
  target: ActiveCallTarget | null;
  onClose: () => void;
  onCallSaved: (comm: Communication, openTranscript?: boolean) => void;
  onNotify: NotifyFn;
}

const OUTCOME_OPTIONS = [
  { value: 'Conectada', label: 'Conectada' },
  { value: 'No contesta', label: 'No contesta' },
  { value: 'Buzón de voz', label: 'Buzón de voz' },
  { value: 'Seguimiento', label: 'Seguimiento' },
] as const;

export function triggerTelDialer(phone: string) {
  const clean = phone.replace(/[^\d+]/g, '');
  if (!clean) return;
  try {
    const a = document.createElement('a');
    a.href = `tel:${clean}`;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } catch {
    // Graceful no-op if OS/browser blocks tel: protocol
  }
}

export function triggerMailtoComposer(email: string, subject = '', body = '') {
  const clean = email.trim();
  if (!clean) return;
  try {
    const qs = new URLSearchParams();
    if (subject.trim()) qs.set('subject', subject.trim());
    if (body.trim()) qs.set('body', body.trim());
    const query = qs.toString();
    const a = document.createElement('a');
    a.href = `mailto:${encodeURIComponent(clean)}${query ? `?${query}` : ''}`;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } catch {
    // Graceful no-op if browser blocks mailto: protocol
  }
}

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds || 0));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function getBestAudioMime(): string {
  if (typeof MediaRecorder === 'undefined') return 'audio/webm';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

function mimeToExt(mime: string): string {
  const base = mime.split(';')[0].trim().toLowerCase();
  if (base === 'audio/mp4' || base === 'audio/m4a') return 'm4a';
  if (base === 'audio/ogg') return 'ogg';
  if (base === 'audio/wav') return 'wav';
  if (base === 'audio/mpeg') return 'mp3';
  return 'webm';
}

export function FloatingCallDialer({
  target,
  onClose,
  onCallSaved,
  onNotify,
}: FloatingCallDialerProps) {
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [isRecording, setIsRecording] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [micNote, setMicNote] = useState<string | null>(null);
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [notes, setNotes] = useState('');
  const [outcome, setOutcome] = useState('Conectada');
  const [saving, setSaving] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recorderMimeRef = useRef<string>('audio/webm');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeKeyRef = useRef<number | null>(null);

  const cleanupHardware = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore stop error
      }
    }
    mediaRecorderRef.current = null;
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setIsRecording(false);
  }, []);

  const drawWaveform = useCallback((analyser: AnalyserNode) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const bufferLength = analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);

    const render = () => {
      analyser.getByteFrequencyData(dataArray);
      const { width, height } = canvas;
      ctx.clearRect(0, 0, width, height);

      const bars = 26;
      const gap = 3;
      const barWidth = Math.max(2, (width - gap * (bars - 1)) / bars);
      const step = Math.max(1, Math.floor(bufferLength / bars));

      const styles = getComputedStyle(document.documentElement);
      ctx.fillStyle = styles.getPropertyValue('--lh-accent').trim() || '#C8A45D';

      for (let i = 0; i < bars; i++) {
        const value = dataArray[i * step] || 0;
        const normalized = Math.max(0.12, value / 255);
        const barHeight = normalized * (height - 4);
        const x = i * (barWidth + gap);
        const y = (height - barHeight) / 2;
        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barHeight, 2);
        ctx.fill();
      }

      rafRef.current = requestAnimationFrame(render);
    };

    rafRef.current = requestAnimationFrame(render);
  }, []);

  // Start timer + microphone automatically whenever a new call target arrives
  useEffect(() => {
    if (!target) {
      cleanupHardware();
      activeKeyRef.current = null;
      return;
    }

    if (activeKeyRef.current === target.triggerKey) return;
    activeKeyRef.current = target.triggerKey;

    cleanupHardware();
    setElapsedSeconds(0);
    setIsMuted(false);
    setMicNote(null);
    setUploadedFile(null);
    setShowDetails(false);
    setNotes('');
    setOutcome('Conectada');
    setSaving(false);
    chunksRef.current = [];

    // Start live call timer immediately on click
    timerRef.current = window.setInterval(() => {
      setElapsedSeconds((s) => s + 1);
    }, 1000);

    let cancelled = false;

    const startMic = async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        if (!cancelled) {
          setMicNote('Sin grabación automática en este navegador');
        }
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        mediaStreamRef.current = stream;

        const preferredMime = getBestAudioMime();
        const recorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime })
          : new MediaRecorder(stream);

        recorderMimeRef.current = recorder.mimeType || preferredMime || 'audio/webm';
        chunksRef.current = [];

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            chunksRef.current.push(ev.data);
          }
        };

        mediaRecorderRef.current = recorder;
        recorder.start(250);
        setIsRecording(true);

        try {
          const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
          if (AudioCtx) {
            const audioCtx = new AudioCtx();
            const source = audioCtx.createMediaStreamSource(stream);
            const analyser = audioCtx.createAnalyser();
            analyser.fftSize = 128;
            analyser.smoothingTimeConstant = 0.78;
            source.connect(analyser);
            audioCtxRef.current = audioCtx;
            window.requestAnimationFrame(() => drawWaveform(analyser));
          }
        } catch {
          // waveform is progressive enhancement
        }
      } catch {
        if (!cancelled) {
          setMicNote('Micrófono sin permiso · se guardará sin audio o puedes subirlo');
        }
      }
    };

    startMic();

    return () => {
      cancelled = true;
    };
  }, [target, cleanupHardware, drawWaveform]);

  useEffect(() => {
    return () => cleanupHardware();
  }, [cleanupHardware]);

  const toggleMute = () => {
    const stream = mediaStreamRef.current;
    if (!stream) return;
    const nextMuted = !isMuted;
    stream.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted;
    });
    setIsMuted(nextMuted);
  };

  const stopAndCollectBlob = (): Promise<Blob | null> => {
    return new Promise((resolve) => {
      const recorder = mediaRecorderRef.current;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }

      const finishTracks = () => {
        if (mediaStreamRef.current) {
          mediaStreamRef.current.getTracks().forEach((t) => t.stop());
          mediaStreamRef.current = null;
        }
        if (audioCtxRef.current) {
          audioCtxRef.current.close().catch(() => {});
          audioCtxRef.current = null;
        }
        mediaRecorderRef.current = null;
        setIsRecording(false);
      };

      if (!recorder || recorder.state === 'inactive') {
        finishTracks();
        if (chunksRef.current.length > 0) {
          const blob = new Blob(chunksRef.current, { type: recorderMimeRef.current });
          resolve(blob.size > 0 ? blob : null);
        } else {
          resolve(null);
        }
        return;
      }

      const originalStop = recorder.onstop;
      recorder.onstop = (ev) => {
        if (typeof originalStop === 'function') originalStop.call(recorder, ev);
        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || recorderMimeRef.current || 'audio/webm',
        });
        finishTracks();
        resolve(blob.size > 0 ? blob : null);
      };

      try {
        recorder.stop();
      } catch {
        finishTracks();
        resolve(null);
      }
    });
  };

  const handleHangUpAndSave = async () => {
    if (!target || saving) return;
    setSaving(true);
    const callDuration = elapsedSeconds;
    const activeTarget = target;
    const activeNotes = notes.trim();
    const activeOutcome = outcome;
    const activeUploaded = uploadedFile;

    try {
      const recordedBlob = await stopAndCollectBlob();
      const autoSubject = `Llamada con ${activeTarget.clientName}`;
      let created: Communication;

      if (activeUploaded || recordedBlob) {
        const fd = new FormData();
        fd.append('client_id', String(activeTarget.clientId));
        if (activeTarget.matterId) fd.append('matter_id', String(activeTarget.matterId));
        fd.append('direction', 'outbound');
        fd.append('subject', autoSubject);
        fd.append('body', activeNotes);
        fd.append('phone_or_email', activeTarget.phone || '');
        fd.append('duration_seconds', String(callDuration));
        fd.append('outcome', activeOutcome);

        if (activeUploaded) {
          fd.append('audio', activeUploaded, activeUploaded.name);
        } else if (recordedBlob) {
          const ext = mimeToExt(recordedBlob.type || 'audio/webm');
          fd.append('audio', recordedBlob, `llamada-${Date.now()}.${ext}`);
        }

        const res = await apiRequest<{ communication: Communication }>(
          '/api/communications/call-recording',
          { method: 'POST', body: fd },
        );
        created = res.communication;
      } else {
        const res = await apiRequest<{ communication: Communication }>('/api/communications', {
          method: 'POST',
          body: JSON.stringify({
            client_id: activeTarget.clientId,
            matter_id: activeTarget.matterId ?? null,
            channel: 'call',
            direction: 'outbound',
            subject: autoSubject,
            body: activeNotes,
            phone_or_email: activeTarget.phone || '',
            duration_seconds: callDuration,
            outcome: activeOutcome,
          }),
        });
        created = res.communication;
      }

      onCallSaved(created, false);
      onClose();

      if (created.has_audio) {
        onNotify('info', 'Llamada guardada · Transcribiendo con IA...', activeTarget.clientName, {
          clientId: created.client_id,
          label: 'Ver ficha',
        });

        // Background AI transcription & summary without blocking the UI
        apiRequest<{ communication: Communication }>(
          `/api/communications/${created.id}/transcribe`,
          { method: 'POST' },
        )
          .then((tRes) => {
            onCallSaved(tRes.communication, true);
            onNotify('ok', 'Transcripción y resumen listos', activeTarget.clientName, {
              clientId: tRes.communication.client_id,
              label: 'Ver llamada',
            });
          })
          .catch((tErr: any) => {
            onNotify(
              'warn',
              'Audio guardado sin transcripción',
              tErr?.message || 'Puedes transcribirlo desde la llamada.',
              { clientId: created.client_id, label: 'Ver llamada' },
            );
          });
      } else {
        onNotify('ok', 'Llamada registrada', `${activeTarget.clientName} · ${formatDuration(callDuration)}`, {
          clientId: created.client_id,
          label: 'Ver ficha',
        });
      }
    } catch (err: any) {
      onNotify('danger', 'No se pudo guardar la llamada', err?.message);
      setSaving(false);
    }
  };

  const handleDiscard = () => {
    cleanupHardware();
    onClose();
  };

  if (!target) return null;

  const cleanPhone = target.phone.replace(/[^\d+]/g, '');

  return createPortal(
    <aside
      aria-label="Llamada en curso"
      className="animate-toast-in fixed bottom-5 right-5 z-[60] w-[340px] max-w-[calc(100vw-2rem)] rounded-2xl bg-surface-elevated border border-line-strong shadow-2xl shadow-black/40 p-4 space-y-3 no-print"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[11px] font-medium">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                saving
                  ? 'bg-accent animate-pulse'
                  : isRecording
                    ? 'bg-status-danger animate-pulse'
                    : 'bg-status-ok'
              }`}
            />
            <span className="text-ink-secondary truncate">
              {saving
                ? 'Guardando llamada...'
                : isRecording
                  ? isMuted
                    ? 'Micrófono silenciado'
                    : 'Grabando llamada'
                  : 'Llamada en curso'}
            </span>
          </div>
          <p className="text-sm font-semibold text-ink truncate mt-0.5">{target.clientName}</p>
          <p className="text-[11px] font-mono text-ink-muted truncate">
            {target.phone || 'Sin teléfono'}
            {target.matterCode ? ` · ${target.matterCode}` : ''}
          </p>
        </div>

        <button
          type="button"
          onClick={handleDiscard}
          disabled={saving}
          className="p-1 rounded-lg text-ink-muted hover:text-ink hover:bg-surface-hover transition-colors shrink-0 disabled:opacity-50"
          title="Descartar sin guardar"
          aria-label="Descartar llamada"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Live waveform & timer */}
      <div className="flex items-center justify-between gap-3 rounded-xl bg-canvas border border-line px-3 py-2">
        {isRecording ? (
          <canvas ref={canvasRef} width={180} height={26} className="w-full h-6 min-w-0" />
        ) : (
          <p className="text-[11px] text-ink-muted truncate flex-1">
            {uploadedFile
              ? `Audio: ${uploadedFile.name}`
              : micNote || 'Listo para registrar al colgar'}
          </p>
        )}
        <span className="font-mono text-sm font-semibold text-ink tabular-nums shrink-0">
          {formatDuration(elapsedSeconds)}
        </span>
      </div>

      {/* Quick utility strip */}
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5">
          {isRecording && (
            <button
              type="button"
              onClick={toggleMute}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                isMuted
                  ? 'border-status-warn/50 text-status-warn bg-status-warn/10'
                  : 'border-line text-ink-secondary hover:text-ink hover:bg-surface-hover'
              }`}
              title={isMuted ? 'Activar micrófono' : 'Silenciar micrófono'}
            >
              {isMuted ? <MicOff className="w-3 h-3" /> : <Mic className="w-3 h-3" />}
              {isMuted ? 'Silenciado' : 'Micro'}
            </button>
          )}

          {cleanPhone && (
            <a
              href={`tel:${cleanPhone}`}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-line text-[11px] font-medium text-ink-secondary hover:text-ink hover:bg-surface-hover transition-colors"
              title="Volver a abrir el marcador del PC"
            >
              <ExternalLink className="w-3 h-3 text-accent" /> PC
            </a>
          )}

          {!isRecording && (
            <>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-line text-[11px] font-medium text-ink-secondary hover:text-ink hover:bg-surface-hover transition-colors"
              >
                <Upload className="w-3 h-3" /> Audio
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="audio/*,.webm,.wav,.mp3,.m4a,.ogg,.mp4"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) setUploadedFile(file);
                }}
                className="hidden"
              />
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => setShowDetails((v) => !v)}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted hover:text-ink transition-colors"
        >
          Nota
          {showDetails ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
        </button>
      </div>

      {/* Optional compact note & outcome drawer (collapsed by default) */}
      {showDetails && (
        <div className="space-y-2 pt-1 border-t border-line/70">
          <Select
            value={outcome}
            onChange={setOutcome}
            options={OUTCOME_OPTIONS}
            size="sm"
            ariaLabel="Resultado"
          />
          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Nota rápida opcional..."
            className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
          />
        </div>
      )}

      {/* Primary single action */}
      <button
        type="button"
        onClick={handleHangUpAndSave}
        disabled={saving}
        className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-status-danger text-white text-xs font-semibold hover:opacity-90 transition-opacity disabled:opacity-60"
      >
        {saving ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : (
          <PhoneOff className="w-3.5 h-3.5" />
        )}
        {saving ? 'Guardando...' : 'Colgar y guardar'}
      </button>
    </aside>,
    document.body,
  );
}

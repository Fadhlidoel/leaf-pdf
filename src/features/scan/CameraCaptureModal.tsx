import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Camera,
  CheckCircle2,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import { Button } from '../../components';
import {
  captureVideoFrameAsJpeg,
  type ScanImageQualityReport,
} from '../../services/scan';

export interface CapturedCameraFrame {
  data: Uint8Array;
  width: number;
  height: number;
}

interface CameraCaptureModalProps {
  isOpen: boolean;
  capturedCountInSession: number;
  lastCaptureQuality: ScanImageQualityReport | null;
  onCaptureFrame: (frame: CapturedCameraFrame) => Promise<void>;
  onClose: () => void;
}

type CameraStatus =
  | { state: 'starting' }
  | { state: 'ready'; width: number; height: number }
  | { state: 'error'; message: string };

interface CameraDeviceOption {
  deviceId: string;
  label: string;
}

function describeCameraError(error: unknown): string {
  if (error instanceof DOMException) {
    switch (error.name) {
      case 'NotAllowedError':
      case 'PermissionDeniedError':
        return 'Izin kamera ditolak peramban. Aktifkan izin kamera di pengaturan situs atau gunakan Impor Foto.';
      case 'NotFoundError':
      case 'DevicesNotFoundError':
        return 'Perangkat kamera tidak ditemukan. Pastikan kamera terpasang atau gunakan Impor Foto.';
      case 'NotReadableError':
      case 'TrackStartError':
        return 'Kamera sedang digunakan aplikasi lain. Tutup aplikasi tersebut lalu coba lagi.';
      case 'OverconstrainedError':
        return 'Resolusi kamera tidak didukung. Coba ganti kamera lain atau gunakan Impor Foto.';
      default:
        break;
    }
  }
  return 'Gagal mengakses kamera peramban. Pastikan akses berjalan di HTTPS/localhost atau gunakan Impor Foto.';
}

export function CameraCaptureModal({
  isOpen,
  capturedCountInSession,
  lastCaptureQuality,
  onCaptureFrame,
  onClose,
}: CameraCaptureModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const [status, setStatus] = useState<CameraStatus>({ state: 'starting' });
  const [devices, setDevices] = useState<CameraDeviceOption[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  const stopActiveStream = useCallback(() => {
    const active = streamRef.current;
    if (active) {
      for (const track of active.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButtonRef.current?.focus();

    return () => {
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      stopActiveStream();
      return;
    }

    let isCancelled = false;

    async function startCamera() {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        if (!isCancelled) {
          setStatus({
            state: 'error',
            message:
              'Peramban atau konteks halaman ini tidak mendukung akses kamera. Gunakan tombol Pilih Foto.',
          });
        }
        return;
      }

      stopActiveStream();

      const videoConstraints: MediaTrackConstraints = selectedDeviceId
        ? {
            deviceId: { exact: selectedDeviceId },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          }
        : {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          };

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });

        if (isCancelled) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }

        streamRef.current = stream;

        // Enumerate video devices after permission is granted so labels are populated
        if (typeof navigator.mediaDevices.enumerateDevices === 'function') {
          try {
            const allDevices = await navigator.mediaDevices.enumerateDevices();
            const videoInputs = allDevices
              .filter((d) => d.kind === 'videoinput')
              .map((d, index) => ({
                deviceId: d.deviceId,
                label: d.label || `Kamera ${index + 1}`,
              }));
            if (!isCancelled) {
              setDevices(videoInputs);
            }
          } catch {
            // Optional device list failure should not break active stream
          }
        }

        const video = videoRef.current;
        if (!video) return;

        video.srcObject = stream;
        await video.play();

        if (!isCancelled) {
          setStatus({
            state: 'ready',
            width: video.videoWidth || 1280,
            height: video.videoHeight || 720,
          });
        }
      } catch (error) {
        if (!isCancelled) {
          setStatus({
            state: 'error',
            message: describeCameraError(error),
          });
        }
      }
    }

    void startCamera();

    return () => {
      isCancelled = true;
      stopActiveStream();
    };
  }, [isOpen, retryToken, selectedDeviceId, stopActiveStream]);

  const handleCapture = useCallback(async () => {
    const video = videoRef.current;
    if (!video || status.state !== 'ready' || isCapturing) return;

    setCaptureError(null);
    setIsCapturing(true);
    try {
      const frame = await captureVideoFrameAsJpeg(video, 0.92);
      await onCaptureFrame(frame);
    } catch (error) {
      setCaptureError(
        error instanceof Error ? error.message : 'Gagal mengambil gambar dari kamera.',
      );
    } finally {
      setIsCapturing(false);
    }
  }, [isCapturing, onCaptureFrame, status.state]);

  const handleSwitchCamera = useCallback(() => {
    if (devices.length < 2) return;
    const currentIndex = devices.findIndex((d) => d.deviceId === selectedDeviceId);
    const nextDevice = devices[(currentIndex + 1) % devices.length];
    if (nextDevice) {
      setStatus({ state: 'starting' });
      setSelectedDeviceId(nextDevice.deviceId);
    }
  }, [devices, selectedDeviceId]);

  useEffect(() => {
    if (!isOpen) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !isCapturing) {
        event.preventDefault();
        onClose();
      } else if (event.key === 'Tab' && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusables.length === 0) {
          event.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (event.shiftKey) {
          if (active === first || !dialogRef.current.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (active === last || !dialogRef.current.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      } else if (
        event.key === ' ' &&
        status.state === 'ready' &&
        !isCapturing &&
        !(event.target instanceof HTMLButtonElement)
      ) {
        event.preventDefault();
        void handleCapture();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleCapture, isCapturing, isOpen, onClose, status.state]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onClick={() => {
        if (!isCapturing) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="camera-capture-modal-title"
        onClick={(event) => event.stopPropagation()}
        className="flex w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-border bg-surface-elevated shadow-floating"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3.5">
          <div className="min-w-0">
            <h2
              id="camera-capture-modal-title"
              className="text-base font-semibold tracking-tight text-text"
            >
              Tangkap Foto Dokumen
            </h2>
            <p className="text-xs text-text-secondary">
              {status.state === 'ready'
                ? `Resolusi sensor ${status.width}×${status.height} px · ${capturedCountInSession} foto ditangkap sesi ini`
                : 'Posisikan 4 sudut dokumen di dalam bingkai dengan pencahayaan merata'}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {devices.length > 1 && (
              <button
                type="button"
                disabled={isCapturing}
                onClick={handleSwitchCamera}
                aria-label="Ganti kamera"
                title="Ganti kamera"
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border-control bg-surface px-2.5 text-xs font-medium text-text-secondary transition-colors hover:bg-base hover:text-text disabled:opacity-45"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Ganti Kamera</span>
              </button>
            )}
            <button
              ref={closeButtonRef}
              type="button"
              disabled={isCapturing}
              onClick={onClose}
              aria-label="Tutup kamera"
              className="inline-flex h-9 w-9 items-center justify-center rounded-md text-text-secondary transition-colors hover:bg-surface hover:text-text disabled:opacity-45"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Viewport */}
        <div className="relative aspect-[4/3] w-full overflow-hidden bg-base">
          <video
            ref={videoRef}
            playsInline
            muted
            className={`h-full w-full object-contain ${status.state === 'ready' ? 'opacity-100' : 'opacity-0'}`}
          />

          {/* Subtle Document Framing Corner Guides */}
          {status.state === 'ready' && (
            <div aria-hidden="true" className="pointer-events-none absolute inset-6 sm:inset-8">
              <div className="absolute top-0 left-0 h-7 w-7 border-t-2 border-l-2 border-accent" />
              <div className="absolute top-0 right-0 h-7 w-7 border-t-2 border-r-2 border-accent" />
              <div className="absolute bottom-0 left-0 h-7 w-7 border-b-2 border-l-2 border-accent" />
              <div className="absolute right-0 bottom-0 h-7 w-7 border-r-2 border-b-2 border-accent" />
              <div className="absolute right-0 bottom-2 left-0 flex justify-center">
                <span className="rounded-md bg-base/80 px-2.5 py-1 text-xs text-text">
                  Sejajarkan 4 sudut dokumen di dalam panduan
                </span>
              </div>
            </div>
          )}

          {status.state === 'starting' && (
            <div
              role="status"
              className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 p-6 text-center text-sm text-text-secondary"
            >
              <Loader2 className="h-6 w-6 animate-spin text-accent" aria-hidden="true" />
              <span>Membuka kamera perangkat...</span>
            </div>
          )}

          {status.state === 'error' && (
            <div
              role="alert"
              className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center"
            >
              <AlertCircle className="h-7 w-7 text-error" aria-hidden="true" />
              <p className="max-w-md text-sm text-text">{status.message}</p>
              <Button
                variant="secondary"
                onClick={() => {
                  setStatus({ state: 'starting' });
                  setRetryToken((token) => token + 1);
                }}
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                <span>Coba Lagi</span>
              </Button>
            </div>
          )}
        </div>

        {/* Last Capture Quality Feedback + Controls */}
        <div className="space-y-3 border-t border-border px-5 py-4">
          {captureError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-error/40 bg-error/10 px-3 py-2 text-xs text-error"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{captureError}</span>
            </div>
          )}

          {lastCaptureQuality && capturedCountInSession > 0 && (
            <div
              role="status"
              className={`flex items-start gap-2 rounded-md border px-3 py-2 text-xs ${
                lastCaptureQuality.status === 'ready'
                  ? 'border-accent/40 bg-accent/10 text-text'
                  : 'border-error/40 bg-error/10 text-error'
              }`}
            >
              {lastCaptureQuality.status === 'ready' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <div className="min-w-0 flex-1">
                {lastCaptureQuality.status === 'ready' ? (
                  <span>
                    Foto terakhir siap dipindai (
                    <span className="font-mono-tabular">
                      {lastCaptureQuality.width}×{lastCaptureQuality.height} px
                    </span>
                    ). Lanjutkan halaman berikutnya atau klik Selesai.
                  </span>
                ) : (
                  <span>
                    Foto terakhir masuk dengan catatan:{' '}
                    {lastCaptureQuality.warnings.map((w) => w.label).join(', ')}. Anda dapat
                    memotret ulang atau tetap menggunakannya.
                  </span>
                )}
              </div>
            </div>
          )}

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
            <Button variant="secondary" disabled={isCapturing} onClick={onClose}>
              {capturedCountInSession > 0 ? `Selesai (${capturedCountInSession} foto)` : 'Tutup'}
            </Button>

            <Button
              variant="primary"
              disabled={status.state !== 'ready' || isCapturing}
              onClick={() => void handleCapture()}
            >
              {isCapturing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Menangkap...</span>
                </>
              ) : (
                <>
                  <Camera className="h-4 w-4" aria-hidden="true" />
                  <span>Ambil Foto</span>
                </>
              )}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

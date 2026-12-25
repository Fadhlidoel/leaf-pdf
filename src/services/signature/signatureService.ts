export type SignatureSourceKind = 'draw' | 'upload' | 'type';

export type SignatureStyleId =
  | 'classic-script'
  | 'elegant-serif'
  | 'calligraphy'
  | 'modern-italic';

export interface SignatureStylePreset {
  id: SignatureStyleId;
  label: string;
  fontFamily: string;
  fontStyle: 'normal' | 'italic';
  fontWeight: string;
  letterSpacing: string;
}

export const SIGNATURE_STYLE_PRESETS: SignatureStylePreset[] = [
  {
    id: 'classic-script',
    label: 'Klasik Halus',
    fontFamily:
      '"Segoe Script", "Brush Script MT", "Snell Roundhand", "Apple Chancery", "URW Chancery L", cursive',
    fontStyle: 'normal',
    fontWeight: '400',
    letterSpacing: '0px',
  },
  {
    id: 'elegant-serif',
    label: 'Elegan Miring',
    fontFamily: '"Palatino Linotype", "Book Antiqua", Georgia, "Times New Roman", serif',
    fontStyle: 'italic',
    fontWeight: '400',
    letterSpacing: '0.5px',
  },
  {
    id: 'calligraphy',
    label: 'Kaligrafi',
    fontFamily:
      '"Lucida Handwriting", "Edwardian Script ITC", "Kunstler Script", "Zapfino", Georgia, cursive',
    fontStyle: 'italic',
    fontWeight: '400',
    letterSpacing: '0px',
  },
  {
    id: 'modern-italic',
    label: 'Modern Bersih',
    fontFamily: '"Segoe UI", "Helvetica Neue", Arial, sans-serif',
    fontStyle: 'italic',
    fontWeight: '300',
    letterSpacing: '1px',
  },
];

export const SIGNATURE_INK_COLORS = [
  { hex: '#111315', label: 'Hitam' },
  { hex: '#1E3A8A', label: 'Biru Tua' },
  { hex: '#1D4ED8', label: 'Biru' },
  { hex: '#B91C1C', label: 'Merah' },
];

export interface SavedSignature {
  id: string;
  label: string;
  kind: SignatureSourceKind;
  /** Transparent PNG encoded as a base64 data URL */
  dataUrl: string;
  naturalWidth: number;
  naturalHeight: number;
  createdAt: number;
}

export interface RenderedSignaturePng {
  data: Uint8Array;
  dataUrl: string;
  naturalWidth: number;
  naturalHeight: number;
}

const STORAGE_KEY = 'leafpdf:signatures:v1';
const MAX_SAVED_SIGNATURES = 8;
const MAX_UPLOAD_DIMENSION = 2000;

function createSignatureId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `sig-${crypto.randomUUID()}`;
  }
  return `sig-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) {
    throw new Error('Format data tanda tangan tidak valid.');
  }
  const base64 = dataUrl.slice(commaIdx + 1);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function loadSavedSignatures(): SavedSignature[] {
  if (typeof window === 'undefined' || !window.localStorage) {
    return [];
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedSignature =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as SavedSignature).id === 'string' &&
        typeof (item as SavedSignature).label === 'string' &&
        typeof (item as SavedSignature).dataUrl === 'string' &&
        (item as SavedSignature).dataUrl.startsWith('data:image/png;base64,') &&
        typeof (item as SavedSignature).naturalWidth === 'number' &&
        (item as SavedSignature).naturalWidth > 0 &&
        typeof (item as SavedSignature).naturalHeight === 'number' &&
        (item as SavedSignature).naturalHeight > 0,
    );
  } catch {
    return [];
  }
}

function persistSignatures(list: SavedSignature[]): SavedSignature[] {
  if (typeof window === 'undefined' || !window.localStorage) {
    return list;
  }
  let candidate = list.slice(0, MAX_SAVED_SIGNATURES);
  while (candidate.length > 0) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(candidate));
      return candidate;
    } catch {
      // Drop oldest entry if storage quota is tight
      candidate = candidate.slice(0, -1);
    }
  }
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage cleanup error
  }
  return [];
}

export function saveSignatureToLocal(input: {
  label: string;
  kind: SignatureSourceKind;
  dataUrl: string;
  naturalWidth: number;
  naturalHeight: number;
}): { saved: SavedSignature; list: SavedSignature[] } {
  const existing = loadSavedSignatures();
  const saved: SavedSignature = {
    id: createSignatureId(),
    label: input.label.trim() || 'Tanda tangan',
    kind: input.kind,
    dataUrl: input.dataUrl,
    naturalWidth: input.naturalWidth,
    naturalHeight: input.naturalHeight,
    createdAt: Date.now(),
  };
  const next = persistSignatures([saved, ...existing]);
  return { saved, list: next };
}

export function deleteSavedSignature(id: string): SavedSignature[] {
  const existing = loadSavedSignatures();
  const next = existing.filter((item) => item.id !== id);
  return persistSignatures(next);
}

/**
 * Crops away transparent margins around non-empty pixels while keeping a clean padding.
 */
export function trimTransparentCanvas(
  sourceCanvas: HTMLCanvasElement,
  paddingPx = 16,
): HTMLCanvasElement | null {
  const { width, height } = sourceCanvas;
  if (width === 0 || height === 0) return null;

  const ctx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  const imageData = ctx.getImageData(0, 0, width, height);
  const pixels = imageData.data;

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      const alpha = pixels[rowOffset + x * 4 + 3];
      if (alpha > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return null;
  }

  const cropW = maxX - minX + 1;
  const cropH = maxY - minY + 1;
  const outCanvas = document.createElement('canvas');
  outCanvas.width = cropW + paddingPx * 2;
  outCanvas.height = cropH + paddingPx * 2;

  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return null;

  outCtx.drawImage(
    sourceCanvas,
    minX,
    minY,
    cropW,
    cropH,
    paddingPx,
    paddingPx,
    cropW,
    cropH,
  );

  return outCanvas;
}

/**
 * Removes near-white paper backgrounds with smooth alpha feathering so scanned/photo
 * signatures become crisp transparent PNGs.
 */
export function removeWhiteBackground(
  sourceCanvas: HTMLCanvasElement,
  threshold = 232,
): HTMLCanvasElement {
  const { width, height } = sourceCanvas;
  const outCanvas = document.createElement('canvas');
  outCanvas.width = width;
  outCanvas.height = height;

  const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
  if (!outCtx) return sourceCanvas;

  outCtx.drawImage(sourceCanvas, 0, 0);
  const imageData = outCtx.getImageData(0, 0, width, height);
  const data = imageData.data;
  const softStart = Math.max(0, threshold - 42);
  const range = Math.max(1, threshold - softStart);

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a === 0) continue;

    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const minChannel = Math.min(r, g, b);

    if (minChannel >= threshold) {
      data[i + 3] = 0;
    } else if (minChannel > softStart) {
      const factor = (threshold - minChannel) / range;
      data[i + 3] = Math.round(a * factor);
    }
  }

  outCtx.putImageData(imageData, 0, 0);
  return outCanvas;
}

export function exportCanvasToSignaturePng(
  sourceCanvas: HTMLCanvasElement,
  paddingPx = 18,
): RenderedSignaturePng | null {
  const cropped = trimTransparentCanvas(sourceCanvas, paddingPx);
  if (!cropped) return null;

  const dataUrl = cropped.toDataURL('image/png');
  return {
    data: dataUrlToUint8Array(dataUrl),
    dataUrl,
    naturalWidth: cropped.width,
    naturalHeight: cropped.height,
  };
}

export function renderTypedSignatureToPng(
  text: string,
  styleId: SignatureStyleId,
  color: string,
): RenderedSignaturePng | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const preset =
    SIGNATURE_STYLE_PRESETS.find((item) => item.id === styleId) ?? SIGNATURE_STYLE_PRESETS[0];

  const canvas = document.createElement('canvas');
  canvas.width = 1800;
  canvas.height = 520;

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const maxTextWidth = canvas.width - 160;
  let fontSize = 148;

  const buildFont = (size: number) =>
    `${preset.fontStyle} ${preset.fontWeight} ${size}px ${preset.fontFamily}`;

  ctx.font = buildFont(fontSize);
  const measured = ctx.measureText(trimmed).width;
  if (measured > maxTextWidth && measured > 0) {
    fontSize = Math.max(44, Math.floor(fontSize * (maxTextWidth / measured)));
  }

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = buildFont(fontSize);
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(trimmed, canvas.width / 2, canvas.height / 2);

  return exportCanvasToSignaturePng(canvas, 24);
}

function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Gagal membaca file gambar tanda tangan.'));
    img.src = url;
  });
}

export async function processUploadedSignatureImage(
  fileBytes: Uint8Array,
  mimeType: string,
  options: { removeWhiteBg?: boolean; trimTransparency?: boolean } = {},
): Promise<RenderedSignaturePng> {
  const copy = new Uint8Array(fileBytes.byteLength);
  copy.set(fileBytes);
  const blobUrl = URL.createObjectURL(new Blob([copy], { type: mimeType || 'image/png' }));

  try {
    const img = await loadImageElement(blobUrl);
    const srcW = img.naturalWidth || 1;
    const srcH = img.naturalHeight || 1;

    const longest = Math.max(srcW, srcH);
    const scale = longest > MAX_UPLOAD_DIMENSION ? MAX_UPLOAD_DIMENSION / longest : 1;
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Gagal menyiapkan kanvas pemrosesan gambar.');
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const processed = options.removeWhiteBg ? removeWhiteBackground(canvas) : canvas;
    const finalCanvas =
      options.trimTransparency !== false
        ? (trimTransparentCanvas(processed, 12) ?? processed)
        : processed;

    const dataUrl = finalCanvas.toDataURL('image/png');
    return {
      data: dataUrlToUint8Array(dataUrl),
      dataUrl,
      naturalWidth: finalCanvas.width,
      naturalHeight: finalCanvas.height,
    };
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

import type { SupportedImageFormat } from '../pdf';

export type ScanImageSource = 'upload' | 'camera';
export type ScanRotation = 0 | 90 | 180 | 270;

export interface NormalizedCornerPoint {
  /** Normalized horizontal coordinate in [0, 1]. */
  x: number;
  /** Normalized vertical coordinate in [0, 1]. */
  y: number;
}

/**
 * 4-point document corner quad used downstream by Perspective Warp (leafpdf-2uo.2).
 */
export interface ScanQuadPoints {
  topLeft: NormalizedCornerPoint;
  topRight: NormalizedCornerPoint;
  bottomRight: NormalizedCornerPoint;
  bottomLeft: NormalizedCornerPoint;
}

/**
 * Built-in document filter presets planned for Stage 3 (leafpdf-2uo.3).
 * Designed as an extensible string union / registry so additional presets
 * (e.g. adaptive OCR threshold, whiteboard, receipt) can be added cleanly.
 */
export type BuiltInScanFilterPresetId =
  | 'original'
  | 'grayscale'
  | 'bw-high-contrast'
  | 'enhanced'
  | 'thermal-receipt';

export type ScanFilterPresetId = BuiltInScanFilterPresetId | (string & {});

export interface ScanFilterPresetDefinition {
  id: ScanFilterPresetId;
  label: string;
  description: string;
  recommendedForOcr?: boolean;
}

export const BUILT_IN_SCAN_FILTER_PRESETS: readonly ScanFilterPresetDefinition[] = [
  {
    id: 'original',
    label: 'Asli',
    description: 'Pertahankan warna asli foto tanpa penyesuaian tambahan.',
  },
  {
    id: 'grayscale',
    label: 'Abu-abu',
    description: 'Ubah ke skala abu-abu bersih untuk mengurangi gangguan warna.',
  },
  {
    id: 'bw-high-contrast',
    label: 'Hitam & Putih',
    description: 'Kontras tinggi untuk dokumen teks agar latar kertas bersih.',
    recommendedForOcr: true,
  },
  {
    id: 'enhanced',
    label: 'Diperjelas',
    description: 'Tingkatkan kecerahan, ketajaman, dan keterbacaan sambil menjaga warna penting.',
    recommendedForOcr: true,
  },
  {
    id: 'thermal-receipt',
    label: 'Struk Termal',
    description:
      'Menajamkan cetakan tipis/pudar, meratakan lipatan, dan memutihkan kertas struk atau nota.',
    recommendedForOcr: true,
  },
];

export type ScanReadinessStatus = 'ready' | 'caution';

export type ScanQualityWarningCode =
  | 'low-resolution'
  | 'too-dark'
  | 'overexposed'
  | 'low-contrast'
  | 'possibly-blurry';

export interface ScanQualityWarning {
  code: ScanQualityWarningCode;
  label: string;
  detail: string;
}

export interface ScanImageQualityReport {
  status: ScanReadinessStatus;
  width: number;
  height: number;
  megapixels: number;
  /** Mean luminance on 0..255 scale. */
  meanBrightness: number;
  /** Luminance standard deviation on 0..128 scale. */
  contrastStdDev: number;
  /** Normalized Laplacian-like edge sharpness score (higher = crisper text/edges). */
  sharpnessScore: number;
  warnings: ScanQualityWarning[];
}

export interface ScanPageItem {
  id: string;
  name: string;
  source: ScanImageSource;
  format: SupportedImageFormat;
  data: Uint8Array;
  size: number;
  width: number;
  height: number;
  previewUrl: string;
  rotation: ScanRotation;
  quad: ScanQuadPoints;
  /** Non-destructive rectified output produced by Stage 2 (4-Point Perspective Warp). */
  croppedData?: Uint8Array;
  croppedPreviewUrl?: string;
  croppedWidth?: number;
  croppedHeight?: number;
  croppedSize?: number;
  isCropped: boolean;
  filterPresetId: ScanFilterPresetId;
  quality: ScanImageQualityReport;
  capturedAt: number;
}

export function createDefaultScanQuad(): ScanQuadPoints {
  return {
    topLeft: { x: 0, y: 0 },
    topRight: { x: 1, y: 0 },
    bottomRight: { x: 1, y: 1 },
    bottomLeft: { x: 0, y: 1 },
  };
}

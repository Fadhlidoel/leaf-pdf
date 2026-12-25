import type { SupportedImageFormat } from '../../services/pdf';

export type ConvertDirection = 'image-to-pdf' | 'pdf-to-image' | 'pdf-office';

export interface ImageQueueItem {
  id: string;
  name: string;
  size: number;
  format: SupportedImageFormat;
  width: number;
  height: number;
  previewUrl: string;
  data: Uint8Array;
}

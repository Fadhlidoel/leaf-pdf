export interface MergeQueueItem {
  id: string;
  name: string;
  size: number;
  numPages: number;
  title?: string;
  data: Uint8Array;
}

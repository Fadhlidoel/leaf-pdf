export interface PdfDocumentInfo {
  numPages: number;
  title?: string;
}

export interface PdfSmokeResult extends PdfDocumentInfo {
  byteLength: number;
  workerSrc: string;
}

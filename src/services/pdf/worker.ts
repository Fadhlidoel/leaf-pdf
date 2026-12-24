import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

// Bundle the pdf.js worker locally via Vite so Leaf PDF stays 100% offline.
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorkerUrl;

export const PDF_WORKER_SRC = pdfjsWorkerUrl;
export { pdfjsLib };

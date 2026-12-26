import { hasPdfSignature } from './validate.ts';
import type {
  QpdfWorkerErrorResponse,
  QpdfWorkerRequest,
  QpdfWorkerResponse,
} from './qpdf.worker.ts';

export interface PdfEncryptionPermissions {
  allowPrinting: boolean;
  allowCopying: boolean;
  allowModifying: boolean;
}

export interface ProtectPdfOptions {
  userPassword: string;
  ownerPassword?: string;
  permissions?: Partial<PdfEncryptionPermissions>;
}

export interface ProtectPdfResult {
  data: Uint8Array;
  suggestedFileName: string;
}

export interface UnlockPdfResult {
  data: Uint8Array;
  suggestedFileName: string;
}

export class PdfPasswordError extends Error {
  readonly code: 'PASSWORD_REQUIRED' | 'INVALID_PASSWORD';

  constructor(code: 'PASSWORD_REQUIRED' | 'INVALID_PASSWORD', message: string) {
    super(message);
    this.name = 'PdfPasswordError';
    this.code = code;
  }
}

export interface PdfSecurityBackend {
  encrypt(input: Uint8Array, options: ProtectPdfOptions): Promise<Uint8Array>;
  decrypt(input: Uint8Array, password: string): Promise<Uint8Array>;
}

interface RawQpdfInstance {
  callMain: (args: string[]) => number;
  FS: {
    writeFile: (path: string, data: Uint8Array) => void;
    readFile: (path: string) => Uint8Array;
    unlink: (path: string) => void;
  };
}

type RawQpdfFactory = (options?: {
  noInitialRun?: boolean;
  locateFile?: (path: string) => string;
  print?: (text: string) => void;
  printErr?: (text: string) => void;
}) => Promise<RawQpdfInstance>;

const DEFAULT_PERMISSIONS: PdfEncryptionPermissions = {
  allowPrinting: true,
  allowCopying: true,
  allowModifying: false,
};

async function runQpdfInWorker(
  input: Uint8Array,
  args: string[],
): Promise<{ exitCode: number; output: Uint8Array | null; stderr: string[] }> {
  const worker = new Worker(new URL('./qpdf.worker.ts', import.meta.url), {
    type: 'module',
  });

  const copy = new Uint8Array(input.byteLength);
  copy.set(input);

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      worker.terminate();
    };

    worker.onmessage = (
      event: MessageEvent<QpdfWorkerResponse | QpdfWorkerErrorResponse>,
    ) => {
      cleanup();
      const payload = event.data;
      if (!payload.ok) {
        reject(new Error(payload.error));
        return;
      }
      resolve({
        exitCode: payload.exitCode,
        output: payload.output ? new Uint8Array(payload.output) : null,
        stderr: payload.stderr,
      });
    };

    worker.onerror = (event) => {
      cleanup();
      reject(new Error(event.message || 'Gagal menjalankan mesin keamanan PDF.'));
    };

    const request: QpdfWorkerRequest = {
      input: copy.buffer,
      args,
    };
    worker.postMessage(request, [copy.buffer]);
  });
}

async function runQpdfInProcess(
  input: Uint8Array,
  args: string[],
): Promise<{ exitCode: number; output: Uint8Array | null; stderr: string[] }> {
  const stderr: string[] = [];
  const [{ default: createQpdfModule }, { default: qpdfWasmUrl }] = await Promise.all([
    import('@neslinesli93/qpdf-wasm'),
    import('@neslinesli93/qpdf-wasm/dist/qpdf.wasm?url'),
  ]);
  const factory = createQpdfModule as unknown as RawQpdfFactory;

  const instance = await factory({
    noInitialRun: true,
    locateFile: () => qpdfWasmUrl,
    print: () => {
      // Silence stdout noise
    },
    printErr: (line) => {
      stderr.push(String(line));
    },
  });

  const inPath = '/input.pdf';
  const outPath = '/output.pdf';
  const copy = new Uint8Array(input.byteLength);
  copy.set(input);

  instance.FS.writeFile(inPath, copy);

  let exitCode: number;
  try {
    exitCode = instance.callMain(args);
  } catch (error) {
    if (error && typeof error === 'object' && 'status' in error && typeof error.status === 'number') {
      exitCode = error.status;
    } else {
      throw error;
    }
  }

  let output: Uint8Array | null = null;
  if (exitCode === 0) {
    try {
      const rawOut = instance.FS.readFile(outPath);
      output = new Uint8Array(rawOut.byteLength);
      output.set(rawOut);
    } catch {
      output = null;
    }
  }

  try {
    instance.FS.unlink(inPath);
  } catch {
    // Ignore cleanup errors
  }
  try {
    instance.FS.unlink(outPath);
  } catch {
    // Ignore cleanup errors
  }

  return { exitCode, output, stderr };
}

async function runQpdfCommand(
  input: Uint8Array,
  args: string[],
): Promise<{ exitCode: number; output: Uint8Array | null; stderr: string[] }> {
  if (typeof Worker !== 'undefined') {
    return runQpdfInWorker(input, args);
  }
  return runQpdfInProcess(input, args);
}

/**
 * Default browser/offline PDF security backend powered by qpdf compiled to WebAssembly.
 * Decoupled behind PdfSecurityBackend so desktop builds can optionally swap in native qpdf CLI.
 */
const qpdfWasmBackend: PdfSecurityBackend = {
  async encrypt(input: Uint8Array, options: ProtectPdfOptions): Promise<Uint8Array> {
    const userPassword = options.userPassword;
    if (!userPassword) {
      throw new Error('Kata sandi tidak boleh kosong.');
    }

    const ownerPassword =
      options.ownerPassword && options.ownerPassword.length > 0
        ? options.ownerPassword
        : userPassword;

    const perms: PdfEncryptionPermissions = {
      ...DEFAULT_PERMISSIONS,
      ...options.permissions,
    };

    const args = [
      '--encrypt',
      userPassword,
      ownerPassword,
      '256',
      `--print=${perms.allowPrinting ? 'full' : 'none'}`,
      `--extract=${perms.allowCopying ? 'y' : 'n'}`,
      `--modify=${perms.allowModifying ? 'all' : 'none'}`,
      '--',
      '/input.pdf',
      '/output.pdf',
    ];

    const { exitCode, output, stderr } = await runQpdfCommand(input, args);
    if (exitCode !== 0 || !output || !hasPdfSignature(output)) {
      const detail = stderr.join(' ').toLowerCase();
      if (detail.includes('invalid password') || detail.includes('encrypted')) {
        throw new PdfPasswordError(
          'PASSWORD_REQUIRED',
          'Dokumen sumber sudah terenkripsi. Buka kunci dokumen terlebih dahulu sebelum mengatur kata sandi baru.',
        );
      }
      throw new Error('Gagal mengenkripsi dokumen PDF. Pastikan file sumber valid.');
    }

    return output;
  },

  async decrypt(input: Uint8Array, password: string): Promise<Uint8Array> {
    const args = [`--password=${password}`, '--decrypt', '/input.pdf', '/output.pdf'];
    const { exitCode, output, stderr } = await runQpdfCommand(input, args);

    if (exitCode !== 0 || !output || !hasPdfSignature(output)) {
      const detail = stderr.join(' ').toLowerCase();
      if (exitCode === 2 || detail.includes('password') || detail.includes('invalid')) {
        throw new PdfPasswordError(
          'INVALID_PASSWORD',
          'Kata sandi salah. Periksa kembali huruf besar/kecil dan coba lagi.',
        );
      }
      throw new Error('Gagal membuka kunci dokumen PDF. File mungkin rusak atau tidak didukung.');
    }

    return output;
  },
};

let activeSecurityBackend: PdfSecurityBackend = qpdfWasmBackend;

export function getWasmSecurityBackend(): PdfSecurityBackend {
  return qpdfWasmBackend;
}

export function setPdfSecurityBackend(backend: PdfSecurityBackend): void {
  activeSecurityBackend = backend;
}

export function buildProtectedPdfFileName(sourceName: string): string {
  const base = sourceName.replace(/\.pdf$/i, '').trim() || 'dokumen';
  return `${base}-terkunci.pdf`;
}

export function buildUnlockedPdfFileName(sourceName: string): string {
  const base = sourceName
    .replace(/\.pdf$/i, '')
    .replace(/-terkunci$/i, '')
    .trim() || 'dokumen';
  return `${base}-terbuka.pdf`;
}

/**
 * Encrypts a PDF with AES-256 password protection locally.
 */
export async function protectPdfDocument(
  source: { name: string; data: Uint8Array },
  options: ProtectPdfOptions,
  onProgress?: (percent: number, label: string) => void,
): Promise<ProtectPdfResult> {
  if (!options.userPassword) {
    throw new Error('Masukkan kata sandi untuk mengunci dokumen PDF.');
  }

  onProgress?.(35, 'Mengenkripsi dokumen dengan AES-256...');
  const encryptedBytes = await activeSecurityBackend.encrypt(source.data, options);
  onProgress?.(85, 'Memvalidasi dokumen terenkripsi...');

  return {
    data: encryptedBytes,
    suggestedFileName: buildProtectedPdfFileName(source.name),
  };
}

/**
 * Decrypts a password-protected PDF locally using the provided password.
 */
export async function unlockPdfDocument(
  source: { name: string; data: Uint8Array },
  password: string,
  onProgress?: (percent: number, label: string) => void,
): Promise<UnlockPdfResult> {
  onProgress?.(35, 'Memverifikasi kata sandi dan membuka kunci PDF...');
  const unlockedBytes = await activeSecurityBackend.decrypt(source.data, password);
  onProgress?.(85, 'Memvalidasi dokumen terbuka...');

  return {
    data: unlockedBytes,
    suggestedFileName: buildUnlockedPdfFileName(source.name),
  };
}

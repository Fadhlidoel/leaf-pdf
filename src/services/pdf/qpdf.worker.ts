import createQpdfModule from '@neslinesli93/qpdf-wasm';
import qpdfWasmUrl from '@neslinesli93/qpdf-wasm/dist/qpdf.wasm?url';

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

export interface QpdfWorkerRequest {
  input: ArrayBuffer;
  args: string[];
}

export interface QpdfWorkerResponse {
  ok: true;
  exitCode: number;
  output: ArrayBuffer | null;
  stderr: string[];
}

export interface QpdfWorkerErrorResponse {
  ok: false;
  error: string;
}

self.onmessage = async (event: MessageEvent<QpdfWorkerRequest>) => {
  const { input, args } = event.data;
  const stderr: string[] = [];

  try {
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
    instance.FS.writeFile(inPath, new Uint8Array(input));

    let exitCode: number;
    try {
      exitCode = instance.callMain(args);
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'status' in error &&
        typeof (error as { status: unknown }).status === 'number'
      ) {
        exitCode = (error as { status: number }).status;
      } else {
        throw error;
      }
    }

    let outputBuffer: ArrayBuffer | null = null;
    if (exitCode === 0) {
      try {
        const rawOut = instance.FS.readFile(outPath);
        const copy = new Uint8Array(rawOut.byteLength);
        copy.set(rawOut);
        outputBuffer = copy.buffer;
      } catch {
        outputBuffer = null;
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

    const response: QpdfWorkerResponse = {
      ok: true,
      exitCode,
      output: outputBuffer,
      stderr,
    };

    if (outputBuffer) {
      self.postMessage(response, { transfer: [outputBuffer] });
    } else {
      self.postMessage(response);
    }
  } catch (error) {
    const response: QpdfWorkerErrorResponse = {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
    self.postMessage(response);
  }
};

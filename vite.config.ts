import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
  },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  worker: {
    format: 'es',
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              priority: 30,
            },
            {
              name: 'vendor-pdfjs',
              test: /[\\/]node_modules[\\/]pdfjs-dist[\\/]/,
              priority: 25,
            },
            {
              name: 'vendor-pdflib',
              test: /[\\/]node_modules[\\/](pdf-lib|@pdf-lib)[\\/]/,
              priority: 25,
            },
            {
              name: 'vendor-tesseract',
              test: /[\\/]node_modules[\\/]tesseract\.js[\\/]/,
              priority: 25,
            },
            {
              name: 'vendor-qpdf',
              test: /[\\/]node_modules[\\/]@neslinesli93[\\/]qpdf-wasm[\\/]/,
              priority: 25,
            },
          ],
        },
      },
    },
  },
});

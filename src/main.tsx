import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initDesktopRuntime } from './services/desktopBridge/tauriBootstrap.ts';
import './index.css';
import App from './App.tsx';

initDesktopRuntime();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

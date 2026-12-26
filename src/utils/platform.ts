import { getDesktopBridge } from '../services/desktopBridge';

export type PlatformOS = 'macos' | 'windows' | 'linux' | 'other';

let cachedOS: PlatformOS | null = null;

/**
 * Detects the current operating system for OS-aware keyboard shortcuts.
 * Windows/Linux use Ctrl; macOS uses Cmd (⌘).
 */
export function detectPlatformOS(): PlatformOS {
  if (cachedOS) return cachedOS;

  if (typeof navigator === 'undefined') {
    cachedOS = 'other';
    return cachedOS;
  }

  const nav = navigator as Navigator & {
    userAgentData?: { platform?: string };
  };
  const raw = (
    nav.userAgentData?.platform ||
    navigator.platform ||
    navigator.userAgent ||
    ''
  ).toLowerCase();

  if (raw.includes('mac') || raw.includes('iphone') || raw.includes('ipad')) {
    cachedOS = 'macos';
  } else if (raw.includes('win')) {
    cachedOS = 'windows';
  } else if (raw.includes('linux') || raw.includes('x11')) {
    cachedOS = 'linux';
  } else {
    cachedOS = 'other';
  }

  return cachedOS;
}

export function isMacOS(): boolean {
  return detectPlatformOS() === 'macos';
}

export interface ShortcutOptions {
  shift?: boolean;
  alt?: boolean;
}

/**
 * Returns an OS-aware shortcut string, e.g. "Ctrl+K" on Windows/Linux or "⌘K" on macOS.
 */
export function formatShortcut(key: string, options: ShortcutOptions = {}): string {
  const mac = isMacOS();
  const normalizedKey = key.length === 1 ? key.toUpperCase() : key;

  if (mac) {
    const parts: string[] = [];
    if (options.alt) parts.push('⌥');
    if (options.shift) parts.push('⇧');
    parts.push('⌘');
    parts.push(normalizedKey);
    return parts.join('');
  }

  const parts: string[] = ['Ctrl'];
  if (options.alt) parts.push('Alt');
  if (options.shift) parts.push('Shift');
  parts.push(normalizedKey);
  return parts.join('+');
}

/**
 * Returns key tokens for rendering in <kbd> arrays (e.g. CommandPalette).
 */
export function getShortcutKeys(key: string, options: ShortcutOptions = {}): string[] {
  const mac = isMacOS();
  const normalizedKey = key.length === 1 ? key.toUpperCase() : key;

  if (mac) {
    const parts: string[] = [];
    if (options.alt) parts.push('⌥');
    if (options.shift) parts.push('⇧');
    parts.push('⌘');
    parts.push(normalizedKey);
    return parts;
  }

  const parts: string[] = ['Ctrl'];
  if (options.alt) parts.push('Alt');
  if (options.shift) parts.push('Shift');
  parts.push(normalizedKey);
  return parts;
}

/**
 * Returns true only when running inside the native Tauri desktop runtime.
 */
export function isDesktopRuntime(): boolean {
  return getDesktopBridge().runtime === 'tauri';
}

export interface SaveTerminology {
  /** Single-file action: "Save" (desktop) vs "Download" (web) */
  save: string;
  /** Batch action: "Save All to Folder" (desktop) vs "Download All (.zip)" (web) */
  saveAll: string;
  /** Save PDF action: "Save as PDF" (desktop) vs "Download PDF" (web) */
  saveAsPdf: string;
  /** Runtime engine label for status bar */
  engineLabel: string;
}

/**
 * Returns runtime-adaptive save/download terminology per UX_RULES.md Section 1.4.
 */
export function getSaveTerminology(): SaveTerminology {
  if (isDesktopRuntime()) {
    return {
      save: 'Simpan',
      saveAll: 'Simpan Semua ke Folder',
      saveAsPdf: 'Simpan sebagai PDF',
      engineLabel: 'Mesin Desktop Offline',
    };
  }

  return {
    save: 'Unduh',
    saveAll: 'Unduh Semua (.zip)',
    saveAsPdf: 'Unduh PDF',
    engineLabel: 'Mesin Lokal Offline',
  };
}

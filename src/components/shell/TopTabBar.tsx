import {
  ArrowLeftRight,
  Copy,
  FileText,
  Home,
  Layers,
  Loader2,
  Minimize2,
  Minus,
  Plus,
  ScanLine,
  ScanText,
  Square,
  X,
} from 'lucide-react';
import { formatShortcut, isDesktopRuntime } from '../../utils/platform.ts';
import type { ShellTabDescriptor, ShellTabKind } from './types.ts';

interface TopTabBarProps {
  tabs: ShellTabDescriptor[];
  activeTabId: string;
  isOpeningTab?: boolean;
  onSelectHome: () => void;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onOpenNewTab: () => void;
  onWindowMinimize?: () => void;
  onWindowMaximize?: () => void;
  onWindowClose?: () => void;
  isWindowMaximized?: boolean;
}

const TAB_ICONS: Record<ShellTabKind, typeof FileText> = {
  document: FileText,
  compress: Minimize2,
  convert: ArrowLeftRight,
  ocr: ScanText,
  'merge-split': Layers,
  scan: ScanLine,
};

export function TopTabBar({
  tabs,
  activeTabId,
  isOpeningTab = false,
  onSelectHome,
  onSelectTab,
  onCloseTab,
  onOpenNewTab,
  onWindowMinimize,
  onWindowMaximize,
  onWindowClose,
  isWindowMaximized = false,
}: TopTabBarProps) {
  const isHomeActive = activeTabId === 'home';
  const showWindowControls = isDesktopRuntime();
  const openShortcut = formatShortcut('O');

  return (
    <div className="flex h-[38px] shrink-0 select-none items-stretch border-b border-border bg-surface">
      <div
        role="tablist"
        aria-label="Tab ruang kerja Leaf PDF"
        className="flex min-w-0 flex-1 items-stretch overflow-x-auto"
      >
        {/* Pinned Home Tab (no close button) */}
        <button
          type="button"
          role="tab"
          aria-selected={isHomeActive}
          aria-label="Beranda"
          onClick={onSelectHome}
          title="Beranda"
          className={`relative inline-flex shrink-0 items-center gap-2 border-r border-border px-2.5 text-[13px] font-medium transition-colors duration-150 lg:px-3.5 ${
            isHomeActive
              ? 'bg-base text-text'
              : 'bg-surface text-text-secondary hover:bg-hover hover:text-text'
          }`}
        >
          <Home
            className={`h-3.5 w-3.5 shrink-0 ${isHomeActive ? 'text-accent' : 'text-text-secondary'}`}
            aria-hidden="true"
          />
          <span className="hidden lg:inline">Beranda</span>
          {isHomeActive && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-accent"
            />
          )}
        </button>

        {/* Document & Dedicated Tool Tabs */}
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          const Icon = TAB_ICONS[tab.kind];
          const isProcessing = Boolean(tab.progress?.isProcessing);
          const progressSuffix =
            isProcessing && tab.progress?.label ? ` (${tab.progress.label})` : '';
          const fullLabel = `${tab.title}${progressSuffix}`;

          return (
            <div
              key={tab.id}
              className={`group relative flex max-w-[240px] min-w-[136px] shrink-0 items-center border-r border-border transition-colors duration-150 ${
                isActive
                  ? 'bg-base text-text'
                  : 'bg-surface text-text-secondary hover:bg-hover hover:text-text'
              }`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => onSelectTab(tab.id)}
                title={fullLabel}
                className="flex h-full min-w-0 flex-1 items-center gap-2 pr-1 pl-3 text-left text-[13px] font-medium"
              >
                {isProcessing ? (
                  <Loader2
                    className="h-3.5 w-3.5 shrink-0 animate-spin text-accent"
                    aria-hidden="true"
                  />
                ) : (
                  <Icon
                    className={`h-3.5 w-3.5 shrink-0 ${
                      isActive ? 'text-accent' : 'text-text-secondary'
                    }`}
                    aria-hidden="true"
                  />
                )}
                <span className="truncate">{tab.title}</span>
                {progressSuffix && (
                  <span className="shrink-0 font-mono-tabular text-[11px] text-accent">
                    {progressSuffix}
                  </span>
                )}
                {tab.isDirty && !isProcessing && (
                  <span
                    title="Belum disimpan"
                    aria-label="Perubahan belum disimpan"
                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning"
                  />
                )}
              </button>

              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  onCloseTab(tab.id);
                }}
                aria-label={`Tutup tab ${tab.title}`}
                title={`Tutup ${tab.title}`}
                className="mr-1.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-text-muted transition-colors duration-150 hover:bg-hover hover:text-text"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              {isActive && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-accent"
                />
              )}
            </div>
          );
        })}

        {/* Open new PDF tab */}
        <button
          type="button"
          disabled={isOpeningTab}
          onClick={onOpenNewTab}
          aria-label="Buka file PDF di tab baru"
          title={`Buka PDF (${openShortcut})`}
          className="inline-flex h-full w-9 shrink-0 items-center justify-center text-text-secondary transition-colors duration-150 hover:bg-hover hover:text-text disabled:opacity-40"
        >
          {isOpeningTab ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" aria-hidden="true" />
          ) : (
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>

        {/* Frameless window drag handle in Tauri desktop runtime */}
        {showWindowControls && (
          <div
            data-tauri-drag-region
            onDoubleClick={onWindowMaximize}
            className="min-w-[32px] flex-1"
            aria-hidden="true"
          />
        )}
      </div>

      {/* Native OS window controls — rendered ONLY in Tauri desktop runtime */}
      {showWindowControls && (
        <div className="flex shrink-0 items-stretch border-l border-border">
          <button
            type="button"
            onClick={onWindowMinimize}
            aria-label="Perkecil jendela"
            title="Perkecil jendela"
            className="inline-flex h-full w-11 items-center justify-center text-text-secondary transition-colors duration-150 hover:bg-hover hover:text-text"
          >
            <Minus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onWindowMaximize}
            aria-label={isWindowMaximized ? 'Kembalikan ukuran jendela' : 'Perbesar jendela'}
            title={isWindowMaximized ? 'Kembalikan ukuran jendela' : 'Perbesar jendela'}
            className="inline-flex h-full w-11 items-center justify-center text-text-secondary transition-colors duration-150 hover:bg-hover hover:text-text"
          >
            {isWindowMaximized ? (
              <Copy className="h-3 w-3 -scale-x-100" aria-hidden="true" />
            ) : (
              <Square className="h-3 w-3" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={onWindowClose}
            aria-label="Tutup jendela"
            title="Tutup jendela"
            className="inline-flex h-full w-11 items-center justify-center text-text-secondary transition-colors duration-150 hover:bg-error hover:text-base"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}

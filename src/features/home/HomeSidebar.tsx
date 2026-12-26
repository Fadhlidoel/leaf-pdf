import { useEffect, useRef, useState } from 'react';
import { FileText, Folder, HelpCircle, Home, Settings, X } from 'lucide-react';

export type HomeNavSection = 'home' | 'recent' | 'settings';

export interface RecentFolderItem {
  /** Normalized folder path used as key & filter */
  location: string;
  /** Short display name of the folder */
  label: string;
  /** Number of recent files opened from this folder */
  fileCount: number;
}

interface HomeSidebarProps {
  activeSection: HomeNavSection;
  recentCount: number;
  recentFolders: RecentFolderItem[];
  selectedFolder: string | null;
  isMobileOpen: boolean;
  onSelectSection: (section: HomeNavSection) => void;
  onSelectFolder: (location: string | null) => void;
  onOpenHelp?: () => void;
  onCloseMobile: () => void;
}

const WORKSPACE_NAV: Array<{
  id: HomeNavSection;
  label: string;
  icon: typeof Home;
}> = [
  { id: 'home', label: 'Beranda', icon: Home },
  { id: 'recent', label: 'Semua Dokumen', icon: FileText },
];

const INITIAL_VISIBLE_FOLDERS = 6;

export function HomeSidebar({
  activeSection,
  recentCount,
  recentFolders,
  selectedFolder,
  isMobileOpen,
  onSelectSection,
  onSelectFolder,
  onOpenHelp,
  onCloseMobile,
}: HomeSidebarProps) {
  const [showAllFolders, setShowAllFolders] = useState(false);
  const drawerRef = useRef<HTMLElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isMobileOpen) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeBtnRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseMobile();
        return;
      }

      if (event.key === 'Tab' && drawerRef.current) {
        const focusable = Array.from(
          drawerRef.current.querySelectorAll<HTMLElement>(
            'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey) {
          if (document.activeElement === first || !drawerRef.current.contains(document.activeElement)) {
            event.preventDefault();
            last.focus();
          }
        } else {
          if (document.activeElement === last || !drawerRef.current.contains(document.activeElement)) {
            event.preventDefault();
            first.focus();
          }
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    };
  }, [isMobileOpen, onCloseMobile]);

  function handleSelectSection(section: HomeNavSection) {
    onSelectFolder(null);
    onSelectSection(section);
    if (isMobileOpen) {
      onCloseMobile();
    }
  }

  function handleSelectFolder(location: string) {
    const next = selectedFolder === location ? null : location;
    onSelectSection('home');
    onSelectFolder(next);
    if (isMobileOpen) {
      onCloseMobile();
    }
  }

  const visibleFolders = showAllFolders
    ? recentFolders
    : recentFolders.slice(0, INITIAL_VISIBLE_FOLDERS);
  const hasMoreFolders = recentFolders.length > INITIAL_VISIBLE_FOLDERS;

  const navContent = (
    <div className="flex h-full flex-col bg-surface">
      {/* Brand header (52px aligned with App Header) */}
      <div className="flex h-[52px] shrink-0 items-center justify-between border-b border-border px-4">
        <div className="flex items-center gap-2.5">
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
            className="shrink-0 text-accent"
          >
            <path
              d="M19.5 4.5C12.5 4.5 6.5 7.5 5 15.5C4.8 16.6 5.4 17.5 6.4 17.8C13.8 19.6 19.5 14 19.5 4.5Z"
              fill="currentColor"
              fillOpacity="0.9"
            />
            <path
              d="M5 19.5C7.8 15.5 11.4 12.2 16 9.5"
              stroke="#0E0F11"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
          <span className="text-[15px] font-semibold tracking-tight text-text">Leaf PDF</span>
        </div>

        <button
          ref={closeBtnRef}
          type="button"
          onClick={onCloseMobile}
          aria-label="Tutup menu navigasi"
          className="inline-flex h-9 w-9 items-center justify-center rounded-md text-text-secondary transition-colors duration-150 hover:bg-hover hover:text-text lg:hidden"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Primary navigation: 2 sections separated by a horizontal line */}
      <nav aria-label="Navigasi utama" className="flex-1 overflow-y-auto px-3 py-4">
        {/* Section 1: WORKSPACE */}
        <div>
          <p className="mb-1.5 px-2.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
            Ruang Kerja
          </p>
          <div className="space-y-0.5">
            {WORKSPACE_NAV.map((item) => {
              const Icon = item.icon;
              const isActive = activeSection === item.id && selectedFolder === null;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => handleSelectSection(item.id)}
                  className={`relative flex h-9 w-full items-center justify-between gap-2.5 rounded-md px-2.5 text-[13px] font-medium transition-colors duration-150 ${
                    isActive
                      ? 'bg-[var(--accent-soft)] text-text'
                      : 'text-text-secondary hover:bg-hover hover:text-text'
                  }`}
                >
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute top-1.5 bottom-1.5 left-0 w-[2px] rounded-full bg-accent"
                    />
                  )}
                  <span className="flex items-center gap-2.5">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        isActive ? 'text-accent' : 'text-text-secondary'
                      }`}
                      aria-hidden="true"
                    />
                    <span>{item.label}</span>
                  </span>
                  {item.id === 'recent' && recentCount > 0 && (
                    <span className="rounded-full bg-surface-elevated px-2 py-0.5 font-mono-tabular text-[11px] text-text-secondary">
                      {recentCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Horizontal divider between Section 1 & Section 2 */}
        <hr className="my-4 border-border" />

        {/* Section 2: RECENT FOLDERS */}
        <div>
          <p className="mb-1.5 px-2.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
            Folder Terbaru
          </p>

          {recentFolders.length === 0 ? (
            <p className="px-2.5 py-2 text-xs text-text-muted">
              Belum ada folder dibuka
            </p>
          ) : (
            <div className="space-y-0.5">
              {visibleFolders.map((folder) => {
                const isSelected = selectedFolder === folder.location;
                return (
                  <button
                    key={folder.location}
                    type="button"
                    title={folder.location}
                    aria-pressed={isSelected}
                    onClick={() => handleSelectFolder(folder.location)}
                    className={`relative flex h-8 w-full items-center justify-between gap-2 rounded-md px-2.5 text-[12px] font-medium transition-colors duration-150 ${
                      isSelected
                        ? 'bg-[var(--accent-soft)] text-text'
                        : 'text-text-secondary hover:bg-hover hover:text-text'
                    }`}
                  >
                    {isSelected && (
                      <span
                        aria-hidden="true"
                        className="absolute top-1.5 bottom-1.5 left-0 w-[2px] rounded-full bg-accent"
                      />
                    )}
                    <span className="flex min-w-0 items-center gap-2">
                      <Folder
                        className={`h-3.5 w-3.5 shrink-0 ${
                          isSelected ? 'text-accent' : 'text-text-muted'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{folder.label}</span>
                    </span>
                    <span className="shrink-0 font-mono-tabular text-[11px] text-text-muted">
                      {folder.fileCount} file
                    </span>
                  </button>
                );
              })}

              {hasMoreFolders && (
                <button
                  type="button"
                  onClick={() => setShowAllFolders((prev) => !prev)}
                  className="mt-1 px-2.5 py-1 text-[11px] font-medium text-text-muted transition-colors duration-150 hover:text-text"
                >
                  {showAllFolders
                    ? 'Tampilkan lebih sedikit'
                    : `Lihat lainnya (${recentFolders.length - INITIAL_VISIBLE_FOLDERS})`}
                </button>
              )}
            </div>
          )}
        </div>
      </nav>

      {/* Bottom settings & help */}
      <div className="shrink-0 space-y-0.5 border-t border-border p-3">
        <button
          type="button"
          aria-current={activeSection === 'settings' ? 'page' : undefined}
          onClick={() => handleSelectSection('settings')}
          className={`relative flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium transition-colors duration-150 ${
            activeSection === 'settings'
              ? 'bg-[var(--accent-soft)] text-text'
              : 'text-text-secondary hover:bg-hover hover:text-text'
          }`}
        >
          {activeSection === 'settings' && (
            <span
              aria-hidden="true"
              className="absolute top-1.5 bottom-1.5 left-0 w-[2px] rounded-full bg-accent"
            />
          )}
          <Settings
            className={`h-4 w-4 shrink-0 ${
              activeSection === 'settings' ? 'text-accent' : 'text-text-secondary'
            }`}
            aria-hidden="true"
          />
          <span>Pengaturan</span>
        </button>

        {onOpenHelp && (
          <button
            type="button"
            onClick={() => {
              if (isMobileOpen) onCloseMobile();
              onOpenHelp();
            }}
            className="flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium text-text-secondary transition-colors duration-150 hover:bg-hover hover:text-text"
          >
            <HelpCircle className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
            <span>Bantuan &amp; Pintasan</span>
          </button>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop sidebar (240px per DESIGN.md) */}
      <aside
        aria-label="Sidebar Leaf PDF"
        className="hidden h-full w-[240px] shrink-0 border-r border-border bg-surface lg:block"
      >
        {navContent}
      </aside>

      {/* Mobile drawer */}
      {isMobileOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            aria-hidden="true"
            onClick={onCloseMobile}
            className="fixed inset-0 bg-black/60"
          />
          <aside
            ref={drawerRef}
            id="home-sidebar-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Menu navigasi Leaf PDF"
            className="relative z-10 flex h-full w-64 max-w-[82vw] flex-col border-r border-border bg-surface shadow-floating"
          >
            {navContent}
          </aside>
        </div>
      )}
    </>
  );
}

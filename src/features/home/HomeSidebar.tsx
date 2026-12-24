import { useEffect, useRef } from 'react';
import { Clock, FileText, Home, Settings, X } from 'lucide-react';

export type HomeNavSection = 'home' | 'recent' | 'settings';

interface HomeSidebarProps {
  activeSection: HomeNavSection;
  recentCount: number;
  openTabsCount?: number;
  isMobileOpen: boolean;
  onSelectSection: (section: HomeNavSection) => void;
  onReturnToWorkspace?: () => void;
  onCloseMobile: () => void;
}

const PRIMARY_NAV: Array<{
  id: HomeNavSection;
  label: string;
  icon: typeof Home;
}> = [
  { id: 'home', label: 'Beranda', icon: Home },
  { id: 'recent', label: 'Terbaru', icon: Clock },
];

export function HomeSidebar({
  activeSection,
  recentCount,
  openTabsCount = 0,
  isMobileOpen,
  onSelectSection,
  onReturnToWorkspace,
  onCloseMobile,
}: HomeSidebarProps) {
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

  function handleSelect(section: HomeNavSection) {
    onSelectSection(section);
    if (isMobileOpen) {
      onCloseMobile();
    }
  }

  const navContent = (
    <div className="flex h-full flex-col">
      {/* Brand header */}
      <div className="flex h-14 items-center justify-between border-b border-border px-4">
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
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            <path
              d="M5 19.5C7.5 15.5 11.2 12.2 16 9.5"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
          <span className="text-base font-semibold tracking-tight text-text">Leaf PDF</span>
        </div>

        <button
          ref={closeBtnRef}
          type="button"
          onClick={onCloseMobile}
          aria-label="Tutup menu navigasi"
          className="inline-flex h-11 w-11 items-center justify-center rounded-md text-text-secondary transition-colors duration-150 hover:bg-surface-elevated hover:text-text lg:hidden"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Primary navigation */}
      <nav aria-label="Navigasi utama" className="flex-1 space-y-1 p-3">
        {PRIMARY_NAV.map((item) => {
          const Icon = item.icon;
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={isActive ? 'page' : undefined}
              onClick={() => handleSelect(item.id)}
              className={`flex min-h-[44px] w-full items-center justify-between gap-2.5 rounded-md px-3 text-[13px] font-medium transition-colors duration-150 lg:min-h-[38px] ${
                isActive
                  ? 'bg-surface-elevated text-text'
                  : 'text-text-secondary hover:bg-surface-elevated/70 hover:text-text active:bg-base'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon
                  className={`h-4 w-4 shrink-0 ${isActive ? 'text-accent' : ''}`}
                  aria-hidden="true"
                />
                <span>{item.label}</span>
              </span>
              {item.id === 'recent' && recentCount > 0 && (
                <span className="font-mono-tabular text-xs text-text-secondary">
                  {recentCount}
                </span>
              )}
            </button>
          );
        })}

        {openTabsCount > 0 && onReturnToWorkspace && (
          <div className="pt-2">
            <button
              type="button"
              onClick={() => {
                if (isMobileOpen) onCloseMobile();
                onReturnToWorkspace();
              }}
              className="flex min-h-[44px] w-full items-center justify-between gap-2.5 rounded-md border border-border bg-base px-3 text-[13px] font-medium text-text transition-colors duration-150 hover:bg-surface-elevated lg:min-h-[38px]"
            >
              <span className="flex items-center gap-2.5">
                <FileText className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                <span>Tab terbuka</span>
              </span>
              <span className="font-mono-tabular text-xs text-accent">{openTabsCount}</span>
            </button>
          </div>
        )}
      </nav>

      {/* Bottom settings & offline note */}
      <div className="space-y-2 border-t border-border p-3">
        <button
          type="button"
          aria-current={activeSection === 'settings' ? 'page' : undefined}
          onClick={() => handleSelect('settings')}
          className={`flex min-h-[44px] w-full items-center gap-2.5 rounded-md px-3 text-[13px] font-medium transition-colors duration-150 lg:min-h-[38px] ${
            activeSection === 'settings'
              ? 'bg-surface-elevated text-text'
              : 'text-text-secondary hover:bg-surface-elevated/70 hover:text-text active:bg-base'
          }`}
        >
          <Settings
            className={`h-4 w-4 shrink-0 ${activeSection === 'settings' ? 'text-accent' : ''}`}
            aria-hidden="true"
          />
          <span>Pengaturan</span>
        </button>

        <p className="px-3 text-xs text-text-secondary">Diproses lokal di perangkat</p>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop rail */}
      <aside
        aria-label="Sidebar Leaf PDF"
        className="hidden w-56 shrink-0 border-r border-border bg-surface lg:block"
      >
        <div className="sticky top-0 h-screen">{navContent}</div>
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

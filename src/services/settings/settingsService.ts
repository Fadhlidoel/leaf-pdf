export type DefaultZoomPreference = 'fit-width' | 'fit-page';

export interface AppSettings {
  defaultZoomMode: DefaultZoomPreference;
  openAnnotationPanelOnEdit: boolean;
  storeRecentCopies: boolean;
}

const STORAGE_KEY = 'leafpdf:settings:v1';

export const DEFAULT_SETTINGS: AppSettings = {
  defaultZoomMode: 'fit-width',
  openAnnotationPanelOnEdit: true,
  storeRecentCopies: true,
};

export function loadAppSettings(): AppSettings {
  if (typeof window === 'undefined' || !window.localStorage) {
    return DEFAULT_SETTINGS;
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      defaultZoomMode:
        parsed.defaultZoomMode === 'fit-page' || parsed.defaultZoomMode === 'fit-width'
          ? parsed.defaultZoomMode
          : DEFAULT_SETTINGS.defaultZoomMode,
      openAnnotationPanelOnEdit:
        typeof parsed.openAnnotationPanelOnEdit === 'boolean'
          ? parsed.openAnnotationPanelOnEdit
          : DEFAULT_SETTINGS.openAnnotationPanelOnEdit,
      storeRecentCopies:
        typeof parsed.storeRecentCopies === 'boolean'
          ? parsed.storeRecentCopies
          : DEFAULT_SETTINGS.storeRecentCopies,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveAppSettings(next: AppSettings): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

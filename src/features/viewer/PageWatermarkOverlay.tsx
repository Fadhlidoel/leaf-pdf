import {
  computeWatermarkPlacements,
  isWatermarkRenderable,
  type PdfWatermarkConfig,
  type TextFontFamily,
} from '../../services/pdf';

interface PageWatermarkOverlayProps {
  watermark: PdfWatermarkConfig | null;
  displayWidth: number;
  scale: number;
}

function getCssFontFamily(family: TextFontFamily): string {
  switch (family) {
    case 'serif':
      return 'Georgia, "Times New Roman", Times, serif';
    case 'mono':
      return '"Courier New", Courier, ui-monospace, monospace';
    default:
      return 'Helvetica, Arial, sans-serif';
  }
}

export function PageWatermarkOverlay({
  watermark,
  displayWidth,
  scale,
}: PageWatermarkOverlayProps) {
  if (!isWatermarkRenderable(watermark)) {
    return null;
  }

  const placements = computeWatermarkPlacements(watermark.position);
  const clampedOpacity = Math.min(1, Math.max(0.05, watermark.opacity));

  if (watermark.kind === 'text') {
    const fontSizePx = Math.max(8, watermark.fontSize * scale);
    const fontFamily = getCssFontFamily(watermark.fontFamily);

    return (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden select-none"
      >
        {placements.map((placement, idx) => (
          <div
            key={idx}
            style={{
              left: `${placement.u * 100}%`,
              top: `${placement.v * 100}%`,
              opacity: clampedOpacity,
              color: watermark.color,
              fontFamily,
              fontSize: `${fontSizePx}px`,
              fontWeight: 700,
              lineHeight: 1.2,
              transform: `translate(-50%, -50%) rotate(${watermark.rotation}deg)`,
            }}
            className="absolute whitespace-pre text-center"
          >
            {watermark.text}
          </div>
        ))}
      </div>
    );
  }

  const img = watermark.image;
  if (!img) return null;

  const clampedScale = Math.min(0.9, Math.max(0.1, watermark.imageScale));
  const widthPx = Math.max(16, clampedScale * displayWidth);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden select-none"
    >
      {placements.map((placement, idx) => (
        <img
          key={idx}
          src={img.previewUrl}
          alt=""
          draggable={false}
          style={{
            left: `${placement.u * 100}%`,
            top: `${placement.v * 100}%`,
            width: `${widthPx}px`,
            height: 'auto',
            opacity: clampedOpacity,
            transform: `translate(-50%, -50%) rotate(${watermark.rotation}deg)`,
          }}
          className="absolute max-w-none"
        />
      ))}
    </div>
  );
}

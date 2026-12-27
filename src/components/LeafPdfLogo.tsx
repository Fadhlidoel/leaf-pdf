import { useId } from 'react';

export interface LeafPdfMarkProps {
  /** Pixel width and height of the square logo mark (default: 24) */
  size?: number;
  /**
   * 'full' renders the vector PDF letters (best at >= 24px);
   * 'compact' replaces the letters with two crisp lines for tiny sizes (<= 20px).
   */
  variant?: 'full' | 'compact';
  /** Whether to include the dark #0E0F11 rounded-square tile frame (default: true) */
  withTile?: boolean;
  className?: string;
}

const PAPER_PATH =
  'M36 16H92A10 10 0 0 1 102 26V102A10 10 0 0 1 92 112H36A10 10 0 0 1 26 102V26A10 10 0 0 1 36 16Z';

export function LeafPdfMark({
  size = 24,
  variant = 'full',
  withTile = true,
  className = '',
}: LeafPdfMarkProps) {
  const clipId = useId();
  const isCompact = variant === 'compact';

  const artwork = (
    <>
      <path d={PAPER_PATH} fill="#F2F4F3" />
      <g clipPath={`url(#${clipId})`}>
        <path d="M20 10H110V52C82 67 47 61 20 35Z" fill="#CBF23D" />
        <path
          d="M94 27C77 42 56 47 36 39"
          stroke="#0E0F11"
          strokeWidth={isCompact ? 6.5 : 5}
          strokeLinecap="round"
          fill="none"
        />
      </g>
      {isCompact ? (
        <>
          <rect x="38" y="75" width="52" height="9" rx="4.5" fill="#0E0F11" />
          <rect x="38" y="91" width="32" height="9" rx="4.5" fill="#0E0F11" />
        </>
      ) : (
        <>
          <path
            fillRule="evenodd"
            d="M37 74H46.5C50.5 74 52.8 76.4 52.8 81.2C52.8 86 50.5 88.5 46.5 88.5H42V98H37V74ZM42 78.2V84.3H46C47.4 84.3 48.1 83.4 48.1 81.25C48.1 79.1 47.4 78.2 46 78.2H42Z"
            fill="#0E0F11"
          />
          <path
            fillRule="evenodd"
            d="M56 74H64.2C70 74 73.2 78.2 73.2 86C73.2 93.8 70 98 64.2 98H56V74ZM61 78.4V93.6H64C66.8 93.6 68.2 91.2 68.2 86C68.2 80.8 66.8 78.4 64 78.4H61Z"
            fill="#0E0F11"
          />
          <path
            d="M76.5 74H91V78.4H81.5V84H89.5V88.4H81.5V98H76.5V74Z"
            fill="#0E0F11"
          />
        </>
      )}
    </>
  );

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 128 128"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`.trim()}
    >
      <defs>
        <clipPath id={clipId}>
          <path d={PAPER_PATH} />
        </clipPath>
      </defs>
      {withTile && <rect x="4" y="4" width="120" height="120" rx="28" fill="#0E0F11" />}
      {withTile ? (
        artwork
      ) : (
        <g transform="translate(64 64) scale(1.16) translate(-64 -64)">{artwork}</g>
      )}
    </svg>
  );
}

export interface LeafPdfBrandProps {
  markSize?: number;
  className?: string;
}

export function LeafPdfBrand({ markSize = 24, className = '' }: LeafPdfBrandProps) {
  return (
    <div className={`flex items-center gap-1.5 ${className}`.trim()}>
      <LeafPdfMark size={markSize} variant={markSize <= 20 ? 'compact' : 'full'} withTile />
      <span className="text-[15px] font-semibold tracking-tight text-text">Leaf PDF</span>
    </div>
  );
}

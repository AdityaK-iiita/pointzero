import React, { useId } from 'react';

export interface MarkProps {
  size?: number;
  variant?: 'blue' | 'white' | 'dark' | 'tile' | 'mono';
  className?: string;
}

const BRACKET_TOP_LEFT =
  'M 14 58.2 V 41.5 Q 14 38.2 16.3 35.9 L 35.9 16.3 Q 38.2 14 41.5 14 H 62.5 Q 65 14 63.2 16.4 L 53.2 26.4 Q 51.6 28 49.4 28 H 44.5 Q 42.5 28 41.1 29.4 L 29.4 41.1 Q 28 42.5 28 44.5 V 48.2 Q 28 50.2 26.6 51.6 L 18.4 59.8 Q 14 62.4 14 58.2 Z';

const DIAGONAL_BAR =
  'M 67.8 15.8 A 8.9 8.9 0 1 1 80.4 28.4 L 17.2 88.2 Q 14 90.2 14 86.4 V 74.2 Q 14 72 15.6 70.4 Z';

const BRACKET_BOTTOM_RIGHT =
  'M 79 37 A 7 7 0 0 1 86 44 V 58.5 Q 86 61.8 83.7 64.1 L 64.1 83.7 Q 61.8 86 58.5 86 H 44 A 7 7 0 0 1 44 72 H 54.5 Q 56.5 72 57.9 70.6 L 70.6 57.9 Q 72 56.5 72 54.5 V 44 A 7 7 0 0 1 79 37 Z';

/**
 * Official PointZero symbol — exact geometric mark with chamfered brackets and diagonal datum bar.
 */
export const PointZeroMark: React.FC<MarkProps> = ({
  size = 24,
  variant = 'blue',
  className,
}) => {
  const uid = useId().replace(/:/g, '');
  const diagGradId = `pz-diag-${uid}`;
  const bracketGradId = `pz-bracket-${uid}`;

  if (variant === 'tile') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 100 100"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={diagGradId} x1="22" y1="78" x2="78" y2="18" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#0F6BF2" />
            <stop offset="50%" stopColor="#3B9BFF" />
            <stop offset="100%" stopColor="#1868DB" />
          </linearGradient>
          <linearGradient id={bracketGradId} x1="14" y1="14" x2="86" y2="86" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#1A75FF" />
            <stop offset="100%" stopColor="#0D5BD9" />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="96" height="96" rx="22" fill="#0B2D6B" />
        <g transform="translate(8 8) scale(0.84)">
          <path d={BRACKET_TOP_LEFT} fill={`url(#${bracketGradId})`} />
          <path d={DIAGONAL_BAR} fill={`url(#${diagGradId})`} />
          <path d={BRACKET_BOTTOM_RIGHT} fill={`url(#${bracketGradId})`} />
        </g>
      </svg>
    );
  }

  if (variant === 'blue') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 100 100"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={diagGradId} x1="22" y1="78" x2="78" y2="18" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#0B63E5" />
            <stop offset="48%" stopColor="#298DFF" />
            <stop offset="100%" stopColor="#0D6EFD" />
          </linearGradient>
          <linearGradient id={bracketGradId} x1="14" y1="14" x2="86" y2="86" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#0E6DF2" />
            <stop offset="100%" stopColor="#0958D9" />
          </linearGradient>
        </defs>
        <path d={BRACKET_TOP_LEFT} fill={`url(#${bracketGradId})`} />
        <path d={DIAGONAL_BAR} fill={`url(#${diagGradId})`} />
        <path d={BRACKET_BOTTOM_RIGHT} fill={`url(#${bracketGradId})`} />
      </svg>
    );
  }

  const bracketFill =
    variant === 'white'
      ? '#FFFFFF'
      : variant === 'dark'
        ? '#0B2D6B'
        : '#292A2E';

  const diagFill =
    variant === 'white'
      ? '#DBEAFE'
      : variant === 'dark'
        ? '#1868DB'
        : '#52555E';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <path d={BRACKET_TOP_LEFT} fill={bracketFill} />
      <path d={DIAGONAL_BAR} fill={diagFill} />
      <path d={BRACKET_BOTTOM_RIGHT} fill={bracketFill} />
    </svg>
  );
};

export interface LogoProps {
  variant?: 'light' | 'dark' | 'tile';
  layout?: 'horizontal' | 'stacked';
  size?: 'xs' | 'sm' | 'md' | 'lg';
  showTagline?: boolean;
}

const SIZE_MAP = {
  xs: { mark: 18, fontSize: 13.5, gap: 6 },
  sm: { mark: 24, fontSize: 16, gap: 8 },
  md: { mark: 30, fontSize: 19.5, gap: 10 },
  lg: { mark: 42, fontSize: 26, gap: 12 },
};

/**
 * Full PointZero brand lockup supporting horizontal, stacked, light, dark, and app-tile variants.
 */
export const PointZeroLogo: React.FC<LogoProps> = ({
  variant = 'light',
  layout = 'horizontal',
  size = 'sm',
  showTagline = false,
}) => {
  const dims = SIZE_MAP[size];
  const pointColor = variant === 'dark' ? '#FFFFFF' : '#0B2D6B';
  const zeroColor = variant === 'dark' ? '#60A5FA' : '#1868DB';
  const taglineColor = variant === 'dark' ? '#BFDBFE' : '#44546F';
  const markVariant: MarkProps['variant'] = variant === 'tile' ? 'tile' : 'blue';

  const wordmark = (
    <span
      className="pz-brand-wordmark"
      style={{
        fontSize: dims.fontSize,
        fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
        letterSpacing: '-0.03em',
      }}
    >
      <span style={{ color: pointColor, fontWeight: 700 }}>Point</span>
      <span style={{ color: zeroColor, fontWeight: 500 }}>Zero</span>
    </span>
  );

  if (layout === 'stacked') {
    return (
      <span
        className="pz-brand-lockup is-stacked"
        style={{
          display: 'inline-flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: dims.gap * 0.7,
          textAlign: 'center',
        }}
      >
        <PointZeroMark size={dims.mark * 1.15} variant={markVariant} />
        <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', lineHeight: 1.05 }}>
          {wordmark}
          {showTagline && (
            <span
              style={{
                fontSize: 10.5,
                fontWeight: 500,
                color: taglineColor,
                marginTop: 4,
              }}
            >
              Engineering Operations Assurance for Jira
            </span>
          )}
        </span>
      </span>
    );
  }

  return (
    <span
      className="pz-brand-lockup"
      style={{ display: 'inline-flex', alignItems: 'center', gap: dims.gap }}
    >
      <PointZeroMark size={dims.mark} variant={markVariant} />
      <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.05 }}>
        {wordmark}
        {showTagline && (
          <span
            style={{
              fontSize: 10.5,
              fontWeight: 500,
              color: taglineColor,
              marginTop: 2,
            }}
          >
            Engineering Operations Assurance for Jira
          </span>
        )}
      </span>
    </span>
  );
};

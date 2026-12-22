import React from 'react';

interface IconProps {
  size?: number;
  className?: string;
  color?: string;
}

/**
 * Assess → Decide → Execute → Recover workflow icons + Assessment pillar icons.
 * Precision 1.75px stroke geometry harmonized with Atlassian UI conventions.
 */
export const AssessIcon: React.FC<IconProps> = ({
  size = 16,
  className,
  color = 'currentColor',
}) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <circle cx="9" cy="9" r="6" stroke={color} strokeWidth="1.6" />
    <path d="M6.5 9.2L8.2 10.9L11.8 7.3" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M13.5 13.5L17 17" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);

export const DecideIcon: React.FC<IconProps> = ({
  size = 16,
  className,
  color = 'currentColor',
}) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <path d="M10 2.5L17 6.2V10.5C17 14.3 14 16.9 10 18C6 16.9 3 14.3 3 10.5V6.2L10 2.5Z" stroke={color} strokeWidth="1.6" strokeLinejoin="round" />
    <path d="M7.2 10.2L9.2 12.2L13 8.2" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const ExecuteIcon: React.FC<IconProps> = ({
  size = 16,
  className,
  color = 'currentColor',
}) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <rect x="2.5" y="4" width="15" height="12" rx="2.5" stroke={color} strokeWidth="1.6" />
    <path d="M6 10H9L10.5 7.2L12.2 12.8L13.5 10H15.5" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const RecoverIcon: React.FC<IconProps> = ({
  size = 16,
  className,
  color = 'currentColor',
}) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <path d="M4.5 9.5C4.5 6.46 6.96 4 10 4C12.3 4 14.27 5.4 15.1 7.4" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
    <path d="M15.5 10.5C15.5 13.54 13.04 16 10 16C7.7 16 5.73 14.6 4.9 12.6" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
    <path d="M15.5 4.5V7.8H12.2" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="10" cy="10" r="1.6" fill={color} />
  </svg>
);

export const FeasibilityIcon: React.FC<IconProps> = ({
  size = 16,
  className,
  color = '#1868DB',
}) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <circle cx="4.5" cy="5.5" r="2" stroke={color} strokeWidth="1.6" />
    <circle cx="15.5" cy="5.5" r="2" stroke={color} strokeWidth="1.6" />
    <circle cx="10" cy="14.5" r="2" stroke={color} strokeWidth="1.6" />
    <path d="M6.3 6.5L8.9 12.7M13.7 6.5L11.1 12.7M6.5 5.5H13.5" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

export const SafetyIcon: React.FC<IconProps> = ({
  size = 16,
  className,
  color = '#0B2D6B',
}) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <path d="M3 10H17" stroke={color} strokeWidth="1.4" strokeDasharray="2.5 2.5" />
    <rect x="5" y="5" width="10" height="10" rx="2" stroke={color} strokeWidth="1.6" />
    <circle cx="10" cy="10" r="2" fill={color} />
  </svg>
);

export const RecoverabilityIcon: React.FC<IconProps> = ({
  size = 16,
  className,
  color = '#1868DB',
}) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <path d="M6 7L3 10L6 13" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M3.5 10H13C15.2 10 17 11.8 17 14V14.5" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
    <circle cx="13.5" cy="5.5" r="1.8" stroke={color} strokeWidth="1.5" />
  </svg>
);

/**
 * Restrained architectural graphic motifs used across the Brand Showcase and surface headers.
 */
export const DependencyVectorMotif: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 220 84" fill="none" className={className} aria-hidden="true">
    <line x1="18" y1="62" x2="72" y2="28" stroke="#1868DB" strokeWidth="1.75" />
    <line x1="72" y1="28" x2="136" y2="28" stroke="#0B2D6B" strokeWidth="1.75" />
    <line x1="136" y1="28" x2="196" y2="54" stroke="#1868DB" strokeWidth="1.75" strokeDasharray="4 3" />
    <line x1="72" y1="28" x2="136" y2="62" stroke="#C2D9FF" strokeWidth="1.5" />
    <circle cx="18" cy="62" r="4.5" fill="#FFFFFF" stroke="#1868DB" strokeWidth="2" />
    <circle cx="72" cy="28" r="5" fill="#1868DB" />
    <circle cx="136" cy="28" r="5" fill="#0B2D6B" />
    <circle cx="136" cy="62" r="4" fill="#E6F0FF" stroke="#1868DB" strokeWidth="1.5" />
    <circle cx="196" cy="54" r="4.5" fill="#FFFFFF" stroke="#1868DB" strokeWidth="2" />
  </svg>
);

export const ZeroPointDatumMotif: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 180 84" fill="none" className={className} aria-hidden="true">
    <line x1="14" y1="42" x2="166" y2="42" stroke="#C2D9FF" strokeWidth="1" />
    <line x1="90" y1="8" x2="90" y2="76" stroke="#C2D9FF" strokeWidth="1" />
    <circle cx="90" cy="42" r="26" stroke="#E6F0FF" strokeWidth="1.5" />
    <circle cx="90" cy="42" r="14" stroke="#1868DB" strokeWidth="1.5" strokeDasharray="3 3" />
    <circle cx="90" cy="42" r="4" fill="#0B2D6B" />
    <path d="M54 58L90 42L134 22" stroke="#1868DB" strokeWidth="1.6" strokeLinecap="round" />
    <circle cx="134" cy="22" r="3" fill="#1868DB" />
  </svg>
);

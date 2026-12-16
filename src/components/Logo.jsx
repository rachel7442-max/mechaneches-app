import React from 'react';

/** App logo: a calendar page with a check mark. */
export default function Logo({ size = 38 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <rect width="40" height="40" rx="10" fill="#3b82c4" />
      <rect x="9" y="10" width="22" height="21" rx="3" fill="#fff" />
      <rect x="9" y="10" width="22" height="6" rx="3" fill="#cfe2f6" />
      <path d="m14.5 23.5 3.5 3.5 7.5-7.5" fill="none" stroke="#1d4f8f" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

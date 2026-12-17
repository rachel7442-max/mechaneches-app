import React, { useState } from 'react';

/** The school logo (stored with the data, /api/logo). Shows nothing if no logo was set. */
export default function SchoolLogo({ className = '', fallback = null }) {
  const [ok, setOk] = useState(true);
  if (!ok) return fallback;
  return <img src="/api/logo" alt="" className={`school-logo ${className}`} onError={() => setOk(false)} />;
}

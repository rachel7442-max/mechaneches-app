import React, { useState } from 'react';

/** The school logo (stored with the data, /api/logo). kind: '' = colour, 'print' = black and white (printouts),
 *  'light' = white on transparent (the dark sidebar). Shows nothing if no logo was set. */
export default function SchoolLogo({ className = '', fallback = null, kind = '' }) {
  const [ok, setOk] = useState(true);
  if (!ok) return fallback;
  return <img src={kind ? `/api/logo?kind=${kind}` : '/api/logo'} alt="" className={`school-logo ${className}`} onError={() => setOk(false)} />;
}

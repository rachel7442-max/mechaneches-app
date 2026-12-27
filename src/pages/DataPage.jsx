import React from 'react';
import Mechanchos from './Mechanchos.jsx';
import { RoomsCard } from './Rooms.jsx';
import { Users, MyPassword, Health, DataCheck, Backups, OfficeAddress } from './Settings.jsx';

// Sidebar "Data" under System (USER, Dec 2026): Mechanchos, rooms, office staff and backups (moved here from Setup).
// (The old "Data" page with the downloads is now "Exports", pages/Data.jsx.)
const TABS = [
  { key: 'mechanchos', label: 'Mechanchos' },
  { key: 'rooms', label: 'Rooms' },
  { key: 'staff', label: 'Office staff' },
  { key: 'backups', label: 'Backups' },
];

export default function DataPage({ user, sub }) {
  const tab = TABS.some(t => t.key === sub) ? sub : 'mechanchos';
  return (
    <>
      <div className="page-head"><div><h1>Data</h1></div></div>
      <OfficeAddress />
      <div className="tabs settings-tabs" role="tablist">
        {TABS.map(t => (
          <a key={t.key} role="tab" aria-selected={tab === t.key} className={`tab-link${tab === t.key ? ' active' : ''}`} href={`#/data/${t.key}`}>{t.label}</a>
        ))}
      </div>
      <div className="settings-pane">
        {tab === 'mechanchos' && <Mechanchos />}
        {tab === 'rooms' && <RoomsCard />}
        {tab === 'staff' && <><Users me={user} /><MyPassword /></>}
        {tab === 'backups' && <><Health /><DataCheck /><Backups /></>}
      </div>
    </>
  );
}

// Data page (USER, Dec 2026): the girls' pages printout, the picture page and the girls list that were uploaded
// at the start of the year.
import React, { useEffect, useState } from 'react';
import Icon from '../components/Icon.jsx';
import { formatDateTime } from '../api.js';
import { useLoad, ErrorBox, Loading } from '../components/ui.jsx';
import { PhotosForm } from '../components/Photos.jsx';
import { PastYearsCard } from './SchoolYear.jsx';

const kb = n => n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

function FileLine({ f }) {
  if (!f) return <p className="muted">Not uploaded yet</p>;
  if (f.saving) return <p className="muted">Saving…</p>;
  return <p>{f.name}<br /><span className="muted small-text">{formatDateTime(f.uploadedAt)}{f.uploadedBy ? ` · ${f.uploadedBy}` : ''} · {kb(f.size)}</span></p>;
}

export default function Data() {
  const { data, error, reload } = useLoad('/api/files');
  const [photosOpen, setPhotosOpen] = useState(false);
  const saving = Object.values(data?.files || {}).some(f => f.saving);
  useEffect(() => {   // a big file is still going online: look again every 5 seconds
    if (!saving) return undefined;
    const t = setInterval(reload, 5000);
    return () => clearInterval(t);
  }, [saving, reload]);

  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const { files } = data;

  return (
    <>
      <div className="page-head"><div><h1>Data</h1></div></div>
      <div className="doc-grid">
        <div className="card doc-card">
          <h3>Girls' pages</h3>
          <p className="muted">{data.girls} girls · {data.photos} photos</p>
          <a className="btn primary" href="#/print/girls"><Icon name="print" size={18} /> Print</a>
        </div>

        <div className="card doc-card">
          <h3>Picture page</h3>
          <FileLine f={files.pictures} />
          <div className="doc-actions">
            <button className="primary" onClick={() => setPhotosOpen(true)}><Icon name="import" size={18} /> Upload</button>
            {files.pictures && !files.pictures.saving && <a className="btn" href="/api/files/pictures" download><Icon name="download" size={18} /> Download</a>}
          </div>
        </div>

        <div className="card doc-card">
          <h3>Girls list</h3>
          <FileLine f={files.students} />
          <div className="doc-actions">
            {files.students && !files.students.saving && <a className="btn" href="/api/files/students" download><Icon name="download" size={18} /> Download</a>}
            <a className="btn" href="#/settings/year">New school year</a>
          </div>
        </div>

      </div>
      <div style={{ marginTop: 20 }}><PastYearsCard /></div>
      {photosOpen && <PhotosForm onClose={() => setPhotosOpen(false)} onSaved={() => { setPhotosOpen(false); reload(); }} />}
    </>
  );
}

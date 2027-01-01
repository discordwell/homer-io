import { useState, useRef } from 'react';
import Papa from 'papaparse';
import { Modal } from './Modal.js';
import { readOrders } from './orders/read-file.js';
import { C, F, alpha } from '../theme.js';

const COLUMN: Record<string, string> = { packages: 'parcels', notes: 'note', time_window_start: 'from', time_window_end: 'until', gift_message: 'card', sender_name: 'sender', external_id: 'order', service_duration: 'minutes' };

interface CsvImportWizardProps {
  open: boolean;
  onClose: () => void;
  onImport: (rows: Record<string, string>[]) => Promise<void>;
}

export function CsvImportWizard({ open, onClose, onImport }: CsvImportWizardProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [unused, setUnused] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  function handleFile(file: File) {
    setError('');
    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      complete: (result) => {
        if (result.errors.length > 0) {
          setError(`Parse error: ${result.errors[0].message}`);
          return;
        }
        const data = result.data as Record<string, string>[];
        if (data.length === 0) { setError('CSV file is empty'); return; }
        const read = readOrders(data);
        if (read.missing.length) { setError(`This file has no column for ${read.missing.join(', ')}.`); return; }
        setHeaders([...new Set(read.rows.slice(0, 50).flatMap((r) => Object.keys(r)))]);
        setUnused(read.unused);
        setRows(read.rows);
        setStep(2);
      },
    });
  }

  async function handleImport() {
    setImporting(true);
    try {
      await onImport(rows);
      setStep(3);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setImporting(false);
    }
  }

  function handleClose() {
    setStep(1);
    setRows([]);
    setHeaders([]);
    setError('');
    onClose();
  }

  return (
    <Modal open={open} onClose={handleClose} title="Orders from a file" size="lg">
      {error && (
        <div style={{
          background: alpha(C.red, 0.1), border: `1px solid ${C.red}`,
          color: C.red, padding: 12, borderRadius: 8, marginBottom: 16, fontSize: 14,
        }}>{error}</div>
      )}

      {step === 1 && (
        <div>
          <div style={{
            border: `2px dashed ${C.borderStrong}`, borderRadius: 12, padding: 48,
            textAlign: 'center', cursor: 'pointer',
          }}
            onClick={() => fileRef.current?.click()}
            onDragOver={e => e.preventDefault()}
            onDrop={e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) handleFile(f); }}
          >
            <p style={{ color: C.text, fontSize: 16, fontWeight: 600 }}>Drop a CSV file here, or choose one</p>
            <p style={{ color: C.dim, fontSize: 12, marginTop: 8 }}>
              Name, street, city, state, zip. If you have them: phone, parcels, date, from, until, note, card message.
            </p>
          </div>
          <input ref={fileRef} type="file" accept=".csv" style={{ display: 'none' }}
            onChange={e => { const f = e.target.files?.[0]; if (f) handleFile(f); }} />
        </div>
      )}

      {step === 2 && (
        <div>
          <p style={{ color: C.dim, fontSize: 14, marginBottom: 12 }}>
            {rows.length} {rows.length === 1 ? 'order' : 'orders'} in this file{unused.length > 0 && `. Not used: ${unused.join(', ')}`}
          </p>
          <div style={{ overflowX: 'auto', maxHeight: 300, marginBottom: 20 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, fontFamily: F.mono }}>
              <thead>
                <tr>{headers.map(h => (
                  <th key={h} style={{ padding: '6px 8px', textAlign: 'left', color: C.dim, borderBottom: `1px solid ${C.borderStrong}`, whiteSpace: 'nowrap' }}>{COLUMN[h] ?? h}</th>
                ))}</tr>
              </thead>
              <tbody>
                {rows.slice(0, 10).map((row, i) => (
                  <tr key={i}>{headers.map(h => (
                    <td key={h} style={{ padding: '6px 8px', color: C.text, borderBottom: `1px solid ${C.border}`, whiteSpace: 'nowrap' }}>{h.startsWith('time_window') && row[h] ? new Date(row[h]).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : row[h]}</td>
                  ))}</tr>
                ))}
              </tbody>
            </table>
            {rows.length > 10 && <p style={{ color: C.dim, fontSize: 12, marginTop: 8 }}>...and {rows.length - 10} more rows</p>}
          </div>
          <div style={{ display: 'flex', gap: 12, justifyContent: 'flex-end' }}>
            <button onClick={() => setStep(1)} style={{
              padding: '8px 20px', borderRadius: 8, background: C.bg3,
              border: `1px solid ${C.borderStrong}`, color: C.dim, cursor: 'pointer', fontFamily: F.body,
            }}>Back</button>
            <button onClick={handleImport} disabled={importing} style={{
              padding: '8px 20px', borderRadius: 8, background: C.accent,
              border: 'none', color: '#000', cursor: importing ? 'wait' : 'pointer',
              fontFamily: F.body, fontWeight: 600, opacity: importing ? 0.7 : 1,
            }}>{importing ? 'Adding' : `Add ${rows.length} ${rows.length === 1 ? 'order' : 'orders'}`}</button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div style={{ textAlign: 'center', padding: 24 }}>
          <p style={{ color: C.text, fontSize: 16, marginBottom: 20 }}>{rows.length} {rows.length === 1 ? 'order' : 'orders'} added. Their addresses are being looked up.</p>
          <button onClick={handleClose} style={{
            padding: '10px 24px', borderRadius: 8, background: C.accent,
            border: 'none', color: '#000', cursor: 'pointer', fontFamily: F.body, fontWeight: 600,
          }}>Done</button>
        </div>
      )}
    </Modal>
  );
}

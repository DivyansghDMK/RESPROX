import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import TherapyModes from '../components/TherapyModes';
import { problems, MODES } from '../services/therapyModes';

// /bipap: the BiPAP settings screen with sample values, for seeing and
// trying the design without a BiPAP machine. Nothing here talks to the
// server; a real machine opens at /bipap/<serial>.

const SAMPLE = {
  CPAP: { pressure: 12, ramp: 15, aflex: 1 },
  AUTO: { minPressure: 5, maxPressure: 12, ramp: 15, aflex: 1 },
  S:    { ipap: 14, epap: 6, startEpap: 4, tMin: 0.8, tMax: 1.6, sensitivity: 3, riseTimeMs: 350 },
  ST:   { ipap: 14, epap: 6, startEpap: 4, backupRate: 12, tMin: 0.8, tMax: 1.6, sensitivity: 3, riseTimeMs: 350 },
  T:    { ipap: 14, epap: 6, startEpap: 4, respiRate: 14, tMin: 1.2, riseTimeMs: 300 },
  VAPS: { maxIpap: 20, minIpap: 6, epap: 6, respiRate: 14, tMin: 0.8, tMax: 1.6, sensitivity: 3, riseTimeMs: 350, heightCm: 170, tidalVolumeMl: 500 },
};

export default function BipapPreview() {
  const navigate = useNavigate();
  const [mode, setMode] = useState('S');
  const [values, setValues] = useState(SAMPLE);
  const [locked, setLocked] = useState(false);
  const [serial, setSerial] = useState('');

  const group = MODES.find((m) => m.id === mode)?.group;
  const count = group ? Object.keys(problems(group, values[group], SAMPLE[group])).length : 0;
  const edited = JSON.stringify(values) !== JSON.stringify(SAMPLE);

  const open = (e) => {
    e.preventDefault();
    const s = serial.trim();
    if (s) navigate(`/bipap/${encodeURIComponent(s)}`);
  };

  return (
    <div className="dashboard-main-content" style={{ width: '100%', padding: '20px 24px', maxWidth: 1100, margin: '0 auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 900, color: 'var(--text)' }}>BiPAP screen</h1>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--muted)' }}>
            Sample values, not a real machine. Nothing here is sent to a device.
          </p>
        </div>
        <form onSubmit={open} style={{ display: 'flex', gap: 8 }}>
          <input className="admin-input" value={serial} onChange={(e) => setSerial(e.target.value)}
            placeholder="BiPAP serial number" aria-label="BiPAP serial number"
            style={{ padding: '9px 12px', borderRadius: 10, border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)', minWidth: 200 }} />
          <button type="submit" className="admin-page-btn" disabled={!serial.trim()}>Open machine</button>
        </form>
      </div>

      <div style={{ background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 18, padding: 22 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
          <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.6px' }}>Therapy Settings</div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: 'var(--muted)', cursor: 'pointer' }}>
            <input type="checkbox" checked={locked} onChange={(e) => setLocked(e.target.checked)} /> Show as therapy running
          </label>
        </div>

        <TherapyModes
          mode={mode}
          onMode={setMode}
          deviceMode="S"
          values={values}
          base={SAMPLE}
          locked={locked ? { note: 'Stop therapy to change mode', card: 'Locked during therapy\nStop therapy on the device to edit' } : null}
          onChange={(g, next) => setValues((v) => ({ ...v, [g]: next }))}
        />

        <div className="dashboard-save-bar" style={{ display: 'flex', gap: 10, marginTop: 20, paddingTop: 16, borderTop: '1px solid var(--line)' }}>
          <button type="button" onClick={() => setValues(SAMPLE)} disabled={!edited}
            style={{ padding: '11px 22px', borderRadius: 10, fontWeight: 700, fontSize: 13, background: 'var(--panel)', border: '1px solid var(--line)', color: 'var(--muted)', cursor: edited ? 'pointer' : 'not-allowed', opacity: edited ? 1 : 0.5 }}>
            Reset to sample
          </button>
          <div style={{ flex: 1, padding: '11px 22px', borderRadius: 10, fontWeight: 800, fontSize: 14, background: 'var(--bg-e2e8f0)', color: 'var(--fg-94a3b8)', textAlign: 'center' }}>
            {count > 0 ? `Fix ${count} value${count === 1 ? '' : 's'} above to apply changes` : 'Preview only: open a machine to push settings'}
          </div>
        </div>
      </div>
    </div>
  );
}

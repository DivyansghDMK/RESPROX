import React from 'react';
import { formatRamp, stepRamp } from '../services/ramp';
import { MinusIcon, PlusIcon } from './Icons';

// Therapy settings for a CPAP machine: CPAP and Auto CPAP only. This is the
// device page's original settings block, moved here unchanged so BiPAP
// machines can have their own (TherapyModes).
//
// The page owns the draft; this only shows and edits it.

const CpapIcon = () => (
  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <path d="M3 12h18M3 6h18M3 18h12"/>
  </svg>
);
const AutoIcon = () => (
  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>
  </svg>
);


const fmt1 = (v) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v).toFixed(1) : '—');

export default function CpapSettings({ device, mode, setMode, pressure, setPressure, minPressure, setMinPressure,
  maxPressure, setMaxPressure, aflex, setAflex, ramp, setRamp }) {
  return (
    <>
      {/* Mode Toggle */}
      <div style={{ display: 'flex', gap: 10, marginBottom: 22, background: 'var(--panel-strong)', borderRadius: 12, padding: 6, border: '1px solid var(--line)' }}>
        {['CPAP', 'AUTO CPAP'].map(m => (
          <button key={m} onClick={() => setMode(m)}
            style={{
              flex: 1, padding: '10px', borderRadius: 8, fontWeight: 700, fontSize: 13,
              border: 'none', cursor: 'pointer', transition: 'all 0.25s',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7,
              background: mode === m ? 'var(--brand-gradient)' : 'transparent',
              color: mode === m ? '#fff' : 'var(--muted)',
              boxShadow: mode === m ? '0 2px 12px rgba(13,125,230,0.25)' : 'none',
            }}>
            {m === 'CPAP' ? <CpapIcon/> : <AutoIcon/>} {m}
          </button>
        ))}
      </div>

      {(() => {
        const maxLimit = 20;
        const s0 = device.settings;
        const reported = mode === 'CPAP'
          ? s0.pressure != null && s0.ramp != null && s0.aflex != null
          : mode === 'AUTO CPAP' && s0.min_pressure != null && s0.max_pressure != null && s0.aflex != null && s0.ramp != null;
        if (!reported) {
          return (
            <div className="therapy-lock-note" role="status">
              {mode
                ? <><strong>Not reported by the device.</strong> It has not sent its {mode} settings, so they can't be shown or changed here.</>
                : <><strong>Mode not reported.</strong> The device has not said which therapy mode it is in. Choose a mode above to see its settings.</>}
            </div>
          );
        }

        return mode === 'CPAP' ? (
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <div style={fieldLabel}>Fixed Pressure</div>
              <span style={modeBadge}>Fixed Mode (Range: 4–{maxLimit} cmH₂O)</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 12, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <button aria-label="Decrease pressure" onClick={() => setPressure(v => Math.max(4, +(v - 0.1).toFixed(1)))} style={stepBtn}><MinusIcon/></button>
                <div style={{ textAlign: 'center', minWidth: 110 }}>
                  <span style={{ fontSize: 32, fontWeight: 900, color: 'var(--accent)' }}>{fmt1(pressure)}</span>
                  <span style={{ fontSize: 14, color: 'var(--fg-64748b)', marginLeft: 4 }}>cmH₂O</span>
                  {device.settings.pressure !== pressure && <div style={{ ...changedTag, display: 'block', margin: '2px auto 0' }}>was {fmt1(device.settings.pressure)}</div>}
                </div>
                <button aria-label="Increase pressure" onClick={() => setPressure(v => Math.min(maxLimit, +(v + 0.1).toFixed(1)))} style={stepBtn}><PlusIcon/></button>
              </div>
              <div style={{ flex: '1 1 200px', minWidth: 150 }}>
                <StyledSlider value={Math.min(pressure, maxLimit)} min={4} max={maxLimit} step={0.1} onChange={setPressure} label="Pressure"/>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, paddingTop: 14, borderTop: '1px solid var(--line)', flexWrap: 'wrap' }}>
              <span style={fieldLabel}>Ramp Time</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <button aria-label="Decrease ramp time" onClick={() => setRamp(v => stepRamp(v, -1))} style={stepBtn}><MinusIcon/></button>
                <span style={{ fontWeight: 800, fontSize: 16, color: 'var(--fg-163257)', minWidth: 110, textAlign: 'center' }}>{formatRamp(ramp)}</span>
                <button aria-label="Increase ramp time" onClick={() => setRamp(v => stepRamp(v, 1))} style={stepBtn}><PlusIcon/></button>
              </div>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>Off, Auto, or 5 to 45 min</span>
              {device.settings.ramp !== ramp && <span style={changedTag}>was {formatRamp(device.settings.ramp)}</span>}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, paddingTop: 14, marginTop: 14, borderTop: '1px solid var(--line)', flexWrap: 'wrap' }}>
              <span style={fieldLabel}>Aflex (EPR)</span>
              <div style={{ display: 'flex', gap: 8, flex: '1 1 220px', maxWidth: 320 }}>
                {['Off', '1', '2', '3'].map((lbl, idx) => (
                  <button key={lbl} onClick={() => setAflex(idx)} style={{ flex: 1, padding: '10px 4px', borderRadius: 8, fontSize: 13, fontWeight: 700, border: '1.5px solid', cursor: 'pointer', transition: 'all 0.2s', borderColor: aflex === idx ? 'transparent' : 'var(--line)', background: aflex === idx ? 'var(--brand-gradient)' : 'var(--panel)', color: aflex === idx ? '#fff' : 'var(--muted)' }}>{lbl}</button>
                ))}
              </div>
              {device.settings.aflex !== aflex && <span style={changedTag}>was {device.settings.aflex === 0 ? 'Off' : device.settings.aflex}</span>}
            </div>
          </div>
        ) : (
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
              <div style={fieldLabel}>{mode === 'BiPAP' ? 'BiPAP Settings' : 'Auto CPAP Settings'}</div>
              <span style={{ ...modeBadge, background: 'var(--bg-e0f2fe)', color: 'var(--fg-0369a1)' }}>Auto Adjusting (Range: 4–{maxLimit} cmH₂O)</span>
            </div>
            <div className="dashboard-two-col" style={{ gap: 20, marginBottom: 16 }}>
              {[
                { label: 'Min Pressure', val: Math.min(minPressure, maxPressure), changed: device.settings.min_pressure !== minPressure, was: device.settings.min_pressure, dec: () => setMinPressure(v => Math.max(4, +(v - 0.1).toFixed(1))), inc: () => setMinPressure(v => Math.min(maxPressure, +(v + 0.1).toFixed(1))), sliderMax: maxLimit, onChange: (v) => setMinPressure(Math.min(v, maxPressure)) },
                { label: 'Max Pressure', val: Math.min(maxPressure, maxLimit), changed: device.settings.max_pressure !== maxPressure, was: device.settings.max_pressure, dec: () => setMaxPressure(v => Math.max(minPressure, +(v - 0.1).toFixed(1))), inc: () => setMaxPressure(v => Math.min(maxLimit, +(v + 0.1).toFixed(1))), sliderMax: maxLimit, onChange: (v) => setMaxPressure(Math.max(v, minPressure)) },
              ].map(({ label, val, changed, was, dec, inc, sliderMax, onChange }) => (
                <div key={label}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--muted)', marginBottom: 8 }}>{label}</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                    <button aria-label={`Decrease ${label}`} onClick={dec} style={stepBtn}><MinusIcon/></button>
                    <span style={{ fontSize: 26, fontWeight: 900, color: 'var(--fg-163257)' }}>{fmt1(val)}</span>
                    <span style={{ fontSize: 12, color: 'var(--fg-64748b)' }}>cmH₂O</span>
                    <button aria-label={`Increase ${label}`} onClick={inc} style={stepBtn}><PlusIcon/></button>
                    {changed && <span style={changedTag}>was {fmt1(was)}</span>}
                  </div>
                  <StyledSlider value={val} min={4} max={sliderMax} step={0.1} onChange={onChange} label={label}/>
                </div>
              ))}
            </div>
            <div className="dashboard-two-col" style={{ gap: 20, paddingTop: 14, borderTop: '1px solid var(--line)' }}>
              <div>
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--muted)', marginBottom: 8 }}>Aflex (EPR)</div>
                <div style={{ display: 'flex', gap: 8 }}>
                  {['Off', '1', '2', '3'].map((lbl, idx) => (
                    <button key={lbl} onClick={() => setAflex(idx)} style={{ flex: 1, padding: '10px 4px', borderRadius: 8, fontSize: 13, fontWeight: 700, border: '1.5px solid', cursor: 'pointer', transition: 'all 0.2s', borderColor: aflex === idx ? 'transparent' : 'var(--line)', background: aflex === idx ? 'var(--brand-gradient)' : 'var(--panel)', color: aflex === idx ? '#fff' : 'var(--muted)' }}>{lbl}</button>
                  ))}
                </div>
                {device.settings.aflex !== aflex && <div style={{ ...changedTag, marginTop: 4 }}>was: {device.settings.aflex}</div>}
              </div>
              <div>
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--muted)', marginBottom: 8 }}>Ramp Time</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <button aria-label="Decrease ramp time" onClick={() => setRamp(v => stepRamp(v, -1))} style={stepBtn}><MinusIcon/></button>
                  <span style={{ fontWeight: 800, fontSize: 15, color: 'var(--fg-163257)', minWidth: 100, textAlign: 'center' }}>{formatRamp(ramp)}</span>
                  <button aria-label="Increase ramp time" onClick={() => setRamp(v => stepRamp(v, 1))} style={stepBtn}><PlusIcon/></button>
                  {device.settings.ramp !== ramp && <span style={changedTag}>was {formatRamp(device.settings.ramp)}</span>}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

    </>
  );
}

// ── Styled Slider ─────────────────────────────────────────────────────────────
const StyledSlider = React.memo(function StyledSlider({ value, min, max, step, onChange, label }) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div>
      <input type="range" min={min} max={max} step={step} value={value}
        onChange={e => onChange(parseFloat(e.target.value))}
        className="custom-range-slider"
        style={{ '--progress': `${pct}%`, width: '100%' }}
        aria-label={label}
      />
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: 'var(--fg-94a3b8)', marginTop: 1 }}>
        <span>{min}</span>
        <span>Range: {min}–{max} cmH₂O</span>
        <span>{max}</span>
      </div>
    </div>
  );
});

const fieldLabel   = { fontSize: 13, fontWeight: 800, color: 'var(--text)' };
const modeBadge    = { fontSize: 10, fontWeight: 700, padding: '3px 9px', borderRadius: 20, background: 'var(--bg-e8f4fd)', color: 'var(--accent)' };
const stepBtn      = {
  width: 34, height: 34, borderRadius: 8, border: '1px solid var(--line, var(--bd-e2e8f0))',
  background: 'var(--panel, var(--abg-f8fafc))', color: 'var(--text)', cursor: 'pointer',
  display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'all 0.15s',
  flexShrink: 0,
};
const changedTag   = {
  display: 'inline-block', fontSize: 10, fontWeight: 700,
  background: 'var(--bg-fef9c3)', color: 'var(--afg-a16207)',
  padding: '2px 7px', borderRadius: 6, marginLeft: 4,
};


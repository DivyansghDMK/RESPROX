import React, { useId } from 'react';
import { MODES, FIELDS, fmt, isReported, summary, waveform, stepField, setField, problems } from '../services/therapyModes';
import { formatRamp, stepRamp } from '../services/ramp';
import './TherapyModes.css';

// The therapy settings block of the device page: six mode chips, a pressure
// card with a sketch of the breath, then the settings that belong to the mode.
// It edits a draft only; the page owns saving.
//
//   values   { CPAP: {...}, AUTO: {...}, S: {...}, ST, T, VAPS }  the draft
//   base     same shape: what the device last reported
//   onChange (group, nextValuesForGroup)
//   locked   null, or { note, card }: why nothing can be changed now; note
//            sits under the chips, card is laid over each card
//   status   null | 'switching' | 'no-response'  the last mode switch

const SPEC = {
  CPAP: { title: 'CPAP', readouts: ['pressure'], dials: ['pressure'], extras: [], breath: [], comfort: true },
  AUTO: { title: 'Auto CPAP', readouts: ['minPressure', 'maxPressure'], dials: ['minPressure', 'maxPressure'], extras: [], breath: [], comfort: true },
  S:    { title: 'BiPAP S', readouts: ['ipap', 'epap', 'ps'], dials: ['ipap', 'epap'], extras: ['startEpap'], breath: ['tMin', 'tMax', 'sensitivity', 'riseTimeMs'] },
  ST:   { title: 'BiPAP ST', readouts: ['ipap', 'epap', 'ps'], dials: ['ipap', 'epap'], extras: ['startEpap', 'backupRate'], breath: ['tMin', 'tMax', 'sensitivity', 'riseTimeMs'] },
  T:    { title: 'BiPAP T', readouts: ['ipap', 'epap', 'ps'], dials: ['ipap', 'epap'], extras: ['startEpap', 'respiRate'], breath: ['tMin', 'riseTimeMs'] },
  VAPS: { title: 'VAPS', readouts: ['maxIpap', 'minIpap', 'epap', 'tidalVolumeMl'], dials: ['maxIpap', 'minIpap', 'epap'], extras: ['tidalVolumeMl', 'heightCm', 'respiRate'], breath: ['tMin', 'tMax', 'sensitivity', 'riseTimeMs'] },
};

// Labels that read better in context than the field's own name.
const LABELS = {
  T: { tMin: 'Inspiratory time' },
};

const HINTS = {
  startEpap: 'Gentler pressure at the start of therapy, rising to EPAP',
  backupRate: 'Breaths given when the patient does not trigger one. 0 turns it off.',
  respiRate: 'Breaths the machine delivers every minute',
  tidalVolumeMl: 'Volume each breath aims for; IPAP moves within its range to reach it',
  tMin: 'Shortest inhale the machine allows',
  tMax: 'Longest inhale the machine allows',
  riseTimeMs: 'How quickly pressure climbs to IPAP',
  sensitivity: 'How easily the patient’s breath triggers IPAP',
};

const SLIDER_FIELDS = new Set(['pressure', 'minPressure', 'maxPressure', 'ipap', 'epap', 'startEpap', 'maxIpap', 'minIpap', 'tidalVolumeMl']);

const GLYPHS = {
  CPAP: 'M1 8 H35',
  AUTO: 'M1 10 C6 10 8 5 13 6 S20 11 25 8 S31 4 35 6',
  S:    'M1 12 H6 L9 4 H14 L16 12 H21 L24 4 H29 L31 12 H35',
  ST:   'M1 12 H5 L8 4 H13 L15 12 H22 L25 4 H30 L32 12 H35',
  T:    'M1 12 H4 L5 4 H11 L12 12 H16 L17 4 H23 L24 12 H28 L29 4 H35',
  VAPS: 'M1 12 H5 L8 6 H12 L14 12 H19 L22 3 H27 L29 12 H35',
};

const labelOf = (group, field) => LABELS[group]?.[field] || FIELDS[field]?.label || field;

export default function TherapyModes({ mode, onMode, values, base, deviceMode, onChange, locked = null, status = null }) {
  const group = MODES.find((m) => m.id === mode)?.group || null;
  const v = (group && values[group]) || {};
  const b = (group && base[group]) || {};
  const spec = group ? SPEC[group] : null;
  const reported = group ? isReported(group, base[group]) : false;

  const bad = group && reported ? problems(group, v, b) : {};
  const pressureBad = ['ipap', 'epap', 'startEpap', 'minIpap', 'maxIpap', 'minPressure', 'maxPressure'].some((k) => bad[k]);
  const set = (field, value) => onChange(group, setField(v, field, value));
  const step = (field, dir) => onChange(group, stepField(v, field, dir));

  return (
    <div className={`tm${locked ? ' is-locked' : ''}`} style={locked ? { '--tm-lock': cssString(locked.card || 'Locked') } : undefined}>
      <div className="tm-modes" role="radiogroup" aria-label="Therapy mode">
        {MODES.map((m) => {
          const on = m.id === mode;
          return (
            <button key={m.id} type="button" role="radio" aria-checked={on}
              className={`tm-mode${on ? ' is-on' : ''}`} onClick={() => onMode(m.id)}>
              <svg className="tm-mode-glyph" viewBox="0 0 36 16" aria-hidden="true"><path d={GLYPHS[m.group]}/></svg>
              <span className="tm-mode-name">{m.label}</span>
              <span className="tm-mode-hint">{m.hint}</span>
              {deviceMode === m.group && <span className="tm-mode-now">On device</span>}
            </button>
          );
        })}
      </div>

      {locked?.note && (
        <p className="tm-locknote"><LockGlyph /> {locked.note}</p>
      )}

      {!group && (
        <div className="therapy-lock-note" role="status">
          <strong>Mode not reported.</strong> The device has not said which therapy mode it is in. Choose a mode above to see its settings.
        </div>
      )}

      {group && !reported && (
        <div className="therapy-lock-note" role="status">
          <strong>Not reported by the device.</strong> It has not sent its {spec.title} settings, so they can't be shown or changed here.
        </div>
      )}

      {group && reported && (
        <>
          {status === 'switching'
            ? <p className="tm-summary is-busy" role="status">Switching mode on your device…</p>
            : status === 'no-response'
              ? <p className="tm-summary is-bad" role="alert">No response from device. Please try again.</p>
              : <p className="tm-summary">{summary(group, v)}</p>}

          <section className="tm-card tm-pressure" aria-label={`${spec.title} pressure setting`}>
            <header className="tm-card-head">
              <h3>{spec.title} <span>· Pressure setting</span></h3>
              <div className="tm-readouts">
                {spec.readouts.map((k) => (
                  <Readout key={k} field={k} v={v} bad={k === 'ps' ? pressureBad : Boolean(bad[k])} />
                ))}
              </div>
            </header>
            <Wave group={group} v={v} bad={pressureBad} />
            <div className={`tm-dials tm-dials-${spec.dials.length}`}>
              {spec.dials.map((k) => (
                <Dial key={k} field={k} label={labelOf(group, k)} value={v[k]} was={b[k]} error={bad[k]} onSet={(x) => set(k, x)} onStep={(d) => step(k, d)} />
              ))}
            </div>
          </section>

          {(spec.extras.length > 0 || spec.comfort) && (
            <div className="tm-extras">
              {spec.extras.map((k) => (
                <section key={k} className="tm-card">
                  <Dial field={k} label={labelOf(group, k)} hint={HINTS[k]} value={v[k]} was={b[k]} error={bad[k]}
                    slider={SLIDER_FIELDS.has(k)} onSet={(x) => set(k, x)} onStep={(d) => step(k, d)} />
                </section>
              ))}
              {spec.comfort && (
                <>
                  <section className="tm-card">
                    <div className="tm-dial-top"><span className="tm-label">Ramp time</span>{b.ramp !== v.ramp && <Was>{formatRamp(b.ramp)}</Was>}</div>
                    <div className="tm-stepper">
                      <button type="button" aria-label="Decrease ramp time" onClick={() => set('ramp', stepRamp(v.ramp, -1))}>−</button>
                      <output className="tm-stepper-val">{formatRamp(v.ramp)}</output>
                      <button type="button" aria-label="Increase ramp time" onClick={() => set('ramp', stepRamp(v.ramp, 1))}>+</button>
                    </div>
                    <p className="tm-hint">Off, Auto, or 5 to 45 min</p>
                  </section>
                  <section className="tm-card">
                    <div className="tm-dial-top"><span className="tm-label">A-Flex (EPR)</span>{b.aflex !== v.aflex && <Was>{b.aflex === 0 ? 'Off' : b.aflex}</Was>}</div>
                    <div className="tm-seg" role="radiogroup" aria-label="A-Flex level">
                      {['Off', '1', '2', '3'].map((lbl, i) => (
                        <button key={lbl} type="button" role="radio" aria-checked={v.aflex === i}
                          className={v.aflex === i ? 'is-on' : ''} onClick={() => set('aflex', i)}>{lbl}</button>
                      ))}
                    </div>
                    <p className="tm-hint">Eases pressure as the patient breathes out</p>
                  </section>
                </>
              )}
            </div>
          )}

          {spec.breath.length > 0 && (
            <section className="tm-card tm-breath" aria-label="Breath settings">
              <header className="tm-card-head"><h3>Breath settings</h3></header>
              <div className="tm-tiles">
                {spec.breath.map((k) => (
                  <div key={k} className={`tm-tile${bad[k] ? ' is-bad' : ''}`}>
                    <span className="tm-label">{labelOf(group, k)}</span>
                    <div className="tm-stepper">
                      <button type="button" aria-label={`Decrease ${labelOf(group, k)}`} onClick={() => step(k, -1)}>−</button>
                      <output className="tm-stepper-val">{fmt(k, v[k])}<small>{FIELDS[k].unit}</small></output>
                      <button type="button" aria-label={`Increase ${labelOf(group, k)}`} onClick={() => step(k, 1)}>+</button>
                    </div>
                    <span className="tm-range">{fmt(k, FIELDS[k].min)}–{fmt(k, FIELDS[k].max)} {FIELDS[k].unit === 'of 5' ? '' : FIELDS[k].unit}</span>
                    {Number(b[k]) !== Number(v[k]) && <Was>{fmt(k, b[k])}</Was>}
                    {bad[k] && <span className="tm-error" role="alert">{bad[k]}</span>}
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

// A CSS string for content: newlines become \A so the card text can wrap.
const cssString = (text) => `"${String(text).replace(/["\\]/g, '\\$&').replace(/\n/g, '\\A ')}"`;

function LockGlyph() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <rect x="3" y="7" width="10" height="7" rx="2" /><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </svg>
  );
}

function Was({ children }) {
  return <span className="tm-was">was {children}</span>;
}

function Readout({ field, v, bad }) {
  if (field === 'ps') {
    const ps = v.ipap != null && v.epap != null && !bad ? Number(v.ipap) - Number(v.epap) : null;
    return <div className="tm-readout is-ps"><span>PS</span><b>{ps == null || ps <= 0 ? '—' : ps.toFixed(1)}</b></div>;
  }
  const short = { pressure: 'Set', minPressure: 'Min', maxPressure: 'Max', maxIpap: 'Max IPAP', minIpap: 'Min IPAP', tidalVolumeMl: 'Target' }[field] || FIELDS[field].label;
  return (
    <div className={`tm-readout is-${field}${bad ? ' is-bad' : ''}`}>
      <span>{short}</span>
      <b>{fmt(field, v[field])}{field === 'tidalVolumeMl' && <small> ml</small>}</b>
    </div>
  );
}

function Dial({ field, label, hint, value, was, error, onSet, onStep, slider = true }) {
  const f = FIELDS[field];
  const id = useId();
  const pct = value == null ? 0 : ((Number(value) - f.min) / (f.max - f.min)) * 100;
  const changed = was != null && Number(was) !== Number(value);
  return (
    <div className={`tm-dial${error ? ' is-bad' : ''}`}>
      <div className="tm-dial-top">
        <label className="tm-label" htmlFor={id}>{label}</label>
        {changed && <Was>{fmt(field, was)}</Was>}
      </div>
      <div className="tm-stepper">
        <button type="button" aria-label={`Decrease ${label}`} onClick={() => onStep(-1)}>−</button>
        <output className="tm-stepper-val" htmlFor={id}>{fmt(field, value)}<small>{f.unit}</small></output>
        <button type="button" aria-label={`Increase ${label}`} onClick={() => onStep(1)}>+</button>
      </div>
      {slider ? (
        <>
          <input id={id} type="range" className="custom-range-slider tm-slider" min={f.min} max={f.max} step={f.step}
            value={value ?? f.min} onChange={(e) => onSet(parseFloat(e.target.value))} style={{ '--progress': `${pct}%` }} />
          <div className="tm-scale"><span>{fmt(field, f.min)}</span><span>{fmt(field, f.max)} {f.unit}</span></div>
        </>
      ) : (
        <span className="tm-range" id={id}>{fmt(field, f.min)}–{fmt(field, f.max)} {f.unit}</span>
      )}
      {error && <p className="tm-error" role="alert">{error}</p>}
      {hint && <p className="tm-hint">{hint}</p>}
    </div>
  );
}

// Levels drawn at the same height share one tag ("Min IPAP = EPAP 6.0").
function mergeLevels(levels) {
  const out = [];
  for (const l of levels) {
    const same = out.find((o) => Math.abs(o.y - l.y) < 12);
    if (same) same.keys.push(l.key); else out.push({ y: l.y, keys: [l.key] });
  }
  return out;
}

// A sketch of the pressure the settings ask for, three breaths wide. The
// labels are HTML on top so they stay crisp however wide the card is.
function Wave({ group, v, bad }) {
  const W = 600, H = 140;
  const { d, band, levels } = waveform(group, v, { w: W, h: H });
  const short = { ipap: 'IPAP', epap: 'EPAP', pressure: '', minPressure: 'Min', maxPressure: 'Max', maxIpap: 'Max IPAP', minIpap: 'Min IPAP' };
  return (
    <div className={`tm-wave${bad ? ' is-bad' : ''}`} aria-hidden="true">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <defs>
          <linearGradient id="tm-wave-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--accent)" stopOpacity="0.22" />
            <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {band && <rect className="tm-wave-band" x="0" y={band[0]} width={W} height={Math.max(1, band[1] - band[0])} />}
        {levels.map((l) => <line key={l.key} className="tm-wave-guide" x1="0" x2={W} y1={l.y} y2={l.y} />)}
        <path className="tm-wave-area" d={`${d} L${W} ${H} L0 ${H} Z`} fill="url(#tm-wave-fill)" />
        <path className="tm-wave-line" d={d} />
      </svg>
      {mergeLevels(levels).map((l) => (
        <span key={l.keys.join()} className="tm-wave-tag" style={{ top: `${(l.y / H) * 100}%` }}>
          {new Set(l.keys.map((k) => fmt(k, v[k]))).size === 1
            ? `${l.keys.map((k) => short[k]).filter(Boolean).join(' = ')} ${fmt(l.keys[0], v[l.keys[0]])}`
            : l.keys.map((k) => `${short[k]} ${fmt(k, v[k])}`).join(' · ')}
        </span>
      ))}
    </div>
  );
}

// src/services/reportFileParser.js
//
// Parses a REPORTFL.TXT session log pulled off a DeckMount CPAP/BiPAP device
// into the session shape that `therapyReport.js` already consumes, so an
// uploaded file produces the exact same clinical report as live telemetry.
//
// One line is one therapy session. Fields are positional, comma separated,
// opened with "S" and closed with "A"; devices append their serial after the
// terminator. Field meanings come from the device firmware's record spec,
// transcribed in FIELDS below.
//
// Two properties of the format need care and are handled explicitly rather
// than averaged over:
//
//   * A session carries a start *and* an end date, so a night that crosses
//     midnight is a single record. Duration is therefore computed from the
//     full timestamps, and the session is attributed to the date it started
//     on — the usual convention for sleep therapy, so one night is one row.
//
//   * The leak field is not always a leak. Alongside plausible readings
//     (0-30 L/min) the devices emit codes at 120-129 and 196; the 196 frames
//     are the zero-duration configuration echoes the device writes at power
//     on. Treating those as litres per minute would report every night as a
//     blown mask, so anything at or above LEAK_SENTINEL is carried through as
//     raw data but excluded from leak statistics and counted for the operator.

/** Field index -> meaning, as documented by the device record spec. */
export const FIELDS = [
  'record marker', 'start day', 'start month', 'start year',
  'end day', 'end month', 'end year', 'mode', 'volume transfer',
  'max pressure', 'min pressure', 'IPAP', 'EPAP', 'pressure change count',
  'CPAP/BiPAP counter', 'air flow', 'tidal volume', 'resp rate', 'start EPAP',
  'start hour', 'start min', 'end hour', 'end min', 'humidifier level',
  'ramp time', 'auto on/off', 'titration change factor',
  'rate change factor / minute ventilation', 'CSA count', 'OSA count',
  'HSA count', 'reserved 31', 'reserved 32', 'A-Flex on/off', 'A-Flex level',
  'reserved 35', 'mask type', 'reserved 37', 'leak', 'record terminator',
  'serial number',
];

const MIN_FIELDS = 39;       // through the leak value; terminator/serial optional
const MIN_YEAR = 2020;       // earlier dates come from a reset device clock
const LEAK_SENTINEL = 120;   // at or above this the field is a status code
const MAX_SESSION_HOURS = 24;
const TIDAL_NOT_MEASURED = 0xffff;

// Same numbering as the device settings: 1 = Full Face, 2 = Nasal, 3 = Pillow.
const MASK_TYPES = { 1: 'Full Face', 2: 'Nasal', 3: 'Pillow' };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// ── primitives ────────────────────────────────────────────────────────────────

/** Strict integer read: anything non-numeric becomes NaN rather than 0. */
function int(value) {
  const text = String(value ?? '').trim();
  if (!/^-?\d+$/.test(text)) return NaN;
  return parseInt(text, 10);
}

/** Two-digit device years are this century. */
function fullYear(yy) {
  return Number.isNaN(yy) ? NaN : (yy < 100 ? 2000 + yy : yy);
}

/**
 * Build a local Date, rejecting values the calendar would silently roll over
 * (month 13, day 32) so corrupt records surface instead of shifting a session.
 */
function makeDate(day, month, year, hour, minute) {
  const y = fullYear(year);
  if ([day, month, y, hour, minute].some(Number.isNaN)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  const date = new Date(y, month - 1, day, hour, minute, 0, 0);
  if (date.getFullYear() !== y || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

function dayKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function dayLabel(date) {
  return `${String(date.getDate()).padStart(2, '0')} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

// A therapy day runs noon to noon, as in the Android app: a session that
// starts before 12:00 belongs to the night that began the evening before.
const THERAPY_DAY_START_HOUR = 12;

/** Midnight of the therapy day a session starting at `start` belongs to. */
export function therapyDay(start) {
  const back = start.getHours() < THERAPY_DAY_START_HOUR ? 1 : 0;
  return new Date(start.getFullYear(), start.getMonth(), start.getDate() - back);
}

/**
 * The pressure an AUTO session ran at, from its step counters (Android app,
 * TherapySession.therapyMaxPressure, "Values and Formulas" 29 Nov 2026):
 * min + PCC ÷ 2. Only when that is above the set max is the rate change
 * factor taken off: min + (PCC − RCF) ÷ 2, never below min; still above the
 * set max (or RCF 0) → the set max.
 */
export function steppedPressure({ minPressure, maxPressure, pressureChangeCount, rateChangeFactor }) {
  if (!Number.isFinite(minPressure)) return Number.isFinite(maxPressure) ? maxPressure : NaN;
  const pcc = pressureChangeCount || 0;
  const rcf = rateChangeFactor || 0;
  const first = minPressure + pcc / 2;
  if (!(Number.isFinite(maxPressure) && maxPressure > 0) || first <= maxPressure) return first;
  if (rcf <= 0) return maxPressure;
  const second = minPressure + (pcc - rcf) / 2;
  return second <= maxPressure ? Math.max(second, minPressure) : maxPressure;
}

/**
 * A CPAP session's set pressure. The device writes it in one of the two
 * pressure bytes and 0 in the other, and which one has varied (25 Nov 2026:
 * max = 6, min = 0; 26 Nov: min = 7, max = 0), so it is whichever is set.
 * The step counters don't apply: CPAP holds one pressure.
 */
export function cpapPressure({ minPressure, maxPressure }) {
  if (Number.isFinite(maxPressure) && maxPressure > 0) return maxPressure;
  return Number.isFinite(minPressure) && minPressure > 0 ? minPressure : NaN;
}

function clock(hour, minute) {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/**
 * Mean weighted by session length, so a two-minute frame cannot pull a night's
 * average as hard as an eight-hour one. Falls back to a plain mean when every
 * contributing record has zero duration.
 */
function weightedMean(pairs) {
  const usable = pairs.filter(([value]) => Number.isFinite(value));
  if (!usable.length) return null;
  const weight = usable.reduce((sum, [, w]) => sum + (w > 0 ? w : 0), 0);
  if (weight > 0) {
    return usable.reduce((sum, [value, w]) => sum + value * (w > 0 ? w : 0), 0) / weight;
  }
  return usable.reduce((sum, [value]) => sum + value, 0) / usable.length;
}

function round(value, digits = 1) {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

// ── record parsing ────────────────────────────────────────────────────────────

/**
 * Classify therapy mode. The record carries a numeric mode, but the pressure
 * columns are the reliable signal across firmware revisions: a set IPAP/EPAP
 * pair is bi-level, a min/max spread is auto-titrating, anything else is fixed
 * pressure CPAP.
 */
function classifyMode(modeCode, { ipap, epap, minPressure, maxPressure }) {
  if (ipap > 0 || epap > 0) return 'bipap';
  if (minPressure > 0 && maxPressure > minPressure) return 'auto';
  return 'cpap';
}

const MODE_LABELS = { bipap: 'BiPAP (ST MODE)', auto: 'AUTO CPAP', cpap: 'CPAP' };

/** Parse a single line. Returns a record, or `{ error }` if it is unusable. */
export function parseRecordLine(line, lineNo) {
  const text = String(line).trim();
  const parts = text.split(',').map((part) => part.trim());

  if (parts[0] !== 'S') {
    return { error: { lineNo, text, reason: 'does not start with the "S" record marker' } };
  }
  if (parts.length < MIN_FIELDS) {
    return { error: { lineNo, text, reason: `only ${parts.length} fields, expected at least ${MIN_FIELDS}` } };
  }

  return buildRecord({
    startDay: int(parts[1]), startMonth: int(parts[2]), startYear: int(parts[3]),
    endDay: int(parts[4]), endMonth: int(parts[5]), endYear: int(parts[6]),
    modeCode: int(parts[7]), volumeTransfer: int(parts[8]),
    maxPressure: int(parts[9]), minPressure: int(parts[10]), ipap: int(parts[11]), epap: int(parts[12]),
    pressureChangeCount: int(parts[13]), modeCounter: int(parts[14]), airFlow: int(parts[15]),
    tidalVolume: int(parts[16]), respRate: int(parts[17]), startEpap: int(parts[18]),
    startHour: int(parts[19]), startMinute: int(parts[20]), endHour: int(parts[21]), endMinute: int(parts[22]),
    humidifier: int(parts[23]), rampTime: int(parts[24]), autoOnOff: int(parts[25]),
    titrationChangeFactor: int(parts[26]), rateChangeFactor: int(parts[27]),
    csa: int(parts[28]), osa: int(parts[29]), hsa: int(parts[30]),
    aflexFlag: int(parts[33]), aflexLevel: int(parts[34]), maskCode: int(parts[36]), leakRaw: int(parts[38]),
    terminatorOk: parts[39] === 'A', serial: parts[40],
  }, lineNo, text);
}

/** Numeric read for API rows: missing or non-numeric becomes NaN rather than 0. */
function num(value) {
  if (value === null || value === undefined || value === '') return NaN;
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

/**
 * The same session record from a `device_reports` row (GET /devices/{id}/reports).
 * It is the record the device writes to REPORTFL.TXT, so it goes through the same
 * rules: usage from start/end, AHI from CSA+OSA+HSA over usage, leak sentinel.
 */
function rowToRecord(row, index) {
  return buildRecord({
    startDay: num(row.start_day), startMonth: num(row.start_month), startYear: num(row.start_year),
    endDay: num(row.end_day), endMonth: num(row.end_month), endYear: num(row.end_year),
    modeCode: num(row.mode), volumeTransfer: num(row.volume_transfer),
    maxPressure: num(row.max_pressure), minPressure: num(row.min_pressure), ipap: num(row.ipap), epap: num(row.epap),
    pressureChangeCount: num(row.pressure_change_count), modeCounter: num(row.session_counter), airFlow: num(row.air_flow),
    tidalVolume: num(row.tidal_volume), respRate: num(row.resp_rate), startEpap: num(row.start_epap),
    startHour: num(row.start_hour), startMinute: num(row.start_minute), endHour: num(row.end_hour), endMinute: num(row.end_minute),
    humidifier: num(row.humidifier), rampTime: num(row.ramp_time), autoOnOff: num(row.auto_on_off),
    titrationChangeFactor: num(row.titration_factor), rateChangeFactor: num(row.rate_change_factor),
    csa: num(row.csa_count), osa: num(row.osa_count), hsa: num(row.hsa_count),
    aflexFlag: num(row.a_flex), aflexLevel: num(row.a_flex_level), maskCode: num(row.mask_type), leakRaw: num(row.leak),
    terminatorOk: true, serial: row.device_id,
  }, index + 1, row);
}

/**
 * The device's CSA count is divided by this when a session is read, so every
 * figure made from it (each day's AHI, the calendar, Trends, the report's
 * Central index, AI and AHI) counts a CSA as a quarter. Decided 2026-12-29.
 * The record keeps the device's own count as csaRaw.
 */
export const CSA_DIVISOR = 4;

/** Shared by file lines and API rows. Returns a record, or `{ error }`. */
function buildRecord(f, lineNo, raw) {
  const text = raw;
  const start = makeDate(f.startDay, f.startMonth, f.startYear, f.startHour, f.startMinute);
  let end = makeDate(f.endDay, f.endMonth, f.endYear, f.endHour, f.endMinute);
  if (!start) return { error: { lineNo, text, reason: 'unreadable start date/time' } };
  if (!end) return { error: { lineNo, text, reason: 'unreadable end date/time' } };
  // A device whose clock was reset writes dates around 2000 (e.g. 31 Dec 1999).
  if (start.getFullYear() < MIN_YEAR) return { error: { lineNo, text, reason: `dated ${start.getFullYear()}: the device clock was not set` } };

  const { maxPressure, minPressure, ipap, epap, modeCode } = f;

  const mode = classifyMode(modeCode, { ipap, epap, minPressure, maxPressure });

  const csaRaw = f.csa || 0;
  const csa = csaRaw / CSA_DIVISOR;
  const osa = f.osa || 0;
  const hsa = f.hsa || 0;

  const { leakRaw } = f;
  const leakValid = Number.isFinite(leakRaw) && leakRaw < LEAK_SENTINEL;

  // Session length for the therapy report. The record has full start and end
  // dates, so use them when they give 0-24 h. Only when they don't (a date
  // glitch) fall back to the clock times, with an end before the start taken
  // as the next morning. An end equal to the start is 0 min, not 24 h: the
  // Android app's "end <= start → +24 h" counted every same-minute session as
  // a whole day.
  const byDate = Math.round((end - start) / 60000);
  let durationMinutes;
  if (byDate >= 0 && byDate <= 1440) {
    durationMinutes = byDate;
  } else {
    const startTotal = f.startHour * 60 + f.startMinute;
    let endTotal = f.endHour * 60 + f.endMinute;
    if (endTotal < startTotal) endTotal += 1440;
    durationMinutes = endTotal - startTotal;
  }
  // The device writes an overnight session (22:41 → 08:21) with the start
  // date on both ends. The end date is then before the start, by less than a
  // day: the session ended the next morning, and is a normal night.
  if (byDate < 0 && byDate > -1440) end = new Date(start.getTime() + durationMinutes * 60000);
  const durationHours = (end - start) / 3600000;

  // A record is kept but excluded from statistics when its own timestamps say
  // it cannot be a night of therapy — a device clock glitch must not silently
  // add days of "usage".
  let suspect = null;
  if (durationHours < 0) suspect = 'ends before it starts';
  else if (durationHours > MAX_SESSION_HOURS) suspect = `spans ${durationHours.toFixed(1)} h, longer than a ${MAX_SESSION_HOURS} h session`;

  const { maskCode } = f;

  return {
    record: {
      lineNo,
      raw,
      start,
      end,
      startClock: clock(f.startHour, f.startMinute),
      endClock: clock(f.endHour, f.endMinute),
      dayKey: dayKey(therapyDay(start)),
      dateLabel: dayLabel(therapyDay(start)),
      durationHours,
      durationMinutes,
      crossesMidnight: dayKey(start) !== dayKey(end),

      modeCode,
      mode,
      modeLabel: MODE_LABELS[mode],

      volumeTransfer: f.volumeTransfer,
      maxPressure,
      minPressure,
      ipap,
      epap,
      // Set therapy pressure: the file records what the device was told to
      // deliver. It carries no measured pressure trace.
      setPressure: mode === 'bipap' ? ipap : mode === 'cpap' ? cpapPressure({ minPressure, maxPressure }) : maxPressure,
      // The pressure the session ran at: BiPAP's IPAP; CPAP's one set
      // pressure; AUTO from the step counters (see steppedPressure).
      sessionPressure: mode === 'bipap'
        ? ipap
        : mode === 'cpap'
          ? cpapPressure({ minPressure, maxPressure })
          : steppedPressure({ minPressure, maxPressure, pressureChangeCount: f.pressureChangeCount, rateChangeFactor: f.rateChangeFactor }),

      pressureChangeCount: f.pressureChangeCount,
      modeCounter: f.modeCounter,
      airFlow: f.airFlow,
      // FF FF (65535) is the device's "not measured", not 65 litres.
      tidalVolume: f.tidalVolume === TIDAL_NOT_MEASURED ? null : f.tidalVolume,
      respRate: f.respRate,
      startEpap: f.startEpap,

      humidifier: f.humidifier,
      rampTime: f.rampTime,
      autoOnOff: f.autoOnOff,
      titrationChangeFactor: f.titrationChangeFactor,
      rateChangeFactor: f.rateChangeFactor,

      csaRaw,
      csa,
      osa,
      hsa,
      events: csa + osa + hsa,

      aflexOn: f.aflexFlag === 2,
      aflexLevel: f.aflexLevel,
      maskTypeCode: maskCode,
      maskType: MASK_TYPES[maskCode] || null,

      leakRaw,
      leakValid,
      leak: leakValid ? leakRaw : null,

      terminatorOk: f.terminatorOk,
      serial: f.serial || null,
      suspect,
    },
  };
}

// ── daily aggregation ─────────────────────────────────────────────────────────

/**
 * Collapse records into one row per calendar day.
 *
 * This has to happen here rather than in the report builder: the builder keeps
 * a single frame per day, which is right for live telemetry (one frame per
 * night) but would throw away all but the last session of a day in a file that
 * records every mask-on separately.
 */
function aggregateDays(records) {
  const buckets = new Map();

  for (const record of records) {
    if (!buckets.has(record.dayKey)) buckets.set(record.dayKey, []);
    buckets.get(record.dayKey).push(record);
  }

  return [...buckets.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, all]) => {
      const counted = all.filter((r) => !r.suspect);
      const usageHours = counted.reduce((sum, r) => sum + r.durationHours, 0);
      const events = counted.reduce((sum, r) => sum + r.events, 0);
      const first = all[0];

      const leak = weightedMean(counted.filter((r) => r.leakValid).map((r) => [r.leak, r.durationHours]));
      const pressure = weightedMean(counted.map((r) => [r.sessionPressure, r.durationHours]));
      const tidal = weightedMean(counted.map((r) => [r.tidalVolume, r.durationHours]));
      const airFlow = weightedMean(counted.map((r) => [r.airFlow, r.durationHours]));

      return {
        // Consumed by therapyReport.js — these names are its contract.
        timestamp: first.start.getTime(),
        date: first.dateLabel,
        usage_hours: round(usageHours, 2) ?? 0,
        ahi: usageHours > 0 ? round(events / usageHours, 1) : 0,
        mask_leak: round(leak, 1),
        pressure_95: round(pressure, 1),
        mode: first.modeLabel,

        // Retained for the on-screen preview and CSV export.
        dayKey: key,
        sessionCount: all.length,
        countedSessions: counted.length,
        suspectSessions: all.length - counted.length,
        csa: counted.reduce((sum, r) => sum + r.csa, 0),
        osa: counted.reduce((sum, r) => sum + r.osa, 0),
        hsa: counted.reduce((sum, r) => sum + r.hsa, 0),
        events,
        tidalVolume: round(tidal, 0),
        airFlow: round(airFlow, 0),
        firstOn: first.startClock,
        lastOff: all[all.length - 1].endClock,

        // The day as the therapy report counts it (reportCalc.js).
        report: reportDay(all),
        // The day's sessions, for each one's log (SessionLog).
        records: all,
      };
    });
}

/**
 * One day's values the way the Android app's report adds them up: every
 * session of the day counts, leak is the day's highest reading, and tidal
 * volume and breathing rate are averaged over sessions that report them.
 * Leak status codes (LEAK_SENTINEL and up) are not readings and are left out.
 */
const lastOf = (records, mode) => [...records].reverse().find((r) => r.mode === mode && !r.suspect) || null;

function reportDay(all) {
  const leaks = all.filter((r) => r.leakValid).map((r) => r.leak);
  const nonZero = (key) => all.map((r) => r[key]).filter((v) => Number.isFinite(v) && v > 0);
  const avg = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
  const tidal = avg(nonZero('tidalVolume'));
  const resp = avg(nonZero('respRate'));
  const last = all[all.length - 1];
  return {
    usageMinutes: all.reduce((sum, r) => sum + r.durationMinutes, 0),
    // The day's pressure bar: its highest session pressure.
    maxPressure: Math.max(0, ...all.map((r) => r.sessionPressure || 0)),
    // Each session's pressure; the report's median and 95th use every one.
    pressures: all.map((r) => r.sessionPressure).filter((v) => v > 0),
    // What the device was set to in the day's last session (BiPAP: IPAP / EPAP).
    setMax: last.mode === 'bipap' ? last.ipap : last.maxPressure,
    setMin: last.mode === 'bipap' ? last.epap : last.minPressure,
    // The day's last CPAP set pressure, and last AUTO min / max, so a range
    // that mixes modes prints each mode's own settings.
    setFixed: lastOf(all, 'cpap')?.setPressure ?? null,
    setAutoMin: lastOf(all, 'auto')?.minPressure ?? null,
    setAutoMax: lastOf(all, 'auto')?.maxPressure ?? null,
    csa: all.reduce((sum, r) => sum + r.csa, 0),
    osa: all.reduce((sum, r) => sum + r.osa, 0),
    hsa: all.reduce((sum, r) => sum + r.hsa, 0),
    leak: leaks.length ? Math.max(...leaks) : 0,
    leaks,
    tidal,
    resp,
    minuteVent: (tidal * resp) / 1000,
    modeCode: last.modeCode,
    aflexOn: last.aflexOn,
    aflexLevel: last.aflexLevel,
    maskType: last.maskType,
  };
}

// ── public API ────────────────────────────────────────────────────────────────

/**
 * Parse a whole REPORTFL.TXT.
 *
 * Never throws on malformed input: unusable lines are collected in `errors` so
 * the operator can see exactly which rows were dropped and why.
 */
export function parseReportFile(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const records = [];
  const errors = [];

  lines.forEach((line, index) => {
    if (!line.trim()) return;
    const { record, error } = parseRecordLine(line, index + 1);
    if (error) errors.push(error);
    else records.push(record);
  });

  return summarize(records, errors, lines.filter((l) => l.trim()).length);
}

// ── SD card binary (.td1) ─────────────────────────────────────────────────────
//
// The SD card stores the same session record as REPORTFL.TXT, in binary:
// fixed 43-byte frames, E8 … CK 8E, where CK is the XOR of every byte before it
// (the same rule as the BLE packets). The 41 bytes before CK are the 39 text
// fields in the same order, with two of them two bytes wide: volume transfer
// and tidal volume, the only fields whose text values pass 255. Two-byte values
// are big-endian and pressures are ×10, as in the BLE protocol (40 = 4.0 cmH₂O).
// The frame carries no serial, so it comes from the file name (CVT3000001.td1).

export const TD1_RECORD_BYTES = 43;
const TD1_START = 0xE8;
const TD1_END = 0x8E;

const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ');

/** True when the bytes look like .td1 frames rather than text. */
export function isTd1Data(bytes) {
  return bytes.length >= TD1_RECORD_BYTES && bytes[0] === TD1_START && bytes[TD1_RECORD_BYTES - 1] === TD1_END;
}

/** Serial from a name like "CVT3000001.td1"; null when the name is not a serial. */
function serialFromFileName(fileName) {
  const base = String(fileName || '').split(/[\\/]/).pop().replace(/\.[^.]*$/, '');
  return /^[A-Z]{2,}\d{4,}$/i.test(base) ? base.toUpperCase() : null;
}

/** Decode one 43-byte frame. Returns `{ record }` or `{ error }`, like parseRecordLine. */
export function parseTd1Record(b, recordNo, serial = null) {
  const text = hex(b);
  if (b.length !== TD1_RECORD_BYTES) {
    return { error: { lineNo: recordNo, text, reason: `only ${b.length} bytes, expected ${TD1_RECORD_BYTES}` } };
  }
  if (b[0] !== TD1_START || b[TD1_RECORD_BYTES - 1] !== TD1_END) {
    return { error: { lineNo: recordNo, text, reason: 'not framed by E8 … 8E' } };
  }
  const ck = b.subarray(0, TD1_RECORD_BYTES - 2).reduce((x, v) => x ^ v, 0);
  if (ck !== b[TD1_RECORD_BYTES - 2]) {
    return { error: { lineNo: recordNo, text, reason: 'checksum does not match' } };
  }
  const u16 = (i) => (b[i] << 8) | b[i + 1];
  const p = (i) => b[i] / 10;

  return buildRecord({
    startDay: b[1], startMonth: b[2], startYear: b[3],
    endDay: b[4], endMonth: b[5], endYear: b[6],
    modeCode: b[7], volumeTransfer: u16(8),
    maxPressure: p(10), minPressure: p(11), ipap: p(12), epap: p(13),
    pressureChangeCount: b[14], modeCounter: b[15], airFlow: b[16] / 10,
    tidalVolume: u16(17), respRate: b[19], startEpap: p(20),
    startHour: b[21], startMinute: b[22], endHour: b[23], endMinute: b[24],
    humidifier: b[25], rampTime: b[26], autoOnOff: b[27],
    titrationChangeFactor: b[28], rateChangeFactor: b[29],
    csa: b[30], osa: b[31], hsa: b[32],
    aflexFlag: b[35], aflexLevel: b[36], maskCode: b[38], leakRaw: b[40],
    terminatorOk: true, serial,
  }, recordNo, text);
}

/**
 * Parse a whole .td1 file from the SD card. Same output as parseReportFile,
 * plus `format: 'td1'` and `summary.duplicates`.
 *
 * The device writes each session to the card twice in a row. A frame that is
 * byte-for-byte the same as one already read is dropped, or every session
 * would count double.
 */
export function parseTd1File(input, { fileName = '' } = {}) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input ?? []);
  const serial = serialFromFileName(fileName);
  const records = [];
  const errors = [];
  const seen = new Set();
  let duplicates = 0;
  let frames = 0;

  for (let offset = 0; offset < bytes.length; offset += TD1_RECORD_BYTES) {
    const frame = bytes.subarray(offset, offset + TD1_RECORD_BYTES);
    frames += 1;
    const key = hex(frame);
    if (seen.has(key)) { duplicates += 1; continue; }
    seen.add(key);
    const { record, error } = parseTd1Record(frame, frames, serial);
    if (error) errors.push(error);
    else records.push(record);
  }

  const parsed = summarize(records, errors, frames);
  return { ...parsed, format: 'td1', summary: { ...parsed.summary, duplicates } };
}

/** Same output as parseReportFile, from GET /devices/{id}/reports rows. */
export function parseReportRows(rows = []) {
  const records = [];
  const errors = [];
  rows.forEach((row, index) => {
    const { record, error } = rowToRecord(row, index);
    if (error) errors.push(error);
    else records.push(record);
  });
  return summarize(records, errors, rows.length);
}

function summarize(records, errors, lineCount) {
  records.sort((a, b) => a.start - b.start);

  const days = aggregateDays(records);
  const counted = records.filter((r) => !r.suspect);

  const serials = [...new Set(records.map((r) => r.serial).filter(Boolean))];
  const latest = counted[counted.length - 1] || records[records.length - 1] || null;

  const totalHours = counted.reduce((sum, r) => sum + r.durationHours, 0);
  const totalEvents = counted.reduce((sum, r) => sum + r.events, 0);
  const usedDays = days.filter((d) => d.usage_hours > 0);

  const settings = latest
    ? {
      therapy_mode: latest.modeLabel,
      min_pressure: latest.mode === 'bipap' ? latest.epap : latest.minPressure,
      max_pressure: latest.mode === 'bipap' ? latest.ipap : latest.maxPressure,
      pressure: latest.setPressure,
      ramp: latest.rampTime,
      aflex: latest.aflexOn ? latest.aflexLevel : 0,
      humidifier: latest.humidifier,
      mask_type: latest.maskType,
      serial: latest.serial || serials[0] || null,
    }
    : {};

  return {
    records,
    days,
    errors,
    serial: serials[0] || null,
    multipleSerials: serials.length > 1,
    serials,
    settings,
    mode: latest?.mode || 'cpap',
    modeLabel: latest?.modeLabel || null,
    summary: {
      lines: lineCount,
      records: records.length,
      dropped: errors.length,
      suspect: records.length - counted.length,
      leakSentinel: counted.filter((r) => !r.leakValid).length,
      leakSentinelValues: [...new Set(counted.filter((r) => !r.leakValid).map((r) => r.leakRaw))]
        .filter(Number.isFinite).sort((a, b) => a - b),
      days: days.length,
      usedDays: usedDays.length,
      compliantDays: usedDays.filter((d) => d.usage_hours >= 4).length,
      totalHours,
      avgHours: usedDays.length ? totalHours / usedDays.length : NaN,
      ahi: totalHours > 0 ? totalEvents / totalHours : NaN,
      events: totalEvents,
      firstDate: records[0]?.start || null,
      lastDate: records.length ? records[records.length - 1].end : null,
    },
  };
}

/** Day rows (as in a parse result's `days`) from just these records, e.g. the sessions a user ticked. */
export function daysFromRecords(records) {
  return aggregateDays([...records].sort((a, b) => a.start - b.start));
}

/** `YYYY-MM-DD` bounds covering the file, for pre-filling the date range. */
export function dateRangeOf(parsed) {
  const first = parsed.days[0];
  const last = parsed.days[parsed.days.length - 1];
  return { start: first?.dayKey || '', end: last?.dayKey || '' };
}

/** Daily rows as CSV, for operators who want the numbers outside the PDF. */
export function daysToCSV(days) {
  const head = [
    'Date', 'Sessions', 'Usage hours', 'AHI', 'Events', 'CSA', 'OSA', 'HSA',
    'Leak L/min', 'Set pressure cmH2O', 'Tidal volume mL', 'Air flow',
    'First on', 'Last off', 'Excluded sessions',
  ];
  const rows = days.map((d) => [
    d.dayKey, d.sessionCount, d.usage_hours, d.ahi, d.events, d.csa, d.osa, d.hsa,
    d.mask_leak ?? '', d.pressure_95 ?? '', d.tidalVolume ?? '', d.airFlow ?? '',
    d.firstOn, d.lastOff, d.suspectSessions,
  ]);
  return [head, ...rows]
    .map((row) => row.map((cell) => {
      const value = String(cell ?? '');
      return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
    }).join(','))
    .join('\n');
}

export const PARSER_CONSTANTS = { LEAK_SENTINEL, MAX_SESSION_HOURS, MIN_FIELDS };

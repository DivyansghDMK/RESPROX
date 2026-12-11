// src/pages/DeviceList.jsx
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { DeviceListSkeleton, Skel } from '../components/Skeleton';
import { useNavigate } from 'react-router-dom';
import { devicesAPI } from '../services/respireeApi';
import { useTherapy } from '../context/TherapyContext';
import { useNotify } from '../context/NotifyContext';
import { useAccess } from '../context/AccessContext';

// Material UI Icons
import DevicesIcon from '@mui/icons-material/Devices';
import BoltIcon from '@mui/icons-material/Bolt';
import WarningIcon from '@mui/icons-material/Warning';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import SearchIcon from '@mui/icons-material/Search';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import LiveValue from '../components/LiveValue';
import { therapyLabel } from '../services/deviceStatus';
import ErrorPanel from '../components/ErrorPanel';
import LiveBars from '../components/LiveBars';
import { IDLE_AFTER_MS, IDLE_CHECK_MS, idleFor } from '../services/userActivity';

const PAGE_SIZE = 20;
const GAP = '…';
const WINDOW = 5;   // page numbers shown between the first and last

/**
 * Page numbers to show: always the first and last, plus a run of pages around
 * the current one, with gaps standing in for the rest. Fifty bare page buttons
 * would be worse than none.
 *
 * The run keeps a constant width and clamps at either end, so page 1 of 50
 * offers 1–6 to click rather than stranding the user with only "1 2 … 50".
 */
function pageWindow(current, total) {
  if (total <= WINDOW + 2) return Array.from({ length: total }, (_, i) => i + 1);

  // Candidate run centred on the current page, then slid inside [2, total-1].
  let from = Math.max(2, current - Math.floor(WINDOW / 2));
  let to = Math.min(total - 1, from + WINDOW - 1);
  from = Math.max(2, to - WINDOW + 1);

  const pages = [1];
  if (from > 2) pages.push(GAP);
  for (let n = from; n <= to; n++) pages.push(n);
  if (to < total - 1) pages.push(GAP);
  pages.push(total);
  return pages;
}

// How often the open list re-checks the server for status changes.
const LIST_REFRESH_MS = 5_000;

// What a row shows; a change here makes that row glow once.
const rowSignature = (d) => [d.status, d.therapy_status, d.compliance_pct, d.ahi, d.usage_hours, d.firmware].join('|');

const STATUS_COLOR = {
  online:  { bg: 'var(--bg-e6f9f0)', text: '#0f6e56', dot: '#1d9e75' },
  offline: { bg: 'var(--abg-f1efe8)', text: '#5f5e5a', dot: '#888780' },
  phone:   { bg: 'var(--abg-e8f1fd)', text: '#1d5fb8', dot: '#3b82f6' },
};
const STATUS_LABEL = { online: 'online', offline: 'offline', phone: 'connected to app' };
const statusLabel = (s) => STATUS_LABEL[s] || s;

// therapy_status from GET /devices: running or stopped, nothing when unreported.
function TherapyPill({ status, style }) {
  const label = therapyLabel(status);
  if (!label) return <span className="admin-td-secondary">—</span>;
  const running = String(status).toUpperCase() === 'RUNNING';
  return (
    <span className={`admin-therapy-pill${running ? ' running' : ''}`} style={style}>
      {running ? <LiveBars className="small" /> : <span className="admin-therapy-dot" aria-hidden="true" />}{label}
    </span>
  );
}

// The live API has no clinical numbers until a device's reports are synced; show
// "—" for a missing value instead of a 0 that reads as a measurement.
const hasValue = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
const fmt = (v, suffix = '') => (hasValue(v) ? `${v}${suffix}` : '—');
const complianceColor = (v) => (!hasValue(v) ? 'transparent' : v >= 70 ? '#1d9e75' : v >= 50 ? '#ef9f27' : '#e24b4a');

// ── Main DeviceList Component ──────────────────────────────────────────────────
export default function DeviceList() {
  const navigate = useNavigate();
  const { lastServerPull, setLastServerPull } = useTherapy();
  const notify = useNotify();
  // One page of the registry, searched and filtered on the server: at a
  // thousand devices the whole list took seconds to download on every refresh.
  const [result, setResult] = useState({ items: [], total: 0, totalPages: 1, counts: null });
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');   // the search, sent once typing pauses
  const [statusFilter, setStatusFilterState] = useState('all');
  const [fetching, setLoading] = useState(true);

  // A dealer sees only their own devices (the server will scope /devices the
  // same way; this keeps the list right until it does).
  const access = useAccess();
  const devices = useMemo(() => result.items.filter((d) => access.canSeeDevice(d.serial)), [result.items, access]);
  const loading = fetching || access.dealerLoading;

  const [quickSerial, setQuickSerial] = useState('');
  const [page, setPage] = useState(1);
  const [loadError, setLoadError] = useState(null);

  // The persisted serial is deliberately left intact. Nothing on this page
  // auto-navigates any more, but Reports/Trends/Therapy/Settings and the
  // sidebar's Dashboard link all read it — clearing it here left those pages
  // with no device and, in Reports' case, a blank screen.

  // A new search or filter starts again at page 1. The search goes to the
  // server 300 ms after the last keystroke, not on every one.
  const queryRef = useRef('');
  useEffect(() => {
    const t = setTimeout(() => {
      const next = search.trim();
      if (next === queryRef.current) return;
      queryRef.current = next;
      setQuery(next);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);
  const setStatusFilter = useCallback((value) => { setStatusFilterState(value); setPage(1); }, []);

  // What the page asks the server for. The live refresh reads it too, so it
  // re-reads the page on screen; a reply for an older request is dropped.
  const paramsRef = useRef(null);
  paramsRef.current = { page, limit: PAGE_SIZE, search: query, filter: statusFilter };
  const keyOf = (params) => JSON.stringify(params);
  const loadedRef = useRef(false);

  const fetchDevices = useCallback(async () => {
    const params = paramsRef.current;
    if (!loadedRef.current) setLoading(true);
    setLoadError(null);
    try {
      const data = await devicesAPI.getDevicePage(params);
      if (keyOf(paramsRef.current) !== keyOf(params)) return;
      setResult(data);
      loadedRef.current = true;
      setLastServerPull(new Date());
    } catch (e) {
      if (keyOf(paramsRef.current) !== keyOf(params)) return;
      // A failed load used to reach only the console, so the page fell through
      // to "No devices found matching current filters" — which blames the
      // filters for a server outage.
      setLoadError(e);
      notify.fromError(e, {
        action: 'load the device registry',
        onRetry: () => fetchDevicesRef.current(),
      });
    } finally {
      setLoading(false);
    }
  }, [setLastServerPull, notify]);

  // Retry from a notification must call the current fetch, not the one
  // captured when it failed.
  const fetchDevicesRef = useRef(fetchDevices);
  fetchDevicesRef.current = fetchDevices;

  useEffect(() => {
    fetchDevices();
  }, [fetchDevices, page, query, statusFilter]);

  // Live list: re-read the page on screen quietly while the tab is visible, so
  // a device going online, offline, onto the phone app, or starting therapy
  // shows up in its row without a refresh. Rows are keyed by serial, so React
  // only touches the rows whose values changed; an unchanged page is not set.
  useEffect(() => {
    let inFlight = false;
    let failures = 0;
    let nextTryAt = 0;
    let lastTickAt = 0;
    const tick = async () => {
      if (inFlight || document.visibilityState !== 'visible' || !navigator.onLine) return;
      if (Date.now() < nextTryAt) return;
      // Nobody at the screen: check once a minute instead.
      if (idleFor(IDLE_AFTER_MS) && Date.now() - lastTickAt < IDLE_CHECK_MS) return;
      lastTickAt = Date.now();
      inFlight = true;
      const params = paramsRef.current;
      try {
        const data = await devicesAPI.getDevicePage(params);
        if (keyOf(paramsRef.current) !== keyOf(params)) return;
        setResult((prev) => (JSON.stringify(prev) === JSON.stringify(data) ? prev : data));
        setLastServerPull(new Date());
        failures = 0;
        nextTryAt = 0;
      } catch {
        // Retried later with backoff; the first load already reports errors.
        failures += 1;
        nextTryAt = Date.now() + Math.min(LIST_REFRESH_MS * 2 ** failures, 60_000);
      } finally {
        inFlight = false;
      }
    };
    const timer = setInterval(tick, LIST_REFRESH_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') tick(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [setLastServerPull]);

  const hasAnimated = useRef(false);
  useEffect(() => {
    // Entrance animation runs once, after the first successful load.
    // Nothing rendered means nothing to animate; GSAP warns loudly otherwise.
    if (loading || hasAnimated.current || !devices.length) return undefined;
    hasAnimated.current = true;
    let cancelled = false;
    // gsap is loaded on demand so it stays out of this route's chunk.
    import('gsap').then(({ default: gsap }) => {
      if (cancelled) return;
      gsap.fromTo('.admin-stat-card',
        { opacity: 0, y: 25, scale: 0.96 },
        { opacity: 1, y: 0, scale: 1, duration: 0.45, stagger: 0.08, ease: 'back.out(1.2)' }
      );
      gsap.fromTo('.admin-table-row, .mobile-device-card',
        { opacity: 0, y: 20 },
        { opacity: 1, y: 0, duration: 0.4, stagger: 0.05, ease: 'power2.out', delay: 0.2 }
      );
    });
    return () => { cancelled = true; };
  }, [loading, devices.length]);

  // Handle instant lookup — navigate directly to the device dashboard page
  const handleQuickSubmit = (e) => {
    e.preventDefault();
    const serial = quickSerial.trim().toUpperCase();
    if (!serial) return;
    navigate(`/device/${encodeURIComponent(serial)}`);
  };

  // Handle Enter key on general search input to go directly to matching device
  const handleSearchKeyPress = (e) => {
    if (e.key === 'Enter' && search.trim()) {
      const match = devices.find(
        d => d.serial.toLowerCase() === search.trim().toLowerCase()
      );
      if (match) {
        navigate(`/device/${match.serial}`);
      }
    }
  };

  // Totals cover every device (the server's counts); AHI and compliance come
  // from the rows on screen, since GET /devices carries no clinical numbers.
  const { totalCount, onlineCount, criticalCount, complianceAvg } = useMemo(() => {
    const counts = result.counts;
    return {
      totalCount: counts ? counts.total : devices.length,
      onlineCount: counts ? counts.online : devices.filter(d => d.status === 'online').length,
      criticalCount: devices.filter(d => d.ahi > 5.0).length,
      complianceAvg: (() => {
        const known = devices.filter((d) => hasValue(d.compliance_pct));
        return known.length ? Math.round(known.reduce((acc, d) => acc + Number(d.compliance_pct), 0) / known.length) : null;
      })(),
    };
  }, [result.counts, devices]);

  // The server already searched, filtered and paged: these are the rows to show.
  const filteredDevices = devices;
  const pagedDevices = devices;
  const matchCount = result.total;
  const totalPages = result.totalPages;
  const paginated = matchCount > PAGE_SIZE;
  const registryEmpty = (result.counts ? result.counts.total : matchCount) === 0;

  // A narrowing filter can leave the current page past the end of the list.
  useEffect(() => { setPage((p) => Math.min(p, totalPages)); }, [totalPages]);

  const firstShown = matchCount ? (page - 1) * PAGE_SIZE + 1 : 0;
  const lastShown = Math.min(page * PAGE_SIZE, matchCount);

  function formatLastPulled(date) {
    if (!date) return 'Never';
    const now = new Date();
    const diff = Math.floor((now - date) / 1000);
    if (diff < 10) return 'Just now';
    if (diff < 60) return `${diff}s ago`;
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  return (
    <div className="admin-patients-page">
      {/* Slide-down animation keyframe */}
      <style>{`
        @keyframes slideDown {
          from { opacity: 0; transform: translateY(-12px); }
          to   { opacity: 1; transform: translateY(0); }
        }
      `}</style>

      {/* ── Hello Admin Welcome Banner ── */}
      <div style={{
        background: 'linear-gradient(135deg, rgba(0,71,204,0.07) 0%, rgba(22,224,179,0.07) 100%)',
        border: '1px solid rgba(13,125,230,0.12)',
        borderRadius: 18,
        padding: '18px 24px',
        marginBottom: 24,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        boxShadow: '0 2px 12px rgba(13,125,230,0.06)'
      }}>
        <div>
          <div style={{ fontSize: 13, color: 'var(--fg-6366f1)', fontWeight: 700, letterSpacing: '0.5px', marginBottom: 4 }}>ADMIN PORTAL · Resprox</div>
          <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--fg-163257)', lineHeight: 1.2 }}>
            Device Management
          </div>
          <div style={{ fontSize: 13, color: 'var(--muted)', marginTop: 4 }}>
            Manage and monitor the devices registered to your account
          </div>
        </div>
        <div style={{ textAlign: 'right', fontSize: 12, color: 'var(--muted)' }}>
          <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--fg-94a3b8)', marginBottom: 2 }}>Last pulled from server</div>
          <div style={{ fontSize: 16, fontWeight: 700, color: lastServerPull ? 'var(--accent)' : 'var(--fg-94a3b8)' }}>
            {formatLastPulled(lastServerPull)}
          </div>
          {lastServerPull && (
            <div style={{ fontSize: 10, color: 'var(--fg-94a3b8)', marginTop: 1 }}>
              {lastServerPull.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </div>
          )}
        </div>
      </div>

      {/* ── Stats Bar ── */}
      <div className="admin-stats-bar">
        {[
          { label: 'Total Devices', value: totalCount, icon: <DevicesIcon style={{ color: 'var(--accent)', width: 28, height: 28 }} /> },
          { label: 'Devices Online', value: onlineCount, icon: <BoltIcon style={{ color: '#10b981', width: 28, height: 28 }} /> },
          { label: 'Elevated AHI (>5.0)', value: criticalCount, icon: <WarningIcon style={{ color: 'var(--afg-e24b4a)', width: 28, height: 28 }} />, danger: criticalCount > 0 },
          { label: 'Avg Compliance', value: fmt(complianceAvg, '%'), icon: <CheckCircleIcon style={{ color: 'var(--afg-1d9e75)', width: 28, height: 28 }} /> }
        ].map(s => (
          <div key={s.label} className={`admin-stat-card ${s.danger ? 'danger' : ''}`}>
            <span className="admin-stat-icon" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{s.icon}</span>
            <span className="admin-stat-value">{loading ? <Skel w={48} h={26} /> : s.value}</span>
            <span className="admin-stat-label">{s.label}</span>
          </div>
        ))}
      </div>

      {/* ── Quick Lookup Card ── */}
      <div className="admin-quick-lookup-card" style={{ marginBottom: 24 }}>
        <div style={{
          background: 'linear-gradient(135deg, rgba(0, 71, 204, 0.05) 0%, rgba(22, 224, 179, 0.05) 100%)',
          border: '1px solid rgba(13, 125, 230, 0.15)',
          borderRadius: '16px',
          padding: '20px',
          boxShadow: '0 4px 20px rgba(0,0,0,0.02)'
        }}>
          <h3 style={{ margin: '0 0 10px 0', fontSize: 15, fontWeight: 750, color: 'var(--accent)', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <SearchIcon style={{ color: 'var(--accent)' }} /> Instant Serial Dashboard Lookup
          </h3>
          <form onSubmit={handleQuickSubmit} style={{ display: 'flex', gap: 10 }}>
            <input
              type="text"
              placeholder="Enter a device serial number"
              value={quickSerial}
              onChange={e => setQuickSerial(e.target.value)}
              style={{
                flex: 1,
                padding: '10px 14px',
                borderRadius: '10px',
                border: '1px solid var(--bd-cbd5e1)',
                fontSize: 14,
                fontFamily: 'monospace',
                letterSpacing: '0.5px'
              }}
            />
            <button
              type="submit"
              style={{
                background: 'var(--brand-gradient)',
                color: 'white',
                border: 'none',
                borderRadius: '10px',
                padding: '10px 20px',
                fontWeight: 700,
                cursor: 'pointer',
                boxShadow: '0 2px 8px rgba(13, 125, 230, 0.2)',
                display: 'flex', alignItems: 'center', gap: 8
              }}
            >
              Show Metrics
            </button>
          </form>
        </div>
      </div>

      {/* ── Toolbar ── */}
      <div className="admin-toolbar">
        <div className="admin-search-wrap">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
          </svg>
          <input
            className="admin-search-input"
            placeholder="Search by serial number…"
            value={search}
            onChange={e => setSearch(e.target.value)}
            onKeyDown={handleSearchKeyPress}
          />
          {search && (
            <button className="admin-search-clear" onClick={() => setSearch('')}>✕</button>
          )}
        </div>

        <div className="admin-filter-pills">
          {['all', 'online', 'phone', 'offline'].map(s => (
            <button
              key={s}
              className={`admin-filter-pill ${statusFilter === s ? 'active' : ''}`}
              onClick={() => setStatusFilter(s)}
            >
              {s === 'all' ? 'All Devices' : statusLabel(s)}
            </button>
          ))}
        </div>

        <span className="admin-count-label">
          {loading
            ? '…'
            : paginated
              ? `${firstShown}–${lastShown} of ${matchCount}`
              : `${matchCount} device${matchCount !== 1 ? 's' : ''}`}
        </span>
      </div>

      {/* ── Grid/Table Content ── */}
      {loading ? (
        <DeviceListSkeleton rows={5} />
      ) : loadError ? (
        <ErrorPanel error={loadError} action="load the device registry" onRetry={fetchDevices} />
      ) : filteredDevices.length === 0 ? (
        <div className="admin-empty" style={{ background: 'var(--panel-strong)', borderRadius: 16, padding: 32, border: '1px solid var(--line)', textAlign: 'center' }}>
          <p style={{ margin: 0, color: 'var(--muted)', fontWeight: 600 }}>
            {registryEmpty
              ? 'No devices on this account yet. A device appears here once it has connected to Wi-Fi and sent its first data.'
              : 'No devices match this search or filter.'}
          </p>
          {!registryEmpty && (search || statusFilter !== 'all') && (
            <button className="icon-text-button" style={{ marginTop: 14 }} onClick={() => { setSearch(''); setStatusFilter('all'); }}>Clear search and filter</button>
          )}
        </div>
      ) : (
        <>
          {/* Desktop Table View */}
          <div className="desktop-table-view admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Device Serial</th>
                  <th>Model</th>
                  <th>Compliance</th>
                  <th>AHI</th>
                  <th>Usage</th>
                  <th>Status</th>
                  <th>Therapy</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {pagedDevices.map(d => {
                  const sc = STATUS_COLOR[d.status] || STATUS_COLOR.offline;
                  return (
                    <LiveValue
                      as="tr"
                      key={d.serial}
                      scope={d.serial}
                      watch={rowSignature(d)}
                      className="admin-table-row"
                      onClick={() => { navigate(`/device/${d.serial}`); }}
                      style={{ cursor: 'pointer' }}
                    >
                      <td>
                        <strong style={{ color: 'var(--accent)', fontFamily: 'monospace', fontSize: 15 }}>{d.serial}</strong>
                        <div style={{ fontSize: 11, color: 'var(--muted)' }}>FW: {d.firmware}</div>
                      </td>
                      <td className="admin-td-secondary">{d.raw?.model || '—'}</td>
                      <td>
                        <div className="admin-compliance-wrap">
                          <div className="admin-compliance-bar">
                            <div className="admin-compliance-fill" style={{
                              width: `${hasValue(d.compliance_pct) ? d.compliance_pct : 0}%`,
                              background: complianceColor(d.compliance_pct)
                            }} />
                          </div>
                          <span className="admin-compliance-num">{fmt(d.compliance_pct, '%')}</span>
                        </div>
                      </td>
                      <td>
                        <span className="admin-badge" style={{
                          background: !hasValue(d.ahi) ? 'var(--bg-f1f5f9)' : d.ahi <= 5.0 ? 'var(--bg-e6f9f0)' : 'var(--abg-faece7)',
                          color: !hasValue(d.ahi) ? 'var(--fg-64748b)' : d.ahi <= 5.0 ? 'var(--fg-0f6e56)' : 'var(--afg-993c1d)'
                        }}>
                          {fmt(d.ahi)}
                        </span>
                      </td>
                      <td className="admin-td-secondary">{fmt(d.usage_hours, 'h')}</td>
                      <td>
                        <span className="admin-status-pill" style={{ background: sc.bg, color: sc.text }}>
                          <span className="admin-status-dot" style={{ background: sc.dot }} />
                          {statusLabel(d.status)}
                        </span>
                      </td>
                      <td><TherapyPill status={d.therapy_status} /></td>
                      <td>
                        <button
                          className="admin-view-btn"
                          onClick={e => { e.stopPropagation(); navigate(`/device/${d.serial}`); }}
                        >
                          View Metrics
                        </button>
                      </td>
                    </LiveValue>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Card List View */}
          <div className="mobile-cards-view mobile-device-cards-grid">
            {pagedDevices.map(d => {
              const sc = STATUS_COLOR[d.status] || STATUS_COLOR.offline;
              return (
                <LiveValue
                  key={d.serial}
                  scope={d.serial}
                  watch={rowSignature(d)}
                  className="mobile-device-card"
                  onClick={() => navigate(`/device/${d.serial}`)}
                >
                  <div className="mobile-device-card-header">
                    <span className="mobile-device-card-serial">{d.serial}</span>
                    <span className="admin-status-pill" style={{ background: sc.bg, color: sc.text, margin: 0 }}>
                      <span className="admin-status-dot" style={{ background: sc.dot }} />
                      {statusLabel(d.status)}
                    </span>
                  </div>
                  <div className="mobile-device-card-info">
                    {d.raw?.model || '—'} · FW: {d.firmware}
                  </div>
                  {therapyLabel(d.therapy_status) && <TherapyPill status={d.therapy_status} style={{ marginTop: 8 }} />}

                  {/* Compliance bar */}
                  <div style={{ marginTop: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, fontWeight: 700, color: 'var(--text)', marginBottom: 4 }}>
                      <span>Compliance</span>
                      <span>{fmt(d.compliance_pct, '%')}</span>
                    </div>
                    <div className="admin-compliance-bar" style={{ height: 6, margin: 0 }}>
                      <div className="admin-compliance-fill" style={{
                        width: `${hasValue(d.compliance_pct) ? d.compliance_pct : 0}%`,
                        background: complianceColor(d.compliance_pct)
                      }} />
                    </div>
                  </div>

                  {/* Stat pills */}
                  <div className="mobile-device-card-metrics">
                    <div className="mobile-device-metric-pill">
                      <div className="mobile-device-metric-label">AHI</div>
                      <div className="mobile-device-metric-value" style={{ color: !hasValue(d.ahi) ? undefined : d.ahi <= 5.0 ? 'var(--afg-1d9e75)' : 'var(--afg-e24b4a)' }}>
                        {fmt(d.ahi)}
                      </div>
                    </div>
                    <div className="mobile-device-metric-pill">
                      <div className="mobile-device-metric-label">Usage</div>
                      <div className="mobile-device-metric-value">
                        {fmt(d.usage_hours, 'h')}
                      </div>
                    </div>
                  </div>
                </LiveValue>
              );
            })}
          </div>

          {paginated && (
            <nav className="device-pager" aria-label="Device list pages">
              <span className="device-pager-count">
                Showing <strong>{firstShown}–{lastShown}</strong> of {matchCount} devices
              </span>

              <div className="device-pager-controls">
                <button type="button" onClick={() => setPage(1)} disabled={page === 1} aria-label="First page">«</button>
                <button type="button" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1}>Previous</button>

                {pageWindow(page, totalPages).map((n, i) => (
                  n === GAP
                    ? <span key={`gap${i}`} className="device-pager-gap">…</span>
                    : (
                      <button
                        key={n}
                        type="button"
                        className={n === page ? 'active' : ''}
                        aria-current={n === page ? 'page' : undefined}
                        onClick={() => setPage(n)}
                      >
                        {n}
                      </button>
                    )
                ))}

                <button type="button" onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page === totalPages}>Next</button>
                <button type="button" onClick={() => setPage(totalPages)} disabled={page === totalPages} aria-label="Last page">»</button>
              </div>
            </nav>
          )}
        </>
      )}
    </div>
  );
}

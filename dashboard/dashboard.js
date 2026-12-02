/**
 * Nirma Smart Attendance - Full Dashboard Script
 * Manages full-screen analytics, batch simulations, filtering, and printing.
 */

document.addEventListener('DOMContentLoaded', async () => {
  const dashTargetSelect = document.getElementById('dashTargetSelect');
  const courseSearchInput = document.getElementById('courseSearchInput');
  const attendanceTableBody = document.getElementById('attendanceTableBody');

  let currentTarget = 85;
  let records = [];
  let courseDetails = {};
  let currentTab = 'all';
  let searchQuery = '';
  let rowSimulations = {}; // { [id]: { miss: 0, attend: 0 } }

  // Load target preference
  if (window.AttendanceStorage) {
    currentTarget = await window.AttendanceStorage.getTargetPercentage();
  }
  if (dashTargetSelect) {
    dashTargetSelect.value = String(currentTarget);
    dashTargetSelect.addEventListener('change', async (e) => {
      currentTarget = Number(e.target.value);
      if (window.AttendanceStorage) {
        await window.AttendanceStorage.setTargetPercentage(currentTarget);
      }
      renderDashboard();
    });
  }

  let hasAutoSyncedDetails = false;

  // Load attendance data
  await loadAttendanceData();

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'local' && (changes.nsa_course_details || changes.nsa_attendance_cache)) {
        loadAttendanceData();
      }
    });
  }

  const btnSyncDates = document.getElementById('btnSyncDates');
  const btnHeaderSyncDates = document.getElementById('btnHeaderSyncDates');
  if (btnSyncDates) {
    btnSyncDates.addEventListener('click', () => syncAllCourseDates(false));
  }
  if (btnHeaderSyncDates) {
    btnHeaderSyncDates.addEventListener('click', () => syncAllCourseDates(false));
  }

  const btnRefreshDashboard = document.getElementById('btnRefreshDashboard');
  if (btnRefreshDashboard) {
    btnRefreshDashboard.addEventListener('click', async () => {
      await loadAttendanceData();
    });
  }

  function syncAllCourseDates(isAuto = false) {
    if (typeof chrome === 'undefined' || !chrome.tabs || !chrome.tabs.query) return;

    const setSyncLabel = (text, disabled = false) => {
      if (btnSyncDates) {
        btnSyncDates.disabled = disabled;
        btnSyncDates.lastChild.textContent = ` ${text}`;
      }
      if (btnHeaderSyncDates) {
        btnHeaderSyncDates.disabled = disabled;
        btnHeaderSyncDates.classList.toggle('nsa-spinning', disabled);
      }
    };

    chrome.tabs.query({ url: '*://mis.nirmauni.ac.in/Reports/StudentAttendanceReport.aspx*' }, (tabs) => {
      if (!tabs || tabs.length === 0) {
        if (!isAuto) {
          setSyncLabel('Open MIS tab first', false);
          setTimeout(() => setSyncLabel('Sync Dates', false), 2500);
        }
        return;
      }

      setSyncLabel('Syncing dates...', true);
      chrome.tabs.sendMessage(tabs[0].id, { action: 'SYNC_ALL_DETAILS' }, async (res) => {
        if (chrome.runtime.lastError || !res) {
          setSyncLabel(isAuto ? 'Sync Dates' : 'Reload MIS tab', false);
          if (!isAuto) setTimeout(() => setSyncLabel('Sync Dates', false), 2500);
          return;
        }

        if (res.success) {
          if (window.AttendanceStorage && typeof window.AttendanceStorage.getCourseDetails === 'function') {
            courseDetails = await window.AttendanceStorage.getCourseDetails();
          }
          renderTableRows();
          setSyncLabel(`Synced (${res.syncedCount}/${res.totalCount})`, false);
          setTimeout(() => setSyncLabel('Sync Dates', false), 3000);
        } else {
          setSyncLabel(res.reason === 'NO_MAIN_TABLE' ? 'Go to MIS table' : 'Sync Dates', false);
          setTimeout(() => setSyncLabel('Sync Dates', false), 3000);
        }
      });
    });
  }

  function formatTimeAgo(timestampMs) {
    const diffMs = Math.max(0, Date.now() - Number(timestampMs));
    const totalHours = Math.floor(diffMs / (1000 * 60 * 60));
    const days = Math.floor(totalHours / 24);
    const hours = totalHours % 24;

    if (days === 0 && hours === 0) return 'Just now';
    if (days === 0) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
    return `${days} day${days === 1 ? '' : 's'}${hours > 0 ? `, ${hours} hr${hours === 1 ? '' : 's'}` : ''} ago`;
  }

  async function loadAttendanceData() {
    if (window.AttendanceStorage) {
      const cache = await window.AttendanceStorage.getAttendanceData();
      if (cache && cache.records && cache.records.length > 0) {
        records = cache.records;
        if (cache.lastUpdated) {
          const dt = new Date(cache.lastUpdated);
          document.getElementById('footerTimestamp').textContent = `Last synchronized: ${dt.toLocaleDateString()} ${dt.toLocaleTimeString()}`;
        }
      }
      if (typeof window.AttendanceStorage.getCourseDetails === 'function') {
        courseDetails = await window.AttendanceStorage.getCourseDetails();
      }
    }

    // Try requesting live data if an attendance tab is currently active/open
    if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.query) {
      chrome.tabs.query({ url: '*://mis.nirmauni.ac.in/Reports/StudentAttendanceReport.aspx*' }, (tabs) => {
        if (tabs && tabs.length > 0) {
          chrome.tabs.sendMessage(tabs[0].id, { action: 'GET_ATTENDANCE_DATA' }, (res) => {
            if (res && res.records && res.records.length > 0) {
              records = res.records;
              renderDashboard();
            }
          });
        }
      });
    }

    renderDashboard();

    if (!hasAutoSyncedDetails && records.length > 0) {
      const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
      const needsSync = records.some(r => {
        const id = r.id || `${r.courseCode}_${r.loadType}`;
        const d = courseDetails[id];
        if (!d || !d.latestSessionTimestamp || !d.syncedAt) return true;
        const syncedTime = new Date(d.syncedAt).getTime();
        return isNaN(syncedTime) || (Date.now() - syncedTime) > SIX_HOURS_MS;
      });
      if (needsSync) {
        hasAutoSyncedDetails = true;
        syncAllCourseDates(true);
      }
    }
  }

  // Filter Tabs
  document.querySelectorAll('.nsa-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.nsa-tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      currentTab = tab.getAttribute('data-tab');
      renderTableRows();
    });
  });

  // Search input
  courseSearchInput.addEventListener('input', (e) => {
    searchQuery = e.target.value.toLowerCase().trim();
    renderTableRows();
  });

  function renderDashboard() {
    renderTopMetrics();
    renderTableRows();
  }

  function renderTopMetrics() {
    const calc = window.AttendanceCalculations;
    if (!calc) return;

    if (!records || records.length === 0) {
      return;
    }

    let totalSafeBunks = 0;
    let lowCount = 0;

    records.forEach(r => {
      const id = r.id || `${r.courseCode}_${r.loadType}`;
      const sim = rowSimulations[id] || { miss: 0, attend: 0 };
      const p = Number(r.present) || 0;
      const t = Number(r.total) || 0;

      const sp = p + sim.attend;
      const st = t + sim.attend + sim.miss;

      const curPct = calc.calculatePercentage(sp, st);
      if (curPct < currentTarget) {
        lowCount++;
      } else {
        totalSafeBunks += calc.calculateSafeBunks(sp, st, currentTarget);
      }
    });

    const mTotal = document.getElementById('metricTotalCourses');
    const mLow = document.getElementById('metricLowCourses');
    const mSafe = document.getElementById('metricTotalSafeBunks');

    if (mTotal) mTotal.textContent = String(records.length);
    if (mLow) mLow.textContent = String(lowCount);
    if (mSafe) mSafe.textContent = String(totalSafeBunks);
  }

  function renderTableRows() {
    const calc = window.AttendanceCalculations;
    if (!calc || !records || records.length === 0) {
      attendanceTableBody.innerHTML = `
        <tr>
          <td colspan="10" class="nsa-table-empty">
            No attendance records found. Open the Nirma Student Attendance Report page to sync data.
          </td>
        </tr>
      `;
      return;
    }

    // Filtering
    let filtered = records.filter(r => {
      // Tab filter
      const p = Number(r.present) || 0;
      const t = Number(r.total) || 0;
      const pct = calc.calculatePercentage(p, t);

      if (currentTab === 'low' && pct >= currentTarget) return false;
      if (currentTab === 'lecture' && r.loadType !== 'Lecture') return false;
      if (currentTab === 'practical' && r.loadType !== 'Practical') return false;

      // Search filter
      if (searchQuery) {
        const text = `${r.courseName} ${r.loadType}`.toLowerCase();
        if (!text.includes(searchQuery)) return false;
      }

      return true;
    });

    if (filtered.length === 0) {
      attendanceTableBody.innerHTML = `
        <tr>
          <td colspan="10" class="nsa-table-empty">
            No courses match the active filter or search query.
          </td>
        </tr>
      `;
      return;
    }

    let rowsHtml = '';
    filtered.forEach(r => {
      const id = r.id || `${r.courseCode}_${r.loadType}`;
      const sim = rowSimulations[id] || { miss: 0, attend: 0 };
      const p = Number(r.present) || 0;
      const t = Number(r.total) || 0;
      const abs = Number(r.absent) || (t - p);

      const basePct = calc.calculatePercentage(p, t);
      const safeBunks = calc.calculateSafeBunks(p, t, currentTarget);
      const reqClasses = calc.calculateRequiredClasses(p, t, currentTarget);

      // What-if simulated stats
      const sp = p + sim.attend;
      const st = t + sim.attend + sim.miss;
      const projPct = calc.calculatePercentage(sp, st);
      const diff = Math.round((projPct - basePct) * 100) / 100;
      const isBelow = projPct < currentTarget;

      const typeTag = r.loadType === 'Practical' ? 'nsa-tag-prac' : 'nsa-tag-lec';
      const details = courseDetails[id];
      const lastUpdateHtml = (details && details.latestSessionTimestamp)
        ? `<span class="nsa-last-update-text" title="Latest session: ${details.latestSessionDate}">${formatTimeAgo(details.latestSessionTimestamp)}</span>`
        : `<span style="font-size: 11.5px; color: #94a3b8; white-space: nowrap;" title="Keep Nirma MIS main attendance tab open and click refresh">Not synced</span>`;

      let staleWarningHtml = '';
      if (details && details.latestSessionTimestamp) {
        const diffMs = Math.max(0, Date.now() - Number(details.latestSessionTimestamp));
        const fiveDaysMs = 5 * 24 * 60 * 60 * 1000;
        if (diffMs > fiveDaysMs) {
          const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
          staleWarningHtml = `
            <span class="nsa-badge nsa-badge-warning" style="margin-top: 5px; font-size: 11px; padding: 3px 8px;" title="Last recorded session was ${formatTimeAgo(details.latestSessionTimestamp)} (${details.latestSessionDate})">
              <span class="nsa-dot nsa-dot-warning"></span>Last update ${diffDays} days ago
            </span>
          `;
        }
      }

      rowsHtml += `
        <tr data-row-id="${id}">
          <td>
            <div style="font-weight: 700; color: #0f172a;">${r.courseName}</div>
          </td>
          <td>
            <span class="nsa-type-tag ${typeTag}">${r.loadType}</span>
          </td>
          <td><strong>${p}</strong></td>
          <td>${abs}</td>
          <td>${t}</td>
          <td>
            <span style="font-weight: 700; color: ${basePct >= currentTarget ? '#10b981' : '#ef4444'}">
              ${basePct}%
            </span>
          </td>
          <td>
            <div style="display: flex; flex-direction: column; align-items: flex-start;">
              ${basePct >= currentTarget ? `
                <span class="nsa-badge nsa-badge-safe" title="Can miss ${safeBunks} classes">
                  <span class="nsa-dot nsa-dot-safe"></span>${safeBunks} Leave${safeBunks !== 1 ? 's' : ''} Safe
                </span>
              ` : `
                <span class="nsa-badge nsa-badge-danger" title="Attend ${reqClasses} consecutive classes">
                  <span class="nsa-dot nsa-dot-danger"></span>Need +${reqClasses}
                </span>
              `}
              ${staleWarningHtml}
            </div>
          </td>
          <td>
            <div class="nsa-stepper-inline">
              <span style="font-size: 11px; color:#64748b;">Leaves:</span>
              <div class="nsa-stepper-item">
                <button type="button" data-act="d-miss-dec" data-id="${id}">-</button>
                <span class="nsa-row-miss">${sim.miss}</span>
                <button type="button" data-act="d-miss-inc" data-id="${id}">+</button>
              </div>
              <span style="font-size: 11px; color:#64748b; margin-left: 6px;">Attend:</span>
              <div class="nsa-stepper-item">
                <button type="button" data-act="d-att-dec" data-id="${id}">-</button>
                <span class="nsa-row-att">${sim.attend}</span>
                <button type="button" data-act="d-att-inc" data-id="${id}">+</button>
              </div>
            </div>
          </td>
          <td>
            <div style="display: flex; flex-direction: column; align-items: flex-start;">
              <span class="nsa-row-proj-pct" style="font-size: 15px; font-weight: 800; color: ${isBelow ? '#ef4444' : '#10b981'}">
                ${projPct}%
              </span>
              <span class="nsa-row-proj-diff" style="font-size: 10.5px; color: ${diff >= 0 ? '#10b981' : '#ef4444'}">
                (${diff >= 0 ? '+' : ''}${diff}%)
              </span>
            </div>
          </td>
          <td>
            ${lastUpdateHtml}
          </td>
        </tr>
      `;
    });

    attendanceTableBody.innerHTML = rowsHtml;
  }

  // Instant in-place row simulator update (0ms latency, zero table rebuild)
  function updateRowSimulatorUI(id) {
    const calc = window.AttendanceCalculations;
    if (!calc) return;
    const r = records.find(rec => (rec.id || `${rec.courseCode}_${rec.loadType}`) === id);
    if (!r) return;

    const sim = rowSimulations[id] || { miss: 0, attend: 0 };
    const p = Number(r.present) || 0;
    const t = Number(r.total) || 0;
    const basePct = calc.calculatePercentage(p, t);
    const sp = p + sim.attend;
    const st = t + sim.attend + sim.miss;
    const projPct = calc.calculatePercentage(sp, st);
    const diff = Math.round((projPct - basePct) * 100) / 100;
    const isBelow = projPct < currentTarget;

    const row = attendanceTableBody.querySelector(`tr[data-row-id="${CSS.escape ? CSS.escape(id) : id}"]`);
    if (row) {
      const missEl = row.querySelector('.nsa-row-miss');
      const attEl = row.querySelector('.nsa-row-att');
      const projEl = row.querySelector('.nsa-row-proj-pct');
      const diffEl = row.querySelector('.nsa-row-proj-diff');

      if (missEl) missEl.textContent = String(sim.miss);
      if (attEl) attEl.textContent = String(sim.attend);
      if (projEl) {
        projEl.textContent = `${projPct}%`;
        projEl.style.color = isBelow ? '#ef4444' : '#10b981';
      }
      if (diffEl) {
        diffEl.textContent = `(${diff >= 0 ? '+' : ''}${diff}%)`;
        diffEl.style.color = diff >= 0 ? '#10b981' : '#ef4444';
      }
    }

    renderTopMetrics();
  }

  // Single delegated listener on table body (never detached, responds instantly to rapid clicks)
  attendanceTableBody.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();

    const act = btn.getAttribute('data-act');
    const id = btn.getAttribute('data-id');
    rowSimulations[id] = rowSimulations[id] || { miss: 0, attend: 0 };

    if (act === 'd-miss-inc') rowSimulations[id].miss++;
    if (act === 'd-miss-dec') rowSimulations[id].miss = Math.max(0, rowSimulations[id].miss - 1);
    if (act === 'd-att-inc') rowSimulations[id].attend++;
    if (act === 'd-att-dec') rowSimulations[id].attend = Math.max(0, rowSimulations[id].attend - 1);

    updateRowSimulatorUI(id);
  });
});

/**
 * Nirma Smart Attendance - Full Dashboard Script
 * Manages full-screen analytics, batch simulations, filtering, and printing.
 */

document.addEventListener('DOMContentLoaded', async () => {
  const dashTargetSeg = document.getElementById('dashTargetSeg');
  const dashTabsSeg = document.getElementById('dashTabsSeg');
  const courseSearchInput = document.getElementById('courseSearchInput');
  const attendanceTableBody = document.getElementById('attendanceTableBody');

  let currentTarget = 85;
  let records = [];
  let courseDetails = {};
  let syncStatus = null;
  let dashTimetableData = null;
  let dashSelectedBatch = 'ALL';
  let currentTab = 'all';
  let searchQuery = '';
  let rowSimulations = {}; // { [id]: { miss: 0, attend: 0 } }

  const syncDashSegThumb = (container) => {
    if (!container) return;
    const thumb = container.querySelector('.nsa-seg-thumb');
    const activeBtn = container.querySelector('.active');
    if (thumb && activeBtn && activeBtn.offsetWidth > 0) {
      thumb.style.width = `${activeBtn.offsetWidth}px`;
      thumb.style.transform = `translateX(${activeBtn.offsetLeft}px)`;
    }
  };

  const syncDashTargetSeg = (targetVal) => {
    if (!dashTargetSeg) return;
    dashTargetSeg.querySelectorAll('.nsa-batch-pill').forEach(btn => {
      if (Number(btn.getAttribute('data-target')) === targetVal) btn.classList.add('active');
      else btn.classList.remove('active');
    });
    syncDashSegThumb(dashTargetSeg);
  };

  // Load target preference
  if (window.AttendanceStorage) {
    currentTarget = await window.AttendanceStorage.getTargetPercentage();
  }
  syncDashTargetSeg(currentTarget);
  requestAnimationFrame(() => {
    syncDashSegThumb(dashTargetSeg);
    syncDashSegThumb(dashTabsSeg);
  });

  if (dashTargetSeg) {
    dashTargetSeg.querySelectorAll('.nsa-batch-pill').forEach(btn => {
      btn.addEventListener('click', async () => {
        currentTarget = Number(btn.getAttribute('data-target'));
        syncDashTargetSeg(currentTarget);
        if (window.AttendanceStorage) {
          await window.AttendanceStorage.setTargetPercentage(currentTarget);
        }
        renderDashboard();
      });
    });
  }

  let hasAutoSyncedDetails = false;

  // Load attendance data
  await loadAttendanceData();

  const renderDashCalendarSyncWidget = (msgOverride = '') => {
    const widget = document.getElementById('nsa-cal-sync-widget');
    if (!widget || !window.TimetableUtils || typeof window.TimetableUtils.renderSyncFooterHTML !== 'function') return;
    if (!msgOverride && syncStatus && syncStatus.status === 'syncing') {
      const existingPill = widget.querySelector('.nsa-cal-sync-pill.is-syncing');
      if (existingPill) {
        const pct = Math.max(0, Math.min(100, Number(syncStatus.progress) || 0));
        const done = Number(syncStatus.completedCourses) || 0;
        const total = Number(syncStatus.totalCourses) || 0;
        const fillEl = existingPill.querySelector('.nsa-cal-sync-fill');
        const pctEl = existingPill.querySelector('.nsa-cal-sync-prog-top strong');
        const countEl = existingPill.querySelector('.nsa-cal-sync-count');
        if (fillEl) fillEl.style.width = `${pct}%`;
        if (pctEl) pctEl.textContent = `${pct}%`;
        if (countEl && total > 0) countEl.textContent = `(${done}/${total})`;
        return;
      }
    }
    widget.innerHTML = window.TimetableUtils.renderSyncFooterHTML(syncStatus, courseDetails, records, msgOverride);
  };

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      if (changes.nsa_sync_status) {
        syncStatus = changes.nsa_sync_status.newValue || null;
        renderDashCalendarSyncWidget();
        if (syncStatus && (syncStatus.status === 'complete' || syncStatus.status === 'partial')) {
          const calOverlayEl = document.getElementById('nsa-calendar-overlay');
          if (calOverlayEl && calOverlayEl.classList.contains('open') && typeof onDashCalendarNavAction === 'function') {
            onDashCalendarNavAction({ refreshOnly: true });
          }
        }
      }
      if (changes.nsa_timetable_json) {
        const tt = changes.nsa_timetable_json.newValue;
        dashTimetableData = tt && tt.data ? tt.data : null;
      }
      if (changes.nsa_selected_batch) {
        dashSelectedBatch = changes.nsa_selected_batch.newValue || 'ALL';
      }
      if (changes.nsa_course_details && (!syncStatus || syncStatus.status !== 'syncing')) {
        courseDetails = changes.nsa_course_details.newValue || {};
        renderTableRows();
      }
      if (changes.nsa_attendance_cache) {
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
          renderDashCalendarSyncWidget('Open Nirma MIS tab to sync');
          setTimeout(() => {
            setSyncLabel('Sync Dates', false);
            renderDashCalendarSyncWidget();
          }, 2600);
        }
        return;
      }

      setSyncLabel('Syncing dates...', true);
      chrome.tabs.sendMessage(tabs[0].id, { action: 'SYNC_ALL_DETAILS' }, async (res) => {
        if (chrome.runtime.lastError || !res) {
          setSyncLabel(isAuto ? 'Sync Dates' : 'Reload MIS tab', false);
          if (!isAuto) {
            renderDashCalendarSyncWidget('Reload MIS tab to sync');
            setTimeout(() => {
              setSyncLabel('Sync Dates', false);
              renderDashCalendarSyncWidget();
            }, 2600);
          }
          return;
        }

        if (res.success) {
          if (window.AttendanceStorage && typeof window.AttendanceStorage.getCourseDetails === 'function') {
            courseDetails = await window.AttendanceStorage.getCourseDetails();
          }
          if (window.AttendanceStorage && typeof window.AttendanceStorage.getSyncStatus === 'function') {
            syncStatus = await window.AttendanceStorage.getSyncStatus();
          }
          renderTableRows();
          renderDashCalendarSyncWidget();
          if (typeof onDashCalendarNavAction === 'function') {
            const calOverlayEl = document.getElementById('nsa-calendar-overlay');
            if (calOverlayEl && calOverlayEl.classList.contains('open')) {
              onDashCalendarNavAction({ refreshOnly: true });
            }
          }
          setSyncLabel(`Synced (${res.syncedCount}/${res.totalCount})`, false);
          setTimeout(() => setSyncLabel('Sync Dates', false), 3000);
        } else {
          setSyncLabel(res.reason === 'NO_MAIN_TABLE' ? 'Go to MIS table' : 'Sync Dates', false);
          renderDashCalendarSyncWidget(res.reason === 'NO_MAIN_TABLE' ? 'Open MIS table to sync' : '');
          setTimeout(() => {
            setSyncLabel('Sync Dates', false);
            renderDashCalendarSyncWidget();
          }, 3000);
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
      if (typeof window.AttendanceStorage.getSyncStatus === 'function') {
        syncStatus = await window.AttendanceStorage.getSyncStatus();
      }
      if (typeof window.AttendanceStorage.getTimetable === 'function') {
        const tt = await window.AttendanceStorage.getTimetable();
        dashTimetableData = tt && tt.data ? tt.data : null;
      }
      if (typeof window.AttendanceStorage.getSelectedBatch === 'function') {
        dashSelectedBatch = await window.AttendanceStorage.getSelectedBatch();
      }
    }

    // Try requesting live data if an attendance tab is currently active/open
    if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.query) {
      chrome.tabs.query({ url: '*://mis.nirmauni.ac.in/Reports/StudentAttendanceReport.aspx*' }, (tabs) => {
        if (tabs && tabs.length > 0) {
          chrome.tabs.sendMessage(tabs[0].id, { action: 'GET_ATTENDANCE_DATA' }, (res) => {
            if (chrome.runtime.lastError) return;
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
      syncDashSegThumb(dashTabsSeg);
      currentTab = tab.getAttribute('data-tab');
      renderTableRows();
    });
  });

  window.addEventListener('resize', () => {
    syncDashSegThumb(dashTargetSeg);
    syncDashSegThumb(dashTabsSeg);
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
      if (window.TimetableUtils && typeof window.TimetableUtils.computeCoursePendingStats === 'function') {
        const lookup = window.TimetableUtils.buildSessionLookup(records, courseDetails, new Date());
        const pending = window.TimetableUtils.computeCoursePendingStats(r, details, dashTimetableData, dashSelectedBatch, lookup, new Date());
        if (pending) {
          staleWarningHtml = `
            <span class="nsa-badge nsa-badge-warning" style="margin-top: 5px; font-size: 11px; padding: 3px 8px;" title="${escapeHtml(pending.longMessage)}">
              <span class="nsa-dot nsa-dot-warning"></span>${escapeHtml(pending.shortLabel)}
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

  // =========================================================================
  // Full-Page Open Calendar Modal (Timetable Import & Dynamic Batch Viewer)
  // =========================================================================
  const btnOpenDashCalendar = document.getElementById('btnOpenDashCalendar');
  const calOverlay = document.getElementById('nsa-calendar-overlay');
  const calClose = document.getElementById('nsa-calendar-close');
  const calBack = document.getElementById('nsa-calendar-back');
  const calCancel = document.getElementById('nsa-calendar-cancel');
  const calDone = document.getElementById('nsa-calendar-done-btn');
  const calCopyBtn = document.getElementById('nsa-copy-prompt-btn');
  const calTogglePromptBtn = document.getElementById('nsa-toggle-prompt-btn');
  const calSubmitBtn = document.getElementById('nsa-calendar-submit-btn');

  if (calTogglePromptBtn) {
    calTogglePromptBtn.addEventListener('click', () => {
      const preview = document.getElementById('nsa-cal-prompt-preview');
      if (!preview) return;
      const isHidden = preview.style.display === 'none' || !preview.style.display;
      preview.style.display = isHidden ? 'block' : 'none';
      calTogglePromptBtn.textContent = isHidden ? 'Hide Preview' : 'Show Preview';
      calTogglePromptBtn.setAttribute('aria-expanded', isHidden ? 'true' : 'false');
    });
  }
  const ttEditBtn = document.getElementById('nsa-tt-edit-btn');

  let calCloseTimer = null;
  const closeDashCalendar = () => {
    const hoverPop = document.getElementById('nsa-tt-hover-popover');
    if (hoverPop) hoverPop.classList.remove('visible');
    const modalEl = document.getElementById('nsa-calendar-modal');
    if (!calOverlay) return;

    const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion || !modalEl) {
      calOverlay.classList.remove('nsa-visible', 'open');
      return;
    }

    let dx = 0;
    let dy = 0;
    if (btnOpenDashCalendar && typeof btnOpenDashCalendar.getBoundingClientRect === 'function') {
      const modalRect = modalEl.getBoundingClientRect();
      const tRect = btnOpenDashCalendar.getBoundingClientRect();
      if (tRect.width > 0 || tRect.height > 0) {
        dx = (tRect.left + tRect.width / 2) - (modalRect.left + modalRect.width / 2);
        dy = (tRect.top + tRect.height / 2) - (modalRect.top + modalRect.height / 2);
      }
    }

    calOverlay.classList.remove('nsa-visible');
    modalEl.style.transition = 'transform 0.34s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.28s ease';
    modalEl.style.transform = `translate(${dx}px, ${dy}px) scale(0.1)`;
    modalEl.style.opacity = '0';

    clearTimeout(calCloseTimer);
    calCloseTimer = setTimeout(() => {
      calOverlay.classList.remove('open');
      modalEl.style.transition = '';
      modalEl.style.transform = '';
      modalEl.style.opacity = '';
    }, 340);
  };

  const showDashImportView = () => {
    const modalEl = document.getElementById('nsa-calendar-modal');
    if (modalEl) modalEl.classList.remove('nsa-cal-modal-wide');
    const loadingView = document.getElementById('nsa-cal-loading-view');
    const importView = document.getElementById('nsa-cal-import-view');
    const ttView = document.getElementById('nsa-cal-timetable-view');
    const footerImport = document.getElementById('nsa-cal-footer-import');
    const footerView = document.getElementById('nsa-cal-footer-view');
    const titleEl = document.getElementById('nsa-cal-title');
    const subEl = document.querySelector('#nsa-calendar-modal .nsa-cal-sub');
    const headerActions = document.getElementById('nsa-tt-header-actions');
    const branchBadge = document.getElementById('nsa-tt-branch-badge');
    const cfgMenu = document.getElementById('nsa-tt-config-menu');

    if (loadingView) loadingView.style.display = 'none';
    if (importView) importView.style.display = 'flex';
    if (ttView) ttView.style.display = 'none';
    if (footerImport) footerImport.style.display = 'flex';
    if (footerView) footerView.style.display = 'none';
    if (headerActions) headerActions.style.display = 'none';
    if (branchBadge) branchBadge.style.display = 'none';
    if (cfgMenu) cfgMenu.classList.remove('open');
    if (titleEl) titleEl.textContent = 'Sync Weekly Timetable';
    if (subEl) subEl.textContent = 'Import your schedule using ChatGPT JSON';
  };

  let onDashCalendarNavAction = null;

  const showDashTimetableView = async (timetableData) => {
    const modalEl = document.getElementById('nsa-calendar-modal');
    if (modalEl) modalEl.classList.add('nsa-cal-modal-wide');
    const ttUtils = window.TimetableUtils;
    const esc = ttUtils ? ttUtils.escapeHtml : (s => String(s || ''));
    const loadingView = document.getElementById('nsa-cal-loading-view');
    const importView = document.getElementById('nsa-cal-import-view');
    const ttView = document.getElementById('nsa-cal-timetable-view');
    const footerImport = document.getElementById('nsa-cal-footer-import');
    const footerView = document.getElementById('nsa-cal-footer-view');
    const titleEl = document.getElementById('nsa-cal-title');
    const subEl = document.querySelector('#nsa-calendar-modal .nsa-cal-sub');
    const headerActions = document.getElementById('nsa-tt-header-actions');
    const branchBadge = document.getElementById('nsa-tt-branch-badge');

    if (loadingView) loadingView.style.display = 'none';
    if (importView) importView.style.display = 'none';
    if (ttView) ttView.style.display = 'flex';
    if (footerImport) footerImport.style.display = 'none';
    if (footerView) footerView.style.display = 'flex';
    if (headerActions) headerActions.style.display = 'flex';
    if (titleEl) titleEl.textContent = 'Weekly Timetable';
    if (subEl) subEl.textContent = timetableData.timetable_title || 'Synced Class Schedule';
    if (branchBadge) {
      if (timetableData.branch) {
        branchBadge.textContent = timetableData.branch;
        branchBadge.style.display = 'inline-block';
      } else {
        branchBadge.style.display = 'none';
      }
    }

    let selectedBatch = 'ALL';
    let nameMode = 'short';
    let serverNow = new Date();
    if (window.AttendanceStorage) {
      if (typeof window.AttendanceStorage.getSelectedBatch === 'function') {
        selectedBatch = await window.AttendanceStorage.getSelectedBatch();
      }
      if (typeof window.AttendanceStorage.getTimetableNameMode === 'function') {
        nameMode = await window.AttendanceStorage.getTimetableNameMode();
      }
      if (typeof window.AttendanceStorage.getServerNow === 'function') {
        serverNow = await window.AttendanceStorage.getServerNow();
      }
    }

    const batches = Array.isArray(timetableData.available_batches) ? timetableData.available_batches : [];
    if (selectedBatch !== 'ALL' && !batches.includes(selectedBatch)) {
      selectedBatch = 'ALL';
    }

    let currentBatch = selectedBatch;
    let currentNameMode = nameMode;
    let currentWeekOffset = 0;

    const renderGridOnly = (activeBatch, activeNameMode, animate = true) => {
      const daysEl = document.getElementById('nsa-tt-days-list');
      if (!daysEl) return;
      const renderer = ttUtils
        ? (ttUtils.renderCalendarViewHTML || ttUtils.renderTimetableGridHTML)
        : null;
      daysEl.innerHTML = renderer
        ? renderer(timetableData, activeBatch, {
            nowDate: serverNow,
            records,
            courseDetails,
            target: currentTarget,
            nameMode: activeNameMode,
            weekOffset: currentWeekOffset,
            calc: window.AttendanceCalculations
          })
        : '<div style="text-align:center; padding:24px; color:#64748b;">Timetable renderer unavailable.</div>';
      daysEl.classList.remove('nsa-tt-animate-in');
      if (animate) {
        void daysEl.offsetWidth;
        daysEl.classList.add('nsa-tt-animate-in');
      }
    };

    onDashCalendarNavAction = (payload) => {
      if (!payload) return;
      if (payload.action === 'prev-week') currentWeekOffset -= 1;
      else if (payload.action === 'next-week') currentWeekOffset += 1;
      else if (payload.action === 'this-week') currentWeekOffset = 0;
      renderGridOnly(currentBatch, currentNameMode, !payload.refreshOnly);
    };

    renderDashCalendarSyncWidget();

    const syncSegThumb = (container) => {
      if (!container) return;
      const thumb = container.querySelector('.nsa-seg-thumb');
      const activeBtn = container.querySelector('.nsa-batch-pill.active');
      if (thumb && activeBtn) {
        thumb.style.width = `${activeBtn.offsetWidth}px`;
        thumb.style.transform = `translateX(${activeBtn.offsetLeft}px)`;
      }
    };

    const pillsEl = document.getElementById('nsa-batch-pills');
    const namePillsEl = document.getElementById('nsa-name-mode-pills');

    if (pillsEl) {
      const allOptions = ['ALL', ...batches];
      if (batches.length > 3) {
        pillsEl.classList.add('nsa-batch-select-mode');
        pillsEl.innerHTML = `
          <select id="nsa-batch-select" class="nsa-batch-select" aria-label="Select Practical Batch">
            ${allOptions.map(b => `
              <option value="${esc(b)}" ${b === currentBatch ? 'selected' : ''}>
                ${b === 'ALL' ? 'All Batches' : esc(b)}
              </option>
            `).join('')}
          </select>
        `;
        const sel = document.getElementById('nsa-batch-select');
        if (sel) {
          sel.addEventListener('change', async (e) => {
            currentBatch = e.target.value || 'ALL';
            if (window.AttendanceStorage && typeof window.AttendanceStorage.saveSelectedBatch === 'function') {
              await window.AttendanceStorage.saveSelectedBatch(currentBatch);
            }
            renderGridOnly(currentBatch, currentNameMode);
          });
        }
      } else {
        pillsEl.classList.remove('nsa-batch-select-mode');
        pillsEl.innerHTML = `<span class="nsa-seg-thumb" aria-hidden="true"></span>` + allOptions.map(b => `
          <button type="button" class="nsa-batch-pill ${b === currentBatch ? 'active' : ''}" data-batch="${esc(b)}">
            ${b === 'ALL' ? 'All Batches' : esc(b)}
          </button>
        `).join('');

        pillsEl.querySelectorAll('.nsa-batch-pill').forEach(btn => {
          btn.addEventListener('click', async () => {
            currentBatch = btn.getAttribute('data-batch') || 'ALL';
            pillsEl.querySelectorAll('.nsa-batch-pill').forEach(b => b.classList.toggle('active', b === btn));
            syncSegThumb(pillsEl);
            if (window.AttendanceStorage && typeof window.AttendanceStorage.saveSelectedBatch === 'function') {
              await window.AttendanceStorage.saveSelectedBatch(currentBatch);
            }
            renderGridOnly(currentBatch, currentNameMode);
          });
        });
        requestAnimationFrame(() => syncSegThumb(pillsEl));
      }
    }

    if (namePillsEl) {
      namePillsEl.innerHTML = `<span class="nsa-seg-thumb" aria-hidden="true"></span>` + `
        <button type="button" class="nsa-batch-pill ${currentNameMode === 'short' ? 'active' : ''}" data-namemode="short">Short</button>
        <button type="button" class="nsa-batch-pill ${currentNameMode === 'full' ? 'active' : ''}" data-namemode="full">Full</button>
      `;
      namePillsEl.querySelectorAll('.nsa-batch-pill').forEach(btn => {
        btn.addEventListener('click', async () => {
          currentNameMode = btn.getAttribute('data-namemode') === 'full' ? 'full' : 'short';
          namePillsEl.querySelectorAll('.nsa-batch-pill').forEach(b => b.classList.toggle('active', b === btn));
          syncSegThumb(namePillsEl);
          if (window.AttendanceStorage && typeof window.AttendanceStorage.saveTimetableNameMode === 'function') {
            await window.AttendanceStorage.saveTimetableNameMode(currentNameMode);
          }
          renderGridOnly(currentBatch, currentNameMode);
        });
      });
      requestAnimationFrame(() => syncSegThumb(namePillsEl));
    }

    renderGridOnly(currentBatch, currentNameMode);
  };

  if (btnOpenDashCalendar && calOverlay) {
    btnOpenDashCalendar.addEventListener('click', async () => {
      const modalEl = document.getElementById('nsa-calendar-modal');
      const preview = document.getElementById('nsa-cal-prompt-preview');
      const input = document.getElementById('nsa-calendar-json-input');
      const statusEl = document.getElementById('nsa-calendar-status');

      clearTimeout(calCloseTimer);

      if (preview && window.TimetableUtils) {
        preview.textContent = window.TimetableUtils.buildPrompt(records);
      }
      if (statusEl) {
        statusEl.className = 'nsa-cal-status';
        statusEl.textContent = '';
      }

      let saved = null;
      if (window.AttendanceStorage && typeof window.AttendanceStorage.getTimetable === 'function') {
        saved = await window.AttendanceStorage.getTimetable();
      }
      if (saved && saved.data) {
        if (input) input.value = JSON.stringify(saved.data, null, 2);
        await showDashTimetableView(saved.data);
      } else {
        showDashImportView();
      }

      const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      calOverlay.classList.add('open');

      if (reducedMotion || !modalEl) {
        calOverlay.classList.add('nsa-visible');
        if (modalEl) {
          modalEl.style.transform = '';
          modalEl.style.opacity = '';
        }
        return;
      }

      modalEl.style.transition = 'none';
      modalEl.style.opacity = '0';
      modalEl.style.transform = 'scale(0.1)';
      calOverlay.classList.remove('nsa-visible');

      const modalRect = modalEl.getBoundingClientRect();
      const tRect = btnOpenDashCalendar.getBoundingClientRect();
      const dx = (tRect.left + tRect.width / 2) - (modalRect.left + modalRect.width / 2);
      const dy = (tRect.top + tRect.height / 2) - (modalRect.top + modalRect.height / 2);

      modalEl.style.transform = `translate(${dx}px, ${dy}px) scale(0.1)`;
      void modalEl.offsetWidth;

      requestAnimationFrame(() => {
        calOverlay.classList.add('nsa-visible');
        modalEl.style.transition = 'transform 0.4s cubic-bezier(0.22, 1.12, 0.36, 1), opacity 0.35s ease, max-width 0.28s cubic-bezier(0.22, 1, 0.36, 1)';
        modalEl.style.transform = 'translate(0, 0) scale(1)';
        modalEl.style.opacity = '1';
      });
    });
  }

  if (calOverlay) {
    calOverlay.addEventListener('click', (e) => {
      if (e.target === calOverlay) closeDashCalendar();
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (dashDrawer && dashDrawer.classList.contains('open')) {
        closeDashDrawer();
        return;
      }
      if (calOverlay && calOverlay.classList.contains('open')) {
        closeDashCalendar();
      }
    }
  });

  // =========================================================================
  // Right-Side Subject Drawer (triggered from Weekly Timetable subject click)
  // =========================================================================
  const dashDrawerOverlay = document.getElementById('nsa-dash-drawer-overlay');
  const dashDrawer = document.getElementById('nsa-dash-drawer');
  const dashDrawerBody = document.getElementById('nsa-dd-body');
  const dashDrawerClose = document.getElementById('nsa-dd-close');

  const closeDashDrawer = () => {
    if (dashDrawer) dashDrawer.classList.remove('open');
    if (dashDrawerOverlay) dashDrawerOverlay.classList.remove('open');
  };

  if (dashDrawerOverlay) dashDrawerOverlay.addEventListener('click', closeDashDrawer);
  if (dashDrawerClose) dashDrawerClose.addEventListener('click', closeDashDrawer);

  const openDashDrawer = (subjectId) => {
    const calc = window.AttendanceCalculations;
    const esc = window.TimetableUtils ? window.TimetableUtils.escapeHtml : (s => String(s || ''));
    const rec = records.find(r => (r.id || `${r.courseCode}_${r.loadType}`) === subjectId);
    if (!rec || !calc || !dashDrawerBody || !dashDrawer) return;

    const p = Number(rec.present) || 0;
    const t = Number(rec.total) || 0;
    const pct = calc.calculatePercentage(p, t);
    const isBelow = pct < currentTarget;
    const safeLeaves = calc.calculateSafeBunks(p, t, currentTarget);
    const needClasses = calc.calculateRequiredClasses(p, t, currentTarget);
    const typeTag = rec.loadType === 'Practical' ? 'nsa-tag-prac' : 'nsa-tag-lec';

    const details = courseDetails[rec.id];
    let staleNoteHtml = '';
    if (window.TimetableUtils && typeof window.TimetableUtils.computeCoursePendingStats === 'function') {
      const lookup = window.TimetableUtils.buildSessionLookup(records, courseDetails, new Date());
      const pending = window.TimetableUtils.computeCoursePendingStats(rec, details, dashTimetableData, dashSelectedBatch, lookup, new Date());
      if (pending) {
        staleNoteHtml = `
          <div style="margin-top:8px; padding:7px 9px; border-radius:8px; background:#fffbeb; border:1px solid #fde68a; color:#92400e; font-size:11.5px;">
            <strong>Note:</strong> ${esc(pending.longMessage)}
          </div>
        `;
      }
    }

    const leaveScenarios = [1, 2, 3, 4].map(n => {
      const np = calc.calculatePercentage(p, t + n);
      return { n, np, diff: Math.round((np - pct) * 100) / 100, safe: np >= currentTarget };
    });
    const attendScenarios = [1, 2, 3, 4].map(n => {
      const np = calc.calculatePercentage(p + n, t + n);
      return { n, np, diff: Math.round((np - pct) * 100) / 100, safe: np >= currentTarget };
    });

    dashDrawerBody.innerHTML = `
      <div class="nsa-dd-card">
        <div class="nsa-dd-top">
          <div>
            <h4 class="nsa-dd-course-name">${esc(rec.courseName)}</h4>
            <span class="nsa-type-tag ${typeTag}">${esc(rec.loadType)}</span>
          </div>
          <div>
            <div class="nsa-dd-pct" style="color:${isBelow ? '#dc2626' : '#059669'};">${pct}%</div>
            <div class="nsa-dd-sessions">${p} Present / ${t} Total</div>
          </div>
        </div>
        <div class="nsa-dd-track">
          <div class="nsa-dd-fill" style="width:${Math.min(100, pct)}%; background:${isBelow ? '#dc2626' : '#059669'};"></div>
        </div>
        <div style="display:flex; justify-content:space-between; font-size:11px; color:#64748b;">
          <span>0%</span>
          <span style="font-weight:700; color:${isBelow ? '#dc2626' : '#2563eb'};">Target: ${currentTarget}%</span>
          <span>100%</span>
        </div>
      </div>

      <div class="nsa-dd-banner ${isBelow ? 'nsa-badge-danger' : 'nsa-badge-safe'}">
        <div style="font-weight:700; margin-bottom:4px;">
          ${isBelow
            ? `<span class="nsa-dot nsa-dot-danger"></span>Deficit: Attend ${needClasses} More Classes`
            : (safeLeaves > 0
              ? `<span class="nsa-dot nsa-dot-safe"></span>${safeLeaves} Leaves Allowed`
              : `<span class="nsa-dot nsa-dot-warning"></span>0 Leaves Allowed (Attend All)`)}
        </div>
        <div>
          ${isBelow
            ? `Your attendance is below ${currentTarget}%. Attend the next <strong>${needClasses} consecutive classes</strong> to reach ${currentTarget}%.`
            : (safeLeaves > 0
              ? `You can safely miss up to <strong>${safeLeaves} upcoming classes</strong> and stay at or above ${currentTarget}%.`
              : `You are exactly at ${currentTarget}%. Missing the next class will drop you below target.`)}
        </div>
        ${staleNoteHtml}
      </div>

      <div class="nsa-dd-card">
        <div style="font-size:12.5px; font-weight:700; color:#0f172a;">If You Take Leaves</div>
        <div class="nsa-dd-grid">
          ${leaveScenarios.map(sc => `
            <div class="nsa-dd-scen-item">
              <span class="nsa-dd-scen-label">Take ${sc.n} Leave${sc.n > 1 ? 's' : ''}</span>
              <span class="nsa-dd-scen-val" style="color:${sc.safe ? '#059669' : '#dc2626'};">${sc.np}%</span>
              <span style="font-size:11px; color:#dc2626; margin-left:4px;">${sc.diff}%</span>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="nsa-dd-card">
        <div style="font-size:12.5px; font-weight:700; color:#0f172a;">If You Attend Classes</div>
        <div class="nsa-dd-grid">
          ${attendScenarios.map(sc => `
            <div class="nsa-dd-scen-item">
              <span class="nsa-dd-scen-label">Attend ${sc.n} Class${sc.n > 1 ? 'es' : ''}</span>
              <span class="nsa-dd-scen-val" style="color:${sc.safe ? '#059669' : '#dc2626'};">${sc.np}%</span>
              <span style="font-size:11px; color:#059669; margin-left:4px;">+${sc.diff}%</span>
            </div>
          `).join('')}
        </div>
      </div>
    `;

    if (dashDrawerOverlay) dashDrawerOverlay.classList.add('open');
    dashDrawer.classList.add('open');
  };

  const ttDaysList = document.getElementById('nsa-tt-days-list');
  if (ttDaysList) {
    if (window.TimetableUtils && typeof window.TimetableUtils.attachGridHoverPopover === 'function') {
      window.TimetableUtils.attachGridHoverPopover(ttDaysList);
    }
    ttDaysList.addEventListener('click', (e) => {
      const navBtn = e.target.closest('[data-tt-action]');
      if (navBtn && typeof onDashCalendarNavAction === 'function') {
        onDashCalendarNavAction({ action: navBtn.getAttribute('data-tt-action') });
        return;
      }
      const btn = e.target.closest('.nsa-tt-slot-btn[data-subject-id]');
      const cell = e.target.closest('td[data-cell-subject-id]');
      const subjectId = (btn && btn.getAttribute('data-subject-id')) || (cell && cell.getAttribute('data-cell-subject-id'));
      if (!subjectId) return;
      setTimeout(() => {
        openDashDrawer(subjectId);
      }, 90);
    });
  }
  if (calClose) calClose.addEventListener('click', closeDashCalendar);
  if (calBack) calBack.addEventListener('click', closeDashCalendar);
  if (calCancel) calCancel.addEventListener('click', closeDashCalendar);
  if (calDone) calDone.addEventListener('click', closeDashCalendar);
  const dashCalSyncWidget = document.getElementById('nsa-cal-sync-widget');
  if (dashCalSyncWidget) {
    dashCalSyncWidget.addEventListener('click', (e) => {
      const syncBtn = e.target.closest('[data-cal-sync-trigger]');
      if (!syncBtn) return;
      syncAllCourseDates(false);
    });
  }
  if (ttEditBtn) {
    ttEditBtn.addEventListener('click', () => {
      const cfgMenu = document.getElementById('nsa-tt-config-menu');
      if (cfgMenu) cfgMenu.classList.remove('open');
      showDashImportView();
    });
  }

  const ttConfigBtn = document.getElementById('nsa-tt-config-btn');
  const ttConfigMenu = document.getElementById('nsa-tt-config-menu');
  if (ttConfigBtn && ttConfigMenu) {
    ttConfigBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const isOpen = ttConfigMenu.classList.toggle('open');
      ttConfigBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    });
    document.addEventListener('click', (e) => {
      if (ttConfigMenu.classList.contains('open') && !e.target.closest('.nsa-tt-config-wrap')) {
        ttConfigMenu.classList.remove('open');
        ttConfigBtn.setAttribute('aria-expanded', 'false');
      }
    });
  }

  if (calCopyBtn) {
    calCopyBtn.addEventListener('click', async () => {
      const promptText = window.TimetableUtils ? window.TimetableUtils.buildPrompt(records) : '';
      try {
        await navigator.clipboard.writeText(promptText);
      } catch (err) {
        const ta = document.createElement('textarea');
        ta.value = promptText;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      calCopyBtn.classList.add('copied');
      calCopyBtn.lastChild.textContent = ' Prompt Copied!';
      setTimeout(() => {
        calCopyBtn.classList.remove('copied');
        calCopyBtn.lastChild.textContent = ' Click to Copy Prompt';
      }, 2200);
    });
  }

  if (calSubmitBtn) {
    calSubmitBtn.addEventListener('click', async () => {
      const input = document.getElementById('nsa-calendar-json-input');
      const statusEl = document.getElementById('nsa-calendar-status');
      const ttUtils = window.TimetableUtils;
      if (!input || !statusEl || !ttUtils) return;

      const raw = input.value.trim();
      if (!raw) {
        statusEl.className = 'nsa-cal-status error';
        statusEl.textContent = 'Please paste the JSON timetable generated by ChatGPT.';
        return;
      }

      const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
      if (!cleaned.startsWith('{') && !cleaned.startsWith('[')) {
        statusEl.className = 'nsa-cal-status clarification';
        statusEl.innerHTML = `<strong>Clarification Required:</strong> The AI asked a question instead of returning JSON. Reply to this in ChatGPT, then paste the final JSON here:<br><br><span style="color:#78350f;">${ttUtils.escapeHtml(raw)}</span>`;
        return;
      }

      let parsed;
      try {
        parsed = JSON.parse(cleaned);
      } catch (parseErr) {
        statusEl.className = 'nsa-cal-status error';
        statusEl.textContent = `Invalid JSON syntax: ${parseErr.message}`;
        return;
      }

      const validation = ttUtils.validateTimetableSchema(parsed);
      if (!validation.valid) {
        statusEl.className = 'nsa-cal-status error';
        statusEl.textContent = `Timetable validation failed: ${validation.error}`;
        return;
      }

      const setSubmitting = (loading) => {
        calSubmitBtn.disabled = loading;
        calSubmitBtn.innerHTML = loading
          ? '<span class="nsa-btn-spinner" aria-hidden="true"></span>Saving...'
          : 'Submit Timetable';
      };

      setSubmitting(true);

      if (window.AttendanceStorage && typeof window.AttendanceStorage.saveTimetable === 'function') {
        await window.AttendanceStorage.saveTimetable(parsed);
      }

      statusEl.className = 'nsa-cal-status success';
      statusEl.textContent = `Timetable validated and saved! (${validation.totalSessions} sessions across 6 weekdays)`;

      setTimeout(() => {
        setSubmitting(false);
        showDashTimetableView(parsed);
      }, 450);
    });
  }
});

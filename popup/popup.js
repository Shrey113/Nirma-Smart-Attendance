/**
 * Nirma Smart Attendance - Simplified Popup Script
 * Focused on core student query: Course Name, Code, and "How many leaves can I take?"
 */

document.addEventListener('DOMContentLoaded', async () => {
  const extVersion = (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getManifest === 'function')
    ? (chrome.runtime.getManifest()?.version || '')
    : '';
  const subTitleEl = document.querySelector('.nsa-header .nsa-sub');
  if (subTitleEl && extVersion) {
    subTitleEl.textContent = `Leave & Target Calculator (V.${extVersion})`;
  }

  const inactiveState = document.getElementById('inactiveState');
  const activeState = document.getElementById('activeState');
  let activeFilter = 'all';
  let latestRecords = [];
  const btnOpenAttendancePage = document.getElementById('btnOpenAttendancePage');
  const btnOpenCachedDashboard = document.getElementById('btnOpenCachedDashboard');
  const cachedOptionBox = document.getElementById('cachedOptionBox');
  const btnOpenCalendar = document.getElementById('btnOpenCalendar');
  const btnOpenFullDashboard = document.getElementById('btnOpenFullDashboard');
  const subjectScrollList = document.getElementById('subjectScrollList');
  const targetButtons = document.querySelectorAll('.nsa-target-btn');

  let currentTarget = 85;
  let courseDetails = {};
  let timetableData = null;
  let selectedBatch = 'ALL';
  if (window.AttendanceStorage) {
    currentTarget = await window.AttendanceStorage.getTargetPercentage();
    if (typeof window.AttendanceStorage.getCourseDetails === 'function') {
      courseDetails = await window.AttendanceStorage.getCourseDetails();
    }
    if (typeof window.AttendanceStorage.getTimetable === 'function') {
      const tt = await window.AttendanceStorage.getTimetable();
      timetableData = tt && tt.data ? tt.data : null;
    }
    if (typeof window.AttendanceStorage.getSelectedBatch === 'function') {
      selectedBatch = await window.AttendanceStorage.getSelectedBatch();
    }
  }

  // Synchronize target toggle buttons
  updateTargetButtonsUI(currentTarget);

  targetButtons.forEach(btn => {
    btn.addEventListener('click', async () => {
      currentTarget = Number(btn.getAttribute('data-target'));
      updateTargetButtonsUI(currentTarget);
      if (window.AttendanceStorage) {
        await window.AttendanceStorage.setTargetPercentage(currentTarget);
      }
      if (activeTabId) {
        chrome.tabs.sendMessage(activeTabId, { action: 'SET_TARGET', target: currentTarget }, () => {
          void chrome.runtime.lastError;
          fetchAndRenderAttendance(activeTabId);
        });
      }
    });
  });

  function updateTargetButtonsUI(target) {
    targetButtons.forEach(btn => {
      if (Number(btn.getAttribute('data-target')) === target) {
        btn.classList.add('active');
      } else {
        btn.classList.remove('active');
      }
    });
  }

  // 1. Immediately render cached data if available (zero wait)
  if (window.AttendanceStorage) {
    const cache = await window.AttendanceStorage.getAttendanceData();
    if (cache && cache.records && cache.records.length > 0) {
      renderPopupView(cache.records);
    }
  }

  // 2. Query active tab
  let activeTab = null;
  let activeTabId = null;

  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    activeTab = tabs && tabs[0] ? tabs[0] : null;
    activeTabId = activeTab ? activeTab.id : null;
  } catch (err) {
    console.error('[NSA] Error querying active tab:', err);
  }

  const activeUrl = activeTab && activeTab.url ? activeTab.url.toLowerCase() : '';
  const isAttendanceUrl = activeUrl.includes('studentattendancereport') || activeUrl.includes('nirmauni.ac.in');
  const popupFooter = document.querySelector('.nsa-footer');

  const popupSettingsWrap = document.getElementById('popupSettingsWrap');
  const popupSettingsBtn = document.getElementById('popupSettingsBtn');
  const popupSettingsMenu = document.getElementById('popupSettingsMenu');
  const filterBtns = document.querySelectorAll('#popupFilterSeg .nsa-filter-btn');

  if (popupSettingsBtn && popupSettingsMenu) {
    popupSettingsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = popupSettingsMenu.classList.toggle('open');
      popupSettingsBtn.setAttribute('aria-expanded', String(open));
    });
    document.addEventListener('click', (e) => {
      if (!popupSettingsMenu.contains(e.target) && e.target !== popupSettingsBtn) {
        popupSettingsMenu.classList.remove('open');
        popupSettingsBtn.setAttribute('aria-expanded', 'false');
      }
    });
  }

  filterBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      activeFilter = btn.dataset.filter || 'all';
      filterBtns.forEach(b => b.classList.toggle('active', b === btn));
      if (latestRecords.length > 0) renderPopupView(latestRecords);
    });
  });

  if (!isAttendanceUrl) {
    inactiveState.style.display = 'flex';
    activeState.style.display = 'none';
    if (popupSettingsWrap) popupSettingsWrap.style.display = 'none';
    if (popupFooter) popupFooter.style.display = 'none';

    if (btnOpenAttendancePage) {
      btnOpenAttendancePage.addEventListener('click', () => {
        chrome.tabs.create({ url: 'https://mis.nirmauni.ac.in/Login.aspx' });
        window.close();
      });
    }

    if (window.AttendanceStorage && cachedOptionBox && btnOpenCachedDashboard) {
      const cache = await window.AttendanceStorage.getAttendanceData();
      if (cache && cache.records && cache.records.length > 0) {
        cachedOptionBox.style.display = 'block';
        btnOpenCachedDashboard.addEventListener('click', () => {
          chrome.tabs.create({ url: chrome.runtime.getURL('dashboard/dashboard.html') });
          window.close();
        });
      }
    }
  } else {
    inactiveState.style.display = 'none';
    activeState.style.display = 'flex';
    if (popupSettingsWrap) popupSettingsWrap.style.display = 'block';
    if (popupFooter) popupFooter.style.display = 'flex';

    if (btnOpenCalendar) {
      btnOpenCalendar.addEventListener('click', () => {
        if (activeTabId) {
          chrome.tabs.sendMessage(activeTabId, { action: 'OPEN_CALENDAR_MODAL' }, () => {
            void chrome.runtime.lastError;
            window.close();
          });
        }
      });
    }

    if (btnOpenFullDashboard) {
      btnOpenFullDashboard.addEventListener('click', () => {
        chrome.tabs.create({ url: chrome.runtime.getURL('dashboard/dashboard.html') });
        window.close();
      });
    }

    fetchAndRenderAttendance(activeTabId);
  }

  const btnRefreshPopup = document.getElementById('btnRefreshPopup');
  if (btnRefreshPopup) {
    btnRefreshPopup.addEventListener('click', () => {
      if (activeTabId) {
        fetchAndRenderAttendance(activeTabId);
      } else {
        renderFromStorageFallback();
      }
    });
  }

  function fetchAndRenderAttendance(tabId) {
    chrome.tabs.sendMessage(tabId, { action: 'GET_ATTENDANCE_DATA' }, (response) => {
      if (chrome.runtime.lastError || !response || !response.records || response.records.length === 0) {
        injectAndExtract(tabId);
        return;
      }
      renderPopupView(response.records);
    });
  }

  async function injectAndExtract(tabId) {
    if (!chrome.scripting) {
      renderFromStorageFallback();
      return;
    }

    try {
      await chrome.scripting.insertCSS({
        target: { tabId: tabId, allFrames: true },
        files: ['content/styles.css']
      });

      await chrome.scripting.executeScript({
        target: { tabId: tabId, allFrames: true },
        files: [
          'utils/calculations.js',
          'utils/storage.js',
          'utils/timetable.js',
          'utils/marks.js',
          'content/attendance-detector.js',
          'content/attendance-calculator.js',
          'content/page-integration.js'
        ]
      });

      setTimeout(() => {
        chrome.tabs.sendMessage(tabId, { action: 'GET_ATTENDANCE_DATA' }, (resp) => {
          if (chrome.runtime.lastError) {
            renderFromStorageFallback();
            return;
          }
          if (resp && resp.records && resp.records.length > 0) {
            renderPopupView(resp.records);
          } else {
            renderFromStorageFallback();
          }
        });
      }, 400);
    } catch (e) {
      renderFromStorageFallback();
    }
  }

  async function renderFromStorageFallback() {
    if (window.AttendanceStorage) {
      const cache = await window.AttendanceStorage.getAttendanceData();
      if (cache && cache.records && cache.records.length > 0) {
        renderPopupView(cache.records);
        return;
      }
    }
    subjectScrollList.innerHTML = `
      <div class="nsa-loading">
        No attendance records found yet.<br>
        <span style="font-size:10.5px; color:#64748b; margin-top:4px; display:inline-block;">
          Refresh the attendance page (F5) to scan.
        </span>
      </div>
    `;
  }

  function renderPopupView(records) {
    if (!records || records.length === 0) {
      subjectScrollList.innerHTML = `<div class="nsa-loading">No courses detected.</div>`;
      return;
    }
    latestRecords = records;

    const filtered = records.filter(rec => {
      if (activeFilter === 'lecture') return rec.loadType !== 'Practical';
      if (activeFilter === 'lab') return rec.loadType === 'Practical';
      return true;
    });

    const calc = window.AttendanceCalculations;
    const countLabel = activeFilter === 'lecture'
      ? `${filtered.length} lectures`
      : activeFilter === 'lab'
        ? `${filtered.length} labs`
        : `${filtered.length} courses`;
    document.getElementById('subjectCountBadge').textContent = countLabel;

    let html = '';
    filtered.forEach(rec => {
      const p = Number(rec.present) || 0;
      const t = Number(rec.total) || 0;
      const pct = calc ? calc.calculatePercentage(p, t) : Math.round((p / (t || 1)) * 100);
      const isBelow = pct < currentTarget;
      const safeLeaves = calc ? calc.calculateSafeBunks(p, t, currentTarget) : 0;
      const needClasses = calc ? calc.calculateRequiredClasses(p, t, currentTarget) : 0;

      // Projected if student takes leaves:
      const if1Leave = calc ? calc.calculatePercentage(p, t + 1) : 0;
      const if2Leaves = calc ? calc.calculatePercentage(p, t + 2) : 0;
      const if3Leaves = calc ? calc.calculatePercentage(p, t + 3) : 0;

      // Projected if student attends:
      const ifAttend1 = calc ? calc.calculatePercentage(p + 1, t + 1) : 0;
      const ifAttend2 = calc ? calc.calculatePercentage(p + 2, t + 2) : 0;

      const typeBadge = rec.loadType === 'Practical' ? 'nsa-type-prac' : 'nsa-type-lec';
      const details = (courseDetails || {})[rec.id];
      let staleTagHtml = '';
      if (window.TimetableUtils && typeof window.TimetableUtils.computeCoursePendingStats === 'function') {
        const lookup = window.TimetableUtils.buildSessionLookup(records, courseDetails || {}, new Date());
        const pending = window.TimetableUtils.computeCoursePendingStats(rec, details, timetableData, selectedBatch, lookup, new Date());
        if (pending) {
          staleTagHtml = `
            <span class="nsa-card-badge nsa-badge-warning" style="margin-top: 3px;" title="${window.TimetableUtils.escapeHtml(pending.longMessage)}">
              <span class="nsa-dot nsa-dot-warning"></span>${window.TimetableUtils.escapeHtml(pending.shortLabel)}
            </span>
          `;
        }
      }

      // Professional, clean status badge
      let statusTagHtml = '';
      if (isBelow) {
        statusTagHtml = `
          <span class="nsa-card-badge nsa-badge-danger">
            <span class="nsa-dot nsa-dot-danger"></span>Need ${needClasses} class${needClasses > 1 ? 'es' : ''}
          </span>
        `;
      } else if (safeLeaves > 0) {
        statusTagHtml = `
          <span class="nsa-card-badge nsa-badge-safe">
            <span class="nsa-dot nsa-dot-safe"></span>${safeLeaves} leave${safeLeaves > 1 ? 's' : ''} safe
          </span>
        `;
      } else {
        statusTagHtml = `
          <span class="nsa-card-badge nsa-badge-warning">
            <span class="nsa-dot nsa-dot-warning"></span>0 leaves safe
          </span>
        `;
      }

      html += `
        <div class="nsa-card" data-subject-id="${rec.id || ''}" title="Click to view detailed leave simulator for ${rec.courseName}">
          <div class="nsa-card-left">
            <div class="nsa-card-name-row">
              <span class="nsa-card-name" title="${rec.courseName}">${rec.courseName}</span>
              <span class="nsa-badge-type ${typeBadge}">${rec.loadType === 'Practical' ? 'Lab' : 'Lec'}</span>
            </div>
            <div class="nsa-card-meta">
              <span>${p}/${t} sessions</span>
            </div>
          </div>
          <div class="nsa-card-right">
            <span class="nsa-card-pct" style="color: ${isBelow ? 'var(--danger)' : 'var(--safe)'};">
              ${pct}%
            </span>
            ${statusTagHtml}
            ${staleTagHtml}
          </div>
        </div>
      `;
    });

    subjectScrollList.innerHTML = html;

    document.querySelectorAll('.nsa-card').forEach(card => {
      card.addEventListener('click', () => {
        const id = card.getAttribute('data-subject-id');
        if (activeTabId) {
          chrome.tabs.sendMessage(activeTabId, { action: 'OPEN_DRAWER', focusSubjectId: id }, () => {
            void chrome.runtime.lastError;
            window.close();
          });
        }
      });
    });
  }

  // External link handler for popup
  document.querySelectorAll('a.github-log-badge').forEach(link => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      const url = link.getAttribute('href');
      if (url) {
        chrome.tabs.create({ url });
      }
    });
  });
});

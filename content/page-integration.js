/**
 * Nirma Smart Attendance - Focused Single-Subject Deep Dive UI
 * Opens rich detailed attendance intelligence and leave simulations for the selected course.
 */
(function (root) {
  'use strict';

  if (root.__nsa_page_integration_initialized) {
    return;
  }
  root.__nsa_page_integration_initialized = true;

  const isTargetPage = () => {
    const url = window.location.href.toLowerCase();
    if (url.includes('studentattendancereport') || url.includes('attendancereport')) return true;
    const bodyText = (document.body ? document.body.innerText : '').toLowerCase();
    return bodyText.includes('present session') || (bodyText.includes('present') && bodyText.includes('absent'));
  };

  const isDashboardShortcutPage = () => {
    const url = window.location.href.toLowerCase();
    return url.includes('/dashboard.aspx') && !isTargetPage();
  };

  const initDashboardShortcutPill = () => {
    if (window !== window.top) return;
    if (document.getElementById('nsa-root-wrapper')) return;

    const wrapper = document.createElement('div');
    wrapper.id = 'nsa-root-wrapper';
    wrapper.innerHTML = `
      <div id="nsa-floating-dock" class="nsa-floating-dock">
        <button id="nsa-floating-trigger" class="nsa-floating-pill nsa-dashboard-shortcut-pill" type="button" title="Go directly to Student Attendance Report">
          <img src="${chrome.runtime.getURL('assets/icons/icon48.png')}" class="nsa-floating-logo" alt="Logo">
          <div class="nsa-floating-text">
            <span class="nsa-floating-title">Smart Attendance</span>
            <span class="nsa-floating-sub">Open Attendance Report &rarr;</span>
          </div>
        </button>
      </div>
    `;
    document.body.appendChild(wrapper);

    const pillBtn = document.getElementById('nsa-floating-trigger');
    if (pillBtn) {
      pillBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        try {
          sessionStorage.setItem('nsa_auto_generate_attendance', '1');
        } catch (err) {}

        const links = Array.from(document.querySelectorAll('a'));
        const attLink = links.find(a => {
          const href = (a.getAttribute('href') || '').toLowerCase();
          const txt = (a.textContent || '').trim().toLowerCase();
          return href.includes('studentattendancereport') || txt === 'student attendance report';
        });

        if (attLink) {
          attLink.click();
        } else {
          window.location.href = new URL('/Reports/StudentAttendanceReport.aspx', window.location.origin).href;
        }
      });
    }
  };

  if (!isTargetPage()) {
    if (isDashboardShortcutPage()) {
      initDashboardShortcutPill();
    }
    return;
  }

  class PageIntegration {
    constructor() {
      root.pageIntegration = this;
      this.selectedSubjectId = null;
      this.simState = {}; // { [subjectId]: { miss: 0, attend: 0 } }
      this.courseDetails = {};
      this.syncStatus = null;
      this.timetableData = null;
      this.selectedBatch = 'ALL';
      this.marks = null;
      this.sgpaPlan = null;
      this.hasAutoSyncedDetails = false;
      this.isDrawerOpen = false;
      this.drawerRenderedOnce = false;
      this.isFloatingPopupOpen = false;
      this.floatingCourseFilter = 'all';
      this.init();
    }

    async init() {
      if (root.attendanceCalculator) {
        await root.attendanceCalculator.init();
      }

      if (root.AttendanceStorage) {
        if (typeof root.AttendanceStorage.getCourseDetails === 'function') {
          this.courseDetails = await root.AttendanceStorage.getCourseDetails();
        }
        if (typeof root.AttendanceStorage.getSyncStatus === 'function') {
          this.syncStatus = await root.AttendanceStorage.getSyncStatus();
          if (this.syncStatus && this.syncStatus.status === 'syncing' && (!root.attendanceDetector || !root.attendanceDetector.isSyncingDetails)) {
            const recovered = {
              status: this.syncStatus.lastSyncedAt ? 'complete' : 'idle',
              progress: this.syncStatus.lastSyncedAt ? 100 : 0,
              currentCourseName: ''
            };
            if (typeof root.AttendanceStorage.saveSyncStatus === 'function') {
              this.syncStatus = await root.AttendanceStorage.saveSyncStatus(recovered);
            } else {
              this.syncStatus = Object.assign({}, this.syncStatus, recovered);
            }
          }
        }
        if (typeof root.AttendanceStorage.getTimetable === 'function') {
          const tt = await root.AttendanceStorage.getTimetable();
          this.timetableData = tt && tt.data ? tt.data : null;
        }
        if (typeof root.AttendanceStorage.getSelectedBatch === 'function') {
          this.selectedBatch = await root.AttendanceStorage.getSelectedBatch();
        }
        this.marks = await root.AttendanceStorage.getMarks();
        this.sgpaPlan = await root.AttendanceStorage.getSgpaPlan();
      }

      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
        chrome.storage.onChanged.addListener((changes, areaName) => {
          if (areaName !== 'local') return;
          let shouldRefreshCal = false;
          if (changes.nsa_course_details) {
            this.courseDetails = changes.nsa_course_details.newValue || {};
            if (this.isFloatingPopupOpen) this.renderFloatingPopupContent();
            if (this.isDrawerOpen) this.renderDrawerContent();
            if (!this.syncStatus || this.syncStatus.status !== 'syncing') {
              shouldRefreshCal = true;
            }
          }
          if (changes.nsa_sync_status) {
            this.syncStatus = changes.nsa_sync_status.newValue || null;
            this.renderCalendarSyncWidget();
            if (this.syncStatus && (this.syncStatus.status === 'complete' || this.syncStatus.status === 'partial')) {
              shouldRefreshCal = true;
            }
          }
          if (changes.nsa_timetable_json) {
            const tt = changes.nsa_timetable_json.newValue;
            this.timetableData = tt && tt.data ? tt.data : null;
            shouldRefreshCal = true;
          }
          if (changes.nsa_selected_batch) {
            this.selectedBatch = changes.nsa_selected_batch.newValue || 'ALL';
          }
          if (shouldRefreshCal) {
            this.renderCalendarSyncWidget();
            const calOverlay = document.getElementById('nsa-calendar-overlay');
            if (calOverlay && calOverlay.classList.contains('open') && typeof this._onCalendarNavAction === 'function') {
              this._onCalendarNavAction({ refreshOnly: true });
            }
          }
        });
      }

      if (root.attendanceDetector) {
        root.attendanceDetector.startObserving();
        root.attendanceDetector.onDataDetected(records => {
          this.handleDataUpdated(records);
        });
      }

      this.injectDOMContainers();
      this.bindMessageListeners();
      this.autoOpenActiveTerm();

      // Delegated click listener for inline Info table buttons (capturing phase to intercept before ASP.NET table handlers)
      document.addEventListener('click', (e) => {
        const btn = e.target.closest('.nsa-inline-btn');
        if (btn) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          const subjectId = btn.getAttribute('data-subject-id');
          this.selectedSubjectId = subjectId;
          this.openDrawer(subjectId);
        }
      }, true);

      const initialRecords = root.attendanceDetector ? root.attendanceDetector.records : [];
      if (initialRecords.length > 0) {
        this.handleDataUpdated(initialRecords);
      }
    }

    /**
     * On a fresh report page, open the newest term that has attendance. A term the
     * student picked themselves is never changed.
     */
    async autoOpenActiveTerm() {
      const utils = root.TimetableUtils;
      const select = utils && utils.findTermSelect(document);
      if (!select || (root.attendanceDetector && root.attendanceDetector.records.length > 0)) return;

      const isTerm = opt => Boolean(opt) && utils.listTermOptions(select).some(t => t.value === opt.value);
      if (isTerm(select.options[select.selectedIndex])) return;

      // Set by the MIS home shortcut; otherwise wait a little so Cancel does not reopen the report at once.
      const ATTEMPT_KEY = 'nsa_auto_term_at';
      try {
        const fromShortcut = sessionStorage.getItem('nsa_auto_generate_attendance') === '1';
        sessionStorage.removeItem('nsa_auto_generate_attendance');
        const last = Number(sessionStorage.getItem(ATTEMPT_KEY)) || 0;
        if (!fromShortcut && Date.now() - last < 15000) return;
        sessionStorage.setItem(ATTEMPT_KEY, String(Date.now()));
      } catch (e) {}

      let term = null;
      try {
        term = await utils.findTermWithAttendance(document, window.location.href);
      } catch (err) {
        console.warn('[NSA] Could not find the active term:', err);
      }
      // The student may have picked a term while we were checking.
      if (!term || isTerm(select.options[select.selectedIndex])) return;

      const generate = Array.from(document.querySelectorAll('input[type="submit"], button'))
        .find(el => (el.value || el.textContent || '').trim().toLowerCase() === 'generate');
      if (!generate) return;
      select.value = term.value;
      const label = select.id && document.getElementById(`select2-${select.id}-container`);
      if (label) label.textContent = term.text;
      generate.click();
    }

    /** Save the student's own MIS timetable, unless they imported one themselves. */
    async autoLoadMisTimetable(records) {
      if (this.hasCheckedMisTimetable || !root.AttendanceStorage || !root.TimetableUtils) return;
      this.hasCheckedMisTimetable = true;
      try {
        const saved = await root.AttendanceStorage.getTimetable();
        if (saved && saved.data) {
          if (saved.data.source !== 'mis') return;
          const isFresh = Date.now() - Date.parse(saved.updatedAt) < 24 * 60 * 60 * 1000;
          if (isFresh && saved.data.source_term === this.getSelectedTermText()) return;
        }
        const data = await this.fetchMisTimetable(records);
        if (!data) return;
        // Keep the other batches found earlier while MIS still agrees with them.
        const old = saved && saved.data;
        const joined = old && old.source_term === data.source_term && old.available_batches.length > 0
          ? root.TimetableUtils.mergeClassTimetable(old, data)
          : null;
        await root.AttendanceStorage.saveTimetable(joined && joined.complete ? joined.data : data);
      } catch (err) {
        console.warn('[NSA] Could not load the MIS timetable:', err);
      }
    }

    renderMarksPopup(error = '') {
      const body = document.getElementById('nsa-marks-body');
      const sync = document.getElementById('nsa-marks-sync');
      const sub = document.getElementById('nsa-marks-sub');
      if (!body || !sync || !root.MarksUtils) return;
      const records = root.attendanceDetector ? root.attendanceDetector.records : [];
      const loading = Boolean(this.isLoadingMarks);
      const open = new Set(Array.from(body.querySelectorAll('details[open]')).map(d => d.dataset.code));
      body.innerHTML = root.MarksUtils.renderBodyHTML(this.marks, records, { loading, plan: this.sgpaPlan });
      body.querySelectorAll('details').forEach(d => {
        d.open = open.has(d.dataset.code);
      });
      sync.innerHTML = root.MarksUtils.renderSyncHTML(this.marks, { loading, error });
      if (sub) sub.textContent = (this.marks && this.marks.term) || 'Internal marks, SGPA and CGPA';
    }

    /** Load marks from MIS when missing, from another term, or older than 6 hours. */
    async loadMarks({ force = false } = {}) {
      if (this.isLoadingMarks || !root.MarksUtils || !root.AttendanceStorage) return;
      const term = this.getSelectedTermText();
      const hasTerm = /\d/.test(term);
      const saved = this.marks;
      const isFresh = saved && 'results' in saved && (!hasTerm || saved.term === term)
        && Date.now() - Date.parse(saved.updatedAt) < 6 * 60 * 60 * 1000;
      if (isFresh && !force) return;
      if (!hasTerm && !saved) {
        if (force) this.renderMarksPopup('Generate attendance first');
        return;
      }

      let error = '';
      this.isLoadingMarks = true;
      this.renderMarksPopup();
      try {
        this.marks = await root.MarksUtils.fetchMarks(hasTerm ? term : saved.term);
        await root.AttendanceStorage.saveMarks(this.marks);
      } catch (err) {
        console.warn('[NSA] Could not load marks:', err);
        error = 'Sync failed, try again';
      } finally {
        this.isLoadingMarks = false;
        this.renderMarksPopup(error);
      }
    }

    openMarksPopup(triggerEl) {
      const overlay = document.getElementById('nsa-marks-overlay');
      const modalEl = document.getElementById('nsa-marks-modal');
      if (!overlay || !modalEl) return;
      this.renderMarksPopup();
      if (!this._marksHistoryPushed) {
        this._marksHistoryPushed = true;
        try { window.history.pushState({ nsaMarksOpen: true }, ''); } catch (_) {}
      }
      this.marksTriggerEl = triggerEl;
      this.zoomOpen(overlay, modalEl, triggerEl);
      document.getElementById('nsa-marks-close').focus({ preventScroll: true });
      this.loadMarks();
    }

    closeMarksPopup(fromPopState = false) {
      const overlay = document.getElementById('nsa-marks-overlay');
      if (!overlay || !overlay.classList.contains('open')) return;
      if (!fromPopState && this._marksHistoryPushed) {
        this._marksHistoryPushed = false;
        try { window.history.back(); } catch (_) {}
      }
      this._marksHistoryPushed = false;
      this.zoomClose(overlay, document.getElementById('nsa-marks-modal'), this.marksTriggerEl);
      if (this.marksTriggerEl) this.marksTriggerEl.focus({ preventScroll: true });
    }

    /** Offset that moves a popup's centre onto the button it opens from. */
    getZoomOffset(modalEl, anchorEl) {
      const a = anchorEl && anchorEl.getBoundingClientRect();
      if (!a || (a.width === 0 && a.height === 0)) return { dx: 0, dy: 0 };
      const m = modalEl.getBoundingClientRect();
      return {
        dx: (a.left + a.width / 2) - (m.left + m.width / 2),
        dy: (a.top + a.height / 2) - (m.top + m.height / 2)
      };
    }

    /** Grow a popup out of its button (timetable and marks). */
    zoomOpen(overlay, modalEl, anchorEl) {
      clearTimeout(overlay._nsaCloseTimer);
      overlay.classList.add('open');
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        overlay.classList.add('nsa-visible');
        modalEl.style.transform = '';
        modalEl.style.opacity = '';
        return;
      }

      modalEl.style.transition = 'none';
      modalEl.style.opacity = '0.25';
      modalEl.style.transform = 'scale(0.05)';
      overlay.classList.remove('nsa-visible');

      const { dx, dy } = this.getZoomOffset(modalEl, anchorEl);
      modalEl.style.transform = `translate(${dx}px, ${dy}px) scale(0.05)`;
      void modalEl.offsetWidth;

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          overlay.classList.add('nsa-visible');
          modalEl.style.transition = 'transform 0.44s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.16s ease-out, max-width 0.28s cubic-bezier(0.22, 1, 0.36, 1)';
          modalEl.style.transform = 'translate(0, 0) scale(1)';
          modalEl.style.opacity = '1';
        });
      });
    }

    /** Shrink a popup back into its button. */
    zoomClose(overlay, modalEl, anchorEl) {
      const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reducedMotion || !modalEl) {
        overlay.classList.remove('nsa-visible', 'open');
        return;
      }
      const { dx, dy } = this.getZoomOffset(modalEl, anchorEl);
      overlay.classList.remove('nsa-visible');
      modalEl.style.transition = 'transform 0.36s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.16s ease-in 0.18s';
      modalEl.style.transform = `translate(${dx}px, ${dy}px) scale(0.05)`;
      modalEl.style.opacity = '0';

      clearTimeout(overlay._nsaCloseTimer);
      overlay._nsaCloseTimer = setTimeout(() => {
        overlay.classList.remove('open');
        modalEl.style.transition = '';
        modalEl.style.transform = '';
        modalEl.style.opacity = '';
      }, 370);
    }

    getSelectedTermText() {
      const select = root.TimetableUtils.findTermSelect(document);
      const opt = select && select.options[select.selectedIndex];
      return opt ? opt.text.trim() : '';
    }

    async fetchMisTimetable(records) {
      const data = await root.TimetableUtils.fetchMisTimetable(records, this.getSelectedTermText());
      return data && this.validateTimetableSchema(data).valid ? data : null;
    }

    /** Show a timetable from MIS, then add the other practical batches when a class timetable fits it. */
    async showMisTimetable(data) {
      await this.showTimetableView(data);
      if (data.source !== 'mis' || data.available_batches.length > 0 || this.hasCheckedClassTimetable) return;
      const records = root.attendanceDetector ? root.attendanceDetector.records : [];
      if (records.length === 0) return;
      this.hasCheckedClassTimetable = true;
      try {
        const full = await root.TimetableUtils.findClassTimetable(records, data);
        if (!full) return;
        await root.AttendanceStorage.saveTimetable(full);
        const view = document.getElementById('nsa-cal-timetable-view');
        if (view && view.style.display !== 'none') await this.showTimetableView(full);
      } catch (err) {
        this.hasCheckedClassTimetable = false;
        console.warn('[NSA] Could not load the class timetable:', err);
      }
    }

    async importMisTimetable() {
      const statusEl = document.getElementById('nsa-calendar-status');
      const btn = document.getElementById('nsa-cal-mis-btn');
      const say = (text, cls = '') => {
        if (!statusEl) return;
        statusEl.className = `nsa-cal-status ${cls}`.trim();
        statusEl.textContent = text;
      };
      if (btn) btn.disabled = true;
      say('Loading your timetable from MIS...');
      try {
        const data = await this.fetchMisTimetable(root.attendanceDetector ? root.attendanceDetector.records : []);
        if (!data) {
          say('MIS has no timetable for this term. Generate your attendance report first, or import one below.', 'error');
          return;
        }
        await root.AttendanceStorage.saveTimetable(data);
        say('');
        this.hasCheckedClassTimetable = false;
        await this.showMisTimetable(data);
      } catch (_) {
        say('Could not load the timetable from MIS. Please try again.', 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    }

    injectDOMContainers() {
      if (document.getElementById('nsa-root-wrapper')) return;

      const wrapper = document.createElement('div');
      wrapper.id = 'nsa-root-wrapper';

      const now = new Date();
      const dayNames = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
      const calDayShort = dayNames[now.getDay()];
      const calDayNum = now.getDate();
      const extVersion = (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getManifest === 'function')
        ? (chrome.runtime.getManifest()?.version || '')
        : '';
      const versionSubHtml = extVersion
        ? `Leave &amp; Target Calculator (V.${extVersion})`
        : 'Leave &amp; Target Calculator';

      wrapper.innerHTML = `
        <!-- Slide-out Drawer Backdrop -->
        <div id="nsa-drawer-overlay"></div>

        <!-- Slide-out Drawer -->
        <div id="nsa-drawer">
          <!-- Header -->
          <div class="nsa-drawer-header">
            <div class="nsa-header-left">
              <img src="${chrome.runtime.getURL('assets/icons/icon48.png')}" class="nsa-header-icon" alt="Logo">
              <div>
                <h3 class="nsa-header-title" id="nsa-drawer-title">Smart Attendance</h3>
                <div class="nsa-header-sub" id="nsa-drawer-sub">Single Subject Deep-Dive</div>
              </div>
            </div>
            <div class="nsa-fpopup-header-right">
              <div class="nsa-tt-config-wrap">
                <button id="nsa-drawer-config-btn" type="button" class="nsa-cal-icon-btn" title="Settings &amp; Actions" aria-label="Settings &amp; Actions" aria-expanded="false">
                  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>
                </button>
                <div id="nsa-drawer-config-menu" class="nsa-tt-config-menu nsa-fpopup-config-menu" role="dialog" aria-label="Course Drawer Settings">
                  <div class="nsa-tt-config-group">
                    <span class="nsa-tt-toolbar-label">Target Attendance</span>
                    <div class="nsa-batch-pills nsa-seg-control nsa-fpopup-target-seg" id="nsa-drawer-target-seg" role="group" aria-label="Target Attendance">
                      <span class="nsa-seg-thumb" aria-hidden="true"></span>
                      <button type="button" class="nsa-batch-pill" data-target="75">75%</button>
                      <button type="button" class="nsa-batch-pill" data-target="80">80%</button>
                      <button type="button" class="nsa-batch-pill active" data-target="85">85%</button>
                      <button type="button" class="nsa-batch-pill" data-target="90">90%</button>
                    </div>
                  </div>
                  <div class="nsa-fpopup-menu-actions">
                    <button id="nsa-btn-open-full" class="nsa-fpopup-menu-btn primary" type="button" title="Open Full View Dashboard">
                      <svg class="nsa-svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2" ry="2"></rect><line x1="8" y1="21" x2="16" y2="21"></line><line x1="12" y1="17" x2="12" y2="21"></line></svg>
                      Open Full View
                    </button>
                    <button id="nsa-refresh-btn" class="nsa-fpopup-menu-btn secondary" type="button" title="Refresh Attendance Data">
                      <svg class="nsa-svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path></svg>
                      Refresh
                    </button>
                  </div>
                </div>
              </div>
              <button class="nsa-cal-icon-btn nsa-cal-close-danger" id="nsa-close-drawer" type="button" title="Close" aria-label="Close">
                <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
              </button>
            </div>
          </div>

          <!-- Drawer Body Content -->
          <div class="nsa-drawer-body" id="nsa-drawer-content">
            <div style="text-align:center; padding: 40px; color: #94a3b8;">
              Loading course details...
            </div>
          </div>

          <!-- Footer -->
          <div class="nsa-drawer-footer">
            <div class="unified-footer-pill">
              <span class="footer-made-by-text">Made with <svg viewBox="0 0 24 24" width="15" height="15" fill="#ef4444" stroke="#ef4444" style="vertical-align: -1px; display: inline-block;"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg> by</span>
              <a href="https://github.com/shrey113" target="_blank" rel="noopener" class="github-log-badge" title="GitHub: shrey113">
                <span class="github-log-icon-circle">
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z"/></svg>
                </span>
                <span class="github-log-text">shrey113</span>
              </a>
            </div>
          </div>
        </div>

        <!-- Bottom-Right Floating Dock (Round Marks + Calendar Buttons + Smart Attendance Pill) -->
        <div id="nsa-floating-dock" class="nsa-floating-dock">
          <button id="nsa-floating-marks-btn" class="nsa-floating-cal-btn" type="button" title="My Marks, SGPA and CGPA" aria-label="My Marks, SGPA and CGPA">
            <svg aria-hidden="true" width="30" height="30" viewBox="0 0 32 32" fill="none" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-weight="800" text-anchor="middle">
              <rect x="2" y="3" width="28" height="27" rx="7" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.2"/>
              <path d="M2 10C2 6.134 5.134 3 9 3H23C26.866 3 30 6.134 30 10V12H2V10Z" fill="#2563eb"/>
              <text x="16" y="9.8" fill="#ffffff" font-size="6" letter-spacing="0.3">MARKS</text>
              <text x="16" y="25" fill="#0f172a" font-size="12.5">A+</text>
            </svg>
          </button>
          <button id="nsa-floating-cal-btn" class="nsa-floating-cal-btn" type="button" title="Open Weekly Timetable" aria-label="Open Weekly Timetable">
            <svg aria-hidden="true" width="30" height="30" viewBox="0 0 32 32" fill="none">
              <rect x="2" y="4" width="28" height="26" rx="7" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.2"/>
              <path d="M2 11C2 7.13401 5.13401 4 9 4H23C26.866 4 30 7.13401 30 11V12.5H2V11Z" fill="url(#nsaCalRedGrad)"/>
              <rect x="8.5" y="1.5" width="3" height="5" rx="1.5" fill="#475569"/>
              <rect x="20.5" y="1.5" width="3" height="5" rx="1.5" fill="#475569"/>
              <text x="16" y="10.3" text-anchor="middle" fill="#ffffff" font-size="6" font-weight="800" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" letter-spacing="0.4">${calDayShort}</text>
              <text x="16" y="24.5" text-anchor="middle" fill="#0f172a" font-size="12.5" font-weight="800" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif">${calDayNum}</text>
              <defs>
                <linearGradient id="nsaCalRedGrad" x1="2" y1="4" x2="30" y2="12.5" gradientUnits="userSpaceOnUse">
                  <stop stop-color="#ef4444"/>
                  <stop offset="1" stop-color="#2563eb"/>
                </linearGradient>
              </defs>
            </svg>
          </button>
          <button id="nsa-floating-trigger" class="nsa-floating-pill" type="button" title="Smart Attendance - Leave &amp; Target Calculator">
            <img src="${chrome.runtime.getURL('assets/icons/icon48.png')}" class="nsa-floating-logo" alt="Logo">
            <div class="nsa-floating-text">
              <span class="nsa-floating-title">Smart Attendance</span>
              <span class="nsa-floating-sub">${versionSubHtml}</span>
            </div>
          </button>
        </div>

        <!-- Floating Popup Backdrop Overlay -->
        <div id="nsa-floating-overlay" class="nsa-floating-overlay"></div>

        <!-- Floating Popup Container (renders extension popup UI) -->
        <div id="nsa-floating-popup" class="nsa-floating-popup-box">
          <!-- Header -->
          <header class="nsa-fpopup-header">
            <div class="nsa-fpopup-brand">
              <img src="${chrome.runtime.getURL('assets/icons/icon48.png')}" class="nsa-fpopup-logo" alt="Logo">
              <div>
                <h4 class="nsa-fpopup-title">Smart Attendance</h4>
                <span class="nsa-fpopup-sub">${versionSubHtml}</span>
              </div>
            </div>
            <div class="nsa-fpopup-header-right">
              <div class="nsa-tt-config-wrap">
                <button id="nsa-fpopup-config-btn" type="button" class="nsa-cal-icon-btn" title="Settings &amp; Actions" aria-label="Settings &amp; Actions" aria-expanded="false">
                  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>
                </button>
                <div id="nsa-fpopup-config-menu" class="nsa-tt-config-menu nsa-fpopup-config-menu" role="dialog" aria-label="Smart Attendance Settings">
                  <div class="nsa-tt-config-group">
                    <span class="nsa-tt-toolbar-label">Target Attendance</span>
                    <div class="nsa-batch-pills nsa-seg-control nsa-fpopup-target-seg" id="nsaFloatingTargetToggle" role="group" aria-label="Target Attendance">
                      <span class="nsa-seg-thumb" aria-hidden="true"></span>
                      <button type="button" class="nsa-batch-pill" data-target="75">75%</button>
                      <button type="button" class="nsa-batch-pill" data-target="80">80%</button>
                      <button type="button" class="nsa-batch-pill active" data-target="85">85%</button>
                      <button type="button" class="nsa-batch-pill" data-target="90">90%</button>
                    </div>
                  </div>
                  <div class="nsa-fpopup-menu-actions">
                    <button id="nsaBtnFloatingFullView" class="nsa-fpopup-menu-btn primary" type="button">
                      <svg class="nsa-svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2" ry="2"></rect><line x1="8" y1="21" x2="16" y2="21"></line><line x1="12" y1="17" x2="12" y2="21"></line></svg>
                      Open Full View
                    </button>
                    <button id="nsaBtnFloatingRefresh" class="nsa-fpopup-menu-btn secondary" type="button" title="Refresh Attendance Data">
                      <svg class="nsa-svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path></svg>
                      Refresh
                    </button>
                  </div>
                </div>
              </div>
              <button class="nsa-cal-icon-btn nsa-cal-close-danger" id="nsaCloseFloatingPopup" type="button" title="Close" aria-label="Close">
                <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
              </button>
            </div>
          </header>

          <!-- Section Title -->
          <div class="nsa-fpopup-section-title">
            <span>Courses</span>
            <span id="nsaFloatingCourseCount" class="nsa-counter">0 courses</span>
          </div>

          <!-- Course Type Filter Slider (All / Lecture / Lab) -->
          <div class="nsa-fpopup-filter-wrap">
            <div class="nsa-batch-pills nsa-seg-control nsa-fpopup-type-seg" id="nsaFloatingTypeFilter" role="group" aria-label="Filter Courses by Type">
              <span class="nsa-seg-thumb" aria-hidden="true"></span>
              <button type="button" class="nsa-batch-pill active" data-course-filter="all">All</button>
              <button type="button" class="nsa-batch-pill" data-course-filter="lecture">Lecture</button>
              <button type="button" class="nsa-batch-pill" data-course-filter="lab">Lab</button>
            </div>
          </div>

          <!-- Course List -->
          <div class="nsa-fpopup-course-list" id="nsaFloatingCourseList">
            <div class="nsa-loading">Loading courses...</div>
          </div>

          <!-- Footer -->
          <footer class="nsa-fpopup-footer">
            <div class="unified-footer-pill">
              <span class="footer-made-by-text">Made with <svg viewBox="0 0 24 24" width="14" height="14" fill="#ef4444" stroke="#ef4444" style="vertical-align: -1px; display: inline-block;"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg> by</span>
              <a href="https://github.com/shrey113" target="_blank" rel="noopener" class="github-log-badge" title="GitHub: shrey113">
                <span class="github-log-icon-circle">
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z"/></svg>
                </span>
                <span class="github-log-text">shrey113</span>
              </a>
            </div>
          </footer>
        </div>

        <div id="nsa-marks-overlay">
          <div id="nsa-marks-modal" role="dialog" aria-modal="true" aria-labelledby="nsa-marks-heading">
            <div class="nsa-cal-header">
              <div class="nsa-cal-header-left">
                <button id="nsa-marks-back" type="button" class="nsa-cal-back-btn" aria-label="Back">
                  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg>
                  <span class="nsa-cal-back-label">Back</span>
                </button>
                <img src="${chrome.runtime.getURL('assets/icons/icon48.png')}" class="nsa-cal-app-icon" alt="" width="32" height="32">
                <div>
                  <h3 id="nsa-marks-heading" class="nsa-cal-title">My Marks</h3>
                  <div id="nsa-marks-sub" class="nsa-cal-sub"></div>
                </div>
              </div>
              <div class="nsa-cal-header-right">
                <button id="nsa-marks-close" type="button" class="nsa-cal-icon-btn nsa-cal-close-danger" aria-label="Close" title="Close">
                  <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                </button>
              </div>
            </div>
            <div id="nsa-marks-body" class="nsa-cal-body"></div>
            <div class="nsa-cal-footer">
              <div class="nsa-cal-footer-actions">
                <div id="nsa-marks-sync" class="nsa-cal-sync-widget" role="status"></div>
                <button id="nsa-marks-done" type="button" class="nsa-cal-submit-btn">Done</button>
              </div>
            </div>
          </div>
        </div>

        <!-- Calendar Timetable Sync Modal (Centered on Desktop/Tablet, Fullscreen with Back on Mobile) -->
        <div id="nsa-calendar-overlay">
          <div id="nsa-calendar-modal" role="dialog" aria-modal="true" aria-labelledby="nsa-cal-title">
            <div class="nsa-cal-header">
              <div class="nsa-cal-header-left">
                <button id="nsa-calendar-back" type="button" class="nsa-cal-back-btn" aria-label="Back">
                  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg>
                  <span class="nsa-cal-back-label">Back</span>
                </button>
                <img src="${chrome.runtime.getURL('assets/icons/icon48.png')}" class="nsa-cal-app-icon" alt="Smart Attendance" width="32" height="32">
                <div>
                  <div class="nsa-cal-title-row">
                    <h3 id="nsa-cal-title" class="nsa-cal-title">Sync Weekly Timetable</h3>
                    <span id="nsa-tt-branch-badge" class="nsa-tt-branch-pill" style="display:none;"></span>
                  </div>
                  <div class="nsa-cal-sub">Import your schedule using ChatGPT JSON</div>
                </div>
              </div>
              <div class="nsa-cal-header-right">
                <div id="nsa-tt-header-actions" class="nsa-tt-header-actions" style="display:none;">
                  <div class="nsa-tt-config-wrap">
                    <button id="nsa-tt-config-btn" type="button" class="nsa-cal-icon-btn" title="Timetable Settings" aria-label="Timetable Settings" aria-expanded="false">
                      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>
                    </button>
                    <div id="nsa-tt-config-menu" class="nsa-tt-config-menu" role="region" aria-label="Timetable Options">
                      <div class="nsa-tt-config-group">
                        <div class="nsa-batch-label">Practical Batch</div>
                        <div class="nsa-batch-pills" id="nsa-batch-pills"></div>
                      </div>
                      <div class="nsa-tt-config-group">
                        <div class="nsa-batch-label">Course Name</div>
                        <div class="nsa-batch-pills" id="nsa-name-mode-pills"></div>
                      </div>
                      <div class="nsa-tt-config-group">
                        <div class="nsa-batch-label">Customize</div>
                        <label class="nsa-tt-switch-row">
                          <span id="nsa-tt-room-label">Show place of lecture or lab</span>
                          <input id="nsa-tt-room-switch" class="nsa-tt-switch" type="checkbox" role="switch">
                        </label>
                      </div>
                    </div>
                  </div>
                  <button id="nsa-tt-edit-btn" type="button" class="nsa-cal-icon-btn" title="Edit / Re-import JSON" aria-label="Edit / Re-import JSON">
                    <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
                  </button>
                </div>
                <button id="nsa-calendar-close" type="button" class="nsa-cal-icon-btn nsa-cal-close-danger" aria-label="Close" title="Close">
                  <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                </button>
              </div>
            </div>

            <div class="nsa-cal-body">
              <div id="nsa-cal-loading-view" class="nsa-cal-loading" role="status" aria-live="polite" style="display:none; flex-direction:column; align-items:center; justify-content:center; gap:10px; padding:36px 16px;">
                <span style="width:24px; height:24px; border:3px solid #dbeafe; border-top-color:#2563eb; border-radius:50%; display:inline-block; animation: nsaCalSpin 0.8s linear infinite;"></span>
                <span id="nsa-cal-loading-text" style="font-size:13px; font-weight:600; color:#334155;">Finding timetable online...</span>
              </div>

              <!-- Import View (3-Step Setup) -->
              <div id="nsa-cal-import-view" style="display:flex; flex-direction:column; gap:14px;">
                <p class="nsa-cal-intro">
                  If you want to sync your weekly timetable, follow these 3 quick steps:
                </p>

                <!-- Step 1 -->
                <div class="nsa-cal-step-card">
                  <div class="nsa-cal-step-head">
                    <span class="nsa-cal-step-num">1</span>
                    <span class="nsa-cal-step-title">Get your weekly timetable ready for ChatGPT</span>
                  </div>
                  <p class="nsa-cal-step-desc">
                    Open ChatGPT and upload a screenshot, image, or PDF of your weekly class timetable.
                  </p>
                </div>

                <!-- Step 2 -->
                <div class="nsa-cal-step-card">
                  <div class="nsa-cal-step-head">
                    <span class="nsa-cal-step-num">2</span>
                    <span class="nsa-cal-step-title">Copy this prompt and paste it with your timetable</span>
                  </div>
                  <div class="nsa-cal-prompt-actions">
                    <div class="nsa-cal-prompt-btn-row">
                      <button id="nsa-copy-prompt-btn" type="button" class="nsa-cal-copy-btn">
                        <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
                        Click to Copy Prompt
                      </button>
                      <button id="nsa-toggle-prompt-btn" type="button" class="nsa-cal-preview-toggle-btn" aria-expanded="false" aria-controls="nsa-cal-prompt-preview">
                        Show Preview
                      </button>
                    </div>
                    <div id="nsa-cal-prompt-preview" class="nsa-cal-prompt-preview" style="display:none;"></div>
                  </div>
                </div>

                <!-- Step 3 -->
                <div class="nsa-cal-step-card">
                  <div class="nsa-cal-step-head">
                    <span class="nsa-cal-step-num">3</span>
                    <label for="nsa-calendar-json-input" class="nsa-cal-step-title">Paste the generated JSON text below &amp; submit</label>
                  </div>
                  <div class="nsa-cal-textarea-wrap">
                    <textarea id="nsa-calendar-json-input" class="nsa-cal-textarea" placeholder='Paste JSON generated by ChatGPT here...&#10;{&#10;  "timetable_title": "Classwise Time Table",&#10;  "available_batches": ["A1", "A2", "A3"],&#10;  "selected_batch": "ALL",&#10;  "Monday": [&#10;    { "course": "Object Oriented Programming", "type": "Lecture", "batch": null, "start": "09:00 AM", "end": "10:00 AM", "faculty": "LG", "room": "W302" }&#10;  ]&#10;}'></textarea>
                    <div id="nsa-calendar-status" class="nsa-cal-status" role="status" aria-live="polite"></div>
                  </div>
                </div>
              </div>

              <!-- Interactive Weekly Timetable View -->
              <div id="nsa-cal-timetable-view" style="display:none; flex-direction:column; gap:10px;">
                <div class="nsa-tt-days-list" id="nsa-tt-days-list"></div>
              </div>
            </div>

            <div class="nsa-cal-footer" id="nsa-cal-footer-import">
              <div>
                <button id="nsa-cal-mis-btn" type="button" style="background:none !important; border:none !important; padding:4px 14px 4px 0 !important; color:#2563eb !important; font-size:12.5px !important; font-weight:600 !important; cursor:pointer !important; text-decoration:underline !important; text-underline-offset:3px !important;">Get from MIS</button>
                <button id="nsa-cal-check-repo-btn" type="button" style="background:none !important; border:none !important; padding:4px 0 !important; color:#2563eb !important; font-size:12.5px !important; font-weight:600 !important; cursor:pointer !important; text-decoration:underline !important; text-underline-offset:3px !important;">Find Online on GitHub</button>
              </div>
              <div class="nsa-cal-footer-actions">
                <button id="nsa-calendar-cancel" type="button" class="nsa-cal-cancel-btn">Cancel</button>
                <button id="nsa-calendar-submit-btn" type="button" class="nsa-cal-submit-btn">Submit Timetable</button>
              </div>
            </div>
            <div class="nsa-cal-footer nsa-cal-hidden" id="nsa-cal-footer-view">
              <div class="unified-footer-pill">
                <span class="footer-made-by-text">Made with <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="#ef4444" stroke="#ef4444" style="vertical-align: -1px; display: inline-block;"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg> by</span>
                <a href="https://github.com/shrey113" target="_blank" rel="noopener" class="github-log-badge" title="GitHub: shrey113">
                  <span class="github-log-icon-circle">
                    <svg aria-hidden="true" viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z"/></svg>
                  </span>
                  <span class="github-log-text">shrey113</span>
                </a>
              </div>
              <div class="nsa-cal-footer-actions">
                <div id="nsa-cal-sync-widget" class="nsa-cal-sync-widget"></div>
                <button id="nsa-calendar-done-btn" type="button" class="nsa-cal-submit-btn">Done</button>
              </div>
            </div>
          </div>
        </div>
      `;

      document.body.appendChild(wrapper);

      // Instant delegated listener for simulator + / - steppers (zero lag, zero re-render, zero ASP.NET postback)
      wrapper.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-act]');
        if (btn) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          const act = btn.getAttribute('data-act');
          const records = root.attendanceDetector ? root.attendanceDetector.records : [];
          const rec = records.find(r => r.id === this.selectedSubjectId) ||
                      records.find(r => r.id.toLowerCase() === (this.selectedSubjectId || '').toLowerCase()) ||
                      records[0];
          if (!rec) return;

          this.simState[rec.id] = this.simState[rec.id] || { miss: 0, attend: 0 };
          if (act === 'sim-miss-inc') this.simState[rec.id].miss++;
          if (act === 'sim-miss-dec') this.simState[rec.id].miss = Math.max(0, this.simState[rec.id].miss - 1);
          if (act === 'sim-att-inc') this.simState[rec.id].attend++;
          if (act === 'sim-att-dec') this.simState[rec.id].attend = Math.max(0, this.simState[rec.id].attend - 1);

          const target = root.attendanceCalculator ? root.attendanceCalculator.targetPercentage : 85;
          const calc = root.AttendanceCalculations;
          if (calc) {
            this.updateSimulatorDOM(rec, target, calc);
          }
        }
      }, true);

      document.getElementById('nsa-close-drawer').addEventListener('click', () => this.closeDrawer());
      document.getElementById('nsa-drawer-overlay').addEventListener('click', () => this.closeDrawer());
      document.getElementById('nsa-refresh-btn').addEventListener('click', () => {
        if (root.attendanceDetector) {
          root.attendanceDetector.lastDataSignature = '';
          const recs = root.attendanceDetector.extractAttendance();
          if (recs && recs.length > 0) {
            this.handleDataUpdated(recs);
            this.renderDrawerContent();
          }
        }
      });

      // Drawer Target Segmented Slider (inside Settings Popover)
      const dTargetButtons = document.querySelectorAll('#nsa-drawer-target-seg .nsa-batch-pill');
      dTargetButtons.forEach(btn => {
        btn.addEventListener('click', () => {
          const newTarget = Number(btn.getAttribute('data-target'));
          if (root.attendanceCalculator) {
            root.attendanceCalculator.setTargetPercentage(newTarget);
          }
          this.syncTargetUI(newTarget);
          this.renderDrawerContent();
          if (this.isFloatingPopupOpen) {
            this.renderFloatingPopupContent();
          }
        });
      });

      const dConfigBtn = document.getElementById('nsa-drawer-config-btn');
      const dConfigMenu = document.getElementById('nsa-drawer-config-menu');
      if (dConfigBtn && dConfigMenu) {
        dConfigBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const isOpen = dConfigMenu.classList.toggle('open');
          dConfigBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
          if (isOpen) {
            const target = root.attendanceCalculator ? root.attendanceCalculator.targetPercentage : 85;
            requestAnimationFrame(() => this.syncTargetUI(target));
          }
        });
        document.addEventListener('click', (e) => {
          if (dConfigMenu.classList.contains('open') && !e.target.closest('#nsa-drawer .nsa-tt-config-wrap')) {
            dConfigMenu.classList.remove('open');
            dConfigBtn.setAttribute('aria-expanded', 'false');
          }
        });
      }

      // Floating Popup Target Segmented Slider (inside Settings Popover)
      const fTargetButtons = document.querySelectorAll('#nsaFloatingTargetToggle .nsa-batch-pill');
      fTargetButtons.forEach(btn => {
        btn.addEventListener('click', () => {
          const newTarget = Number(btn.getAttribute('data-target'));
          if (root.attendanceCalculator) {
            root.attendanceCalculator.setTargetPercentage(newTarget);
          }
          this.syncTargetUI(newTarget);
          this.renderFloatingPopupContent();
          if (this.isDrawerOpen) {
            this.renderDrawerContent();
          }
        });
      });

      const fFilterButtons = document.querySelectorAll('#nsaFloatingTypeFilter .nsa-batch-pill');
      fFilterButtons.forEach(btn => {
        btn.addEventListener('click', () => {
          this.floatingCourseFilter = btn.getAttribute('data-course-filter') || 'all';
          this.syncCourseFilterUI(this.floatingCourseFilter);
          this.renderFloatingPopupContent();
        });
      });

      const fConfigBtn = document.getElementById('nsa-fpopup-config-btn');
      const fConfigMenu = document.getElementById('nsa-fpopup-config-menu');
      if (fConfigBtn && fConfigMenu) {
        fConfigBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const isOpen = fConfigMenu.classList.toggle('open');
          fConfigBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
          if (isOpen) {
            const target = root.attendanceCalculator ? root.attendanceCalculator.targetPercentage : 85;
            requestAnimationFrame(() => this.syncTargetUI(target));
          }
        });
        document.addEventListener('click', (e) => {
          if (fConfigMenu.classList.contains('open') && !e.target.closest('#nsa-floating-popup .nsa-tt-config-wrap')) {
            fConfigMenu.classList.remove('open');
            fConfigBtn.setAttribute('aria-expanded', 'false');
          }
        });
      }

      // Floating Trigger Pill Click -> Toggle Floating Popup
      const floatingTrigger = document.getElementById('nsa-floating-trigger');
      if (floatingTrigger) {
        floatingTrigger.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.toggleFloatingPopup();
        });
      }

      // Close Floating Popup (Overlay & Close button)
      const floatingOverlay = document.getElementById('nsa-floating-overlay');
      if (floatingOverlay) {
        floatingOverlay.addEventListener('click', () => this.closeFloatingPopup());
      }
      const closeFloatingPopupBtn = document.getElementById('nsaCloseFloatingPopup');
      if (closeFloatingPopupBtn) {
        closeFloatingPopupBtn.addEventListener('click', () => this.closeFloatingPopup());
      }

      // Bottom-Right Round Calendar Button
      const floatingCalBtn = document.getElementById('nsa-floating-cal-btn');
      if (floatingCalBtn) {
        floatingCalBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.closeFloatingPopup();
          this.openCalendarModal(floatingCalBtn);
        });
      }

      // Marks popup
      const marksOverlay = document.getElementById('nsa-marks-overlay');
      const marksBtn = document.getElementById('nsa-floating-marks-btn');
      if (marksOverlay && marksBtn) {
        marksBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.closeFloatingPopup();
          this.openMarksPopup(marksBtn);
        });
        marksOverlay.addEventListener('click', (e) => {
          if (e.target.closest('[data-marks-sync]')) this.loadMarks({ force: true });
          else if (e.target === marksOverlay || e.target.closest('#nsa-marks-close, #nsa-marks-back, #nsa-marks-done')) this.closeMarksPopup();
        });
        // SGPA estimate: recalculate while typing, save once the value is settled.
        marksOverlay.addEventListener('input', (e) => {
          const { plan: field, key } = e.target.dataset;
          if (!field) return;
          this.sgpaPlan = root.MarksUtils.editPlan(this.sgpaPlan, { field, key, value: e.target.value });
          root.MarksUtils.updateEstimate(document.getElementById('nsa-marks-body'), this.marks, this.sgpaPlan);
        });
        marksOverlay.addEventListener('change', (e) => {
          if (e.target.dataset.plan) root.AttendanceStorage.saveSgpaPlan(this.sgpaPlan);
        });
      }

      // Calendar Modal Listeners
      const calOverlay = document.getElementById('nsa-calendar-overlay');
      const calClose = document.getElementById('nsa-calendar-close');
      const calBack = document.getElementById('nsa-calendar-back');
      const calCancel = document.getElementById('nsa-calendar-cancel');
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

      if (calOverlay) {
        calOverlay.addEventListener('click', (e) => {
          if (e.target === calOverlay) this.closeCalendarModal();
        });
      }
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          if (marksOverlay && marksOverlay.classList.contains('open')) {
            this.closeMarksPopup();
            return;
          }
          if (this.isDrawerOpen) {
            this.closeDrawer();
            return;
          }
          if (calOverlay && calOverlay.classList.contains('open')) {
            this.closeCalendarModal();
          }
        }
      });
      if (calClose) calClose.addEventListener('click', () => this.closeCalendarModal());
      if (calBack) calBack.addEventListener('click', () => this.closeCalendarModal());
      if (calCancel) calCancel.addEventListener('click', () => this.closeCalendarModal());
      const checkRepoBtn = document.getElementById('nsa-cal-check-repo-btn');
      const misBtn = document.getElementById('nsa-cal-mis-btn');
      if (misBtn) misBtn.addEventListener('click', () => this.importMisTimetable());
      if (checkRepoBtn) {
        checkRepoBtn.addEventListener('click', () => this.tryAutoFetchRemoteTimetable({ manual: true }));
      }

      if (calCopyBtn) {
        calCopyBtn.addEventListener('click', async () => {
          const promptText = this.getTimetablePrompt();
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
          if (!input || !statusEl) return;

          const raw = input.value.trim();
          if (!raw) {
            statusEl.className = 'nsa-cal-status error';
            statusEl.textContent = 'Please paste the JSON timetable generated by ChatGPT.';
            return;
          }

          try {
            const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();

            // Distinguish between AI clarification text and JSON response
            if (!cleaned.startsWith('{') && !cleaned.startsWith('[')) {
              statusEl.className = 'nsa-cal-status clarification';
              statusEl.innerHTML = `<strong>Clarification Required:</strong> The AI asked a question instead of returning JSON. Reply to this in ChatGPT, then paste the final JSON here:<br><br><span style="color:#78350f;">${this.escapeHtml(raw)}</span>`;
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

            const validation = this.validateTimetableSchema(parsed);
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

            this.timetableData = parsed;
            if (root.AttendanceStorage && typeof root.AttendanceStorage.saveTimetable === 'function') {
              await root.AttendanceStorage.saveTimetable(parsed);
            }

            statusEl.className = 'nsa-cal-status success';
            statusEl.textContent = `Timetable validated and saved! (${validation.totalSessions} sessions across 6 weekdays)`;

            setTimeout(() => {
              setSubmitting(false);
              this.showTimetableView(parsed);
            }, 450);
          } catch (err) {
            calSubmitBtn.disabled = false;
            calSubmitBtn.textContent = 'Submit Timetable';
            statusEl.className = 'nsa-cal-status error';
            statusEl.textContent = `Error: ${err.message}`;
          }
        });
      }

      const ttEditBtn = document.getElementById('nsa-tt-edit-btn');
      if (ttEditBtn) {
        ttEditBtn.addEventListener('click', () => {
          const cfgMenu = document.getElementById('nsa-tt-config-menu');
          if (cfgMenu) cfgMenu.classList.remove('open');
          this.showImportView();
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

      const calDoneBtn = document.getElementById('nsa-calendar-done-btn');
      if (calDoneBtn) {
        calDoneBtn.addEventListener('click', () => this.closeCalendarModal());
      }

      const calSyncWidget = document.getElementById('nsa-cal-sync-widget');
      if (calSyncWidget) {
        calSyncWidget.addEventListener('click', async (e) => {
          const syncBtn = e.target.closest('[data-cal-sync-trigger]');
          if (!syncBtn) return;
          if (root.attendanceDetector && typeof root.attendanceDetector.syncAllCourseDetails === 'function') {
            const res = await root.attendanceDetector.syncAllCourseDetails();
            if (res && res.reason === 'COOLDOWN') {
              const sec = Number(res.remainingSeconds) || 60;
              const mins = Math.max(1, Math.ceil(sec / 60));
              this.renderCalendarSyncWidget(`Available within ${mins} min`);
              clearTimeout(this._syncCooldownMsgTimer);
              this._syncCooldownMsgTimer = setTimeout(() => {
                this.renderCalendarSyncWidget();
              }, 2200);
              return;
            }
            if (root.AttendanceStorage && typeof root.AttendanceStorage.getCourseDetails === 'function') {
              this.courseDetails = await root.AttendanceStorage.getCourseDetails();
            }
            this.renderCalendarSyncWidget();
            if (typeof this._onCalendarNavAction === 'function') {
              this._onCalendarNavAction({ refreshOnly: true });
            }
          }
        });
      }

      const ttDaysList = document.getElementById('nsa-tt-days-list');
      if (ttDaysList) {
        if (root.TimetableUtils && typeof root.TimetableUtils.attachGridHoverPopover === 'function') {
          root.TimetableUtils.attachGridHoverPopover(ttDaysList);
        }
        ttDaysList.addEventListener('click', (e) => {
          const navBtn = e.target.closest('[data-tt-action]');
          if (navBtn && typeof this._onCalendarNavAction === 'function') {
            this._onCalendarNavAction({ action: navBtn.getAttribute('data-tt-action') });
            return;
          }
          const btn = e.target.closest('.nsa-tt-slot-btn[data-subject-id]');
          const cell = e.target.closest('td[data-cell-subject-id]');
          const subjectId = (btn && btn.getAttribute('data-subject-id')) || (cell && cell.getAttribute('data-cell-subject-id'));
          if (!subjectId) return;
          setTimeout(() => {
            this.openDrawer(subjectId);
          }, 90);
        });
      }

      // Floating Popup: Open Full View Dashboard
      const btnFloatingFull = document.getElementById('nsaBtnFloatingFullView');
      if (btnFloatingFull) {
        btnFloatingFull.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
            chrome.runtime.sendMessage({ action: 'OPEN_DASHBOARD_TAB' });
          } else {
            window.open(chrome.runtime.getURL('dashboard/dashboard.html'), '_blank');
          }
        });
      }

      // Floating Popup: Refresh Data
      const btnFloatingRefresh = document.getElementById('nsaBtnFloatingRefresh');
      if (btnFloatingRefresh) {
        btnFloatingRefresh.addEventListener('click', () => {
          if (root.attendanceDetector) {
            root.attendanceDetector.lastDataSignature = '';
            const recs = root.attendanceDetector.extractAttendance();
            if (recs && recs.length > 0) {
              this.handleDataUpdated(recs);
              this.renderFloatingPopupContent();
            }
          }
        });
      }

      // Delegated Subject Switcher inside merged hero card
      const drawerContentEl = document.getElementById('nsa-drawer-content');
      if (drawerContentEl) {
        drawerContentEl.addEventListener('change', (e) => {
          const sel = e.target.closest('#nsa-subject-select');
          if (!sel) return;
          this.selectedSubjectId = sel.value;
          this.renderDrawerContent();
        });
        drawerContentEl.addEventListener('click', (e) => {
          if (e.target.closest('#nsa-btn-prev')) {
            this.navigateSubject(-1);
          } else if (e.target.closest('#nsa-btn-next')) {
            this.navigateSubject(1);
          }
        });
      }

      // Open Full View Dashboard
      document.getElementById('nsa-btn-open-full').addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
          chrome.runtime.sendMessage({ action: 'OPEN_DASHBOARD_TAB' });
        } else {
          window.open(chrome.runtime.getURL('dashboard/dashboard.html'), '_blank');
        }
      });

      // Forward wheel scrolling inside drawer header/nav/footer to the scrollable drawer body
      const drawer = document.getElementById('nsa-drawer');
      const drawerContent = document.getElementById('nsa-drawer-content');
      if (drawer && drawerContent) {
        drawer.addEventListener('wheel', (e) => {
          if (!e.target.closest('#nsa-drawer-content')) {
            drawerContent.scrollTop += e.deltaY;
            e.preventDefault();
          }
        }, { passive: false });
      }
    }

    navigateSubject(direction) {
      const records = root.attendanceDetector ? root.attendanceDetector.records : [];
      if (!records.length) return;
      const currentIndex = records.findIndex(r => r.id === this.selectedSubjectId);
      let nextIndex = currentIndex + direction;
      if (nextIndex < 0) nextIndex = records.length - 1;
      if (nextIndex >= records.length) nextIndex = 0;
      this.selectedSubjectId = records[nextIndex].id;
      this.renderDrawerContent();
    }

    openDrawer(focusSubjectId = null) {
      if (this.isFloatingPopupOpen) {
        this.closeFloatingPopup();
      }
      const drawer = document.getElementById('nsa-drawer');
      const overlay = document.getElementById('nsa-drawer-overlay');
      if (drawer && overlay) {
        drawer.classList.add('nsa-open');
        overlay.classList.add('nsa-open');
        this.isDrawerOpen = true;

        if (focusSubjectId) {
          this.selectedSubjectId = focusSubjectId;
        }

        this.drawerRenderedOnce = true;
        this.renderDrawerContent();
        const content = document.getElementById('nsa-drawer-content');
        if (content) {
          content.scrollTop = 0;
        }
        if (!this._drawerHistoryPushed && window.history && typeof window.history.pushState === 'function') {
          this._drawerHistoryPushed = true;
          try { window.history.pushState({ nsaDrawerOpen: true }, ''); } catch (_) {}
        }
      }
    }

    closeDrawer(fromPopState = false) {
      const dConfigMenu = document.getElementById('nsa-drawer-config-menu');
      const dConfigBtn = document.getElementById('nsa-drawer-config-btn');
      if (dConfigMenu) dConfigMenu.classList.remove('open');
      if (dConfigBtn) dConfigBtn.setAttribute('aria-expanded', 'false');
      const drawer = document.getElementById('nsa-drawer');
      const overlay = document.getElementById('nsa-drawer-overlay');
      if (drawer && overlay) {
        drawer.classList.remove('nsa-open');
        overlay.classList.remove('nsa-open');
        this.isDrawerOpen = false;
        this.drawerRenderedOnce = false;
      }
      if (!fromPopState && this._drawerHistoryPushed && window.history && typeof window.history.back === 'function') {
        this._drawerHistoryPushed = false;
        try { window.history.back(); } catch (_) {}
      } else {
        this._drawerHistoryPushed = false;
      }
    }

    escapeHtml(str) {
      return root.TimetableUtils ? root.TimetableUtils.escapeHtml(str) : String(str || '');
    }

    validateTimetableSchema(obj) {
      return root.TimetableUtils ? root.TimetableUtils.validateTimetableSchema(obj) : { valid: true, totalSessions: 0 };
    }

    getTimetablePrompt() {
      const records = root.attendanceDetector ? root.attendanceDetector.records : [];
      return root.TimetableUtils ? root.TimetableUtils.buildPrompt(records) : '';
    }

    showFindingOnlineView(text = 'Finding timetable online...') {
      const loadingView = document.getElementById('nsa-cal-loading-view');
      const loadingText = document.getElementById('nsa-cal-loading-text');
      const importView = document.getElementById('nsa-cal-import-view');
      const ttView = document.getElementById('nsa-cal-timetable-view');
      const footerImport = document.getElementById('nsa-cal-footer-import');
      const footerView = document.getElementById('nsa-cal-footer-view');
      const headerActions = document.getElementById('nsa-tt-header-actions');
      const branchBadge = document.getElementById('nsa-tt-branch-badge');
      const titleEl = document.getElementById('nsa-cal-title');
      const subEl = document.querySelector('#nsa-calendar-modal .nsa-cal-sub');

      if (loadingText) loadingText.textContent = text;
      if (loadingView) loadingView.style.display = 'flex';
      if (importView) importView.style.display = 'none';
      if (ttView) ttView.style.display = 'none';
      if (footerImport) footerImport.style.setProperty('display', 'none', 'important');
      if (footerView) footerView.style.setProperty('display', 'none', 'important');
      if (headerActions) headerActions.style.setProperty('display', 'none', 'important');
      if (branchBadge) branchBadge.style.display = 'none';
      if (titleEl) titleEl.textContent = 'Weekly Timetable';
      if (subEl) subEl.textContent = 'Checking shared class timetables...';
    }

    showImportView() {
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
      if (footerImport) {
        footerImport.classList.remove('nsa-cal-hidden');
        footerImport.style.setProperty('display', 'flex', 'important');
      }
      if (footerView) {
        footerView.classList.add('nsa-cal-hidden');
        footerView.style.setProperty('display', 'none', 'important');
      }
      if (headerActions) {
        headerActions.classList.add('nsa-cal-hidden');
        headerActions.style.setProperty('display', 'none', 'important');
      }
      if (branchBadge) branchBadge.style.display = 'none';
      if (cfgMenu) cfgMenu.classList.remove('open');
      if (titleEl) titleEl.textContent = 'Sync Weekly Timetable';
      if (subEl) subEl.textContent = 'Import your schedule using ChatGPT JSON';
    }

    async showTimetableView(timetableData) {
      const modalEl = document.getElementById('nsa-calendar-modal');
      if (modalEl) modalEl.classList.add('nsa-cal-modal-wide');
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
      if (footerImport) {
        footerImport.classList.add('nsa-cal-hidden');
        footerImport.style.setProperty('display', 'none', 'important');
      }
      if (footerView) {
        footerView.classList.remove('nsa-cal-hidden');
        footerView.style.setProperty('display', 'flex', 'important');
      }
      if (headerActions) {
        headerActions.classList.remove('nsa-cal-hidden');
        headerActions.style.setProperty('display', 'flex', 'important');
      }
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
      let showRoom = true;
      let serverNow = new Date();
      if (root.AttendanceStorage) {
        if (typeof root.AttendanceStorage.getSelectedBatch === 'function') {
          selectedBatch = await root.AttendanceStorage.getSelectedBatch();
        }
        if (typeof root.AttendanceStorage.getTimetableNameMode === 'function') {
          nameMode = await root.AttendanceStorage.getTimetableNameMode();
        }
        showRoom = await root.AttendanceStorage.getTimetableShowRoom();
        if (typeof root.AttendanceStorage.getServerNow === 'function') {
          serverNow = await root.AttendanceStorage.getServerNow();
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
        const recs = root.attendanceDetector ? root.attendanceDetector.records : [];
        const target = root.attendanceCalculator ? root.attendanceCalculator.targetPercentage : 85;
        const renderer = root.TimetableUtils
          ? (root.TimetableUtils.renderCalendarViewHTML || root.TimetableUtils.renderTimetableGridHTML)
          : null;
        daysEl.innerHTML = renderer
          ? renderer(timetableData, activeBatch, {
              nowDate: serverNow,
              records: recs,
              courseDetails: this.courseDetails || {},
              target,
              nameMode: activeNameMode,
              showRoom,
              weekOffset: currentWeekOffset,
              calc: root.AttendanceCalculations
            })
          : '<div class="nsa-empty">Timetable renderer unavailable.</div>';
        daysEl.classList.remove('nsa-tt-animate-in');
        if (animate) {
          void daysEl.offsetWidth;
          daysEl.classList.add('nsa-tt-animate-in');
        }
      };

      this._onCalendarNavAction = (payload) => {
        if (!payload) return;
        if (payload.action === 'prev-week') currentWeekOffset -= 1;
        else if (payload.action === 'next-week') currentWeekOffset += 1;
        else if (payload.action === 'this-week') currentWeekOffset = 0;
        renderGridOnly(currentBatch, currentNameMode, !payload.refreshOnly);
      };

      this.renderCalendarSyncWidget();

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
                <option value="${this.escapeHtml(b)}" ${b === currentBatch ? 'selected' : ''}>
                  ${b === 'ALL' ? 'All Batches' : this.escapeHtml(b)}
                </option>
              `).join('')}
            </select>
          `;
          const sel = document.getElementById('nsa-batch-select');
          if (sel) {
            sel.addEventListener('change', async (e) => {
              currentBatch = e.target.value || 'ALL';
              if (root.AttendanceStorage && typeof root.AttendanceStorage.saveSelectedBatch === 'function') {
                await root.AttendanceStorage.saveSelectedBatch(currentBatch);
              }
              renderGridOnly(currentBatch, currentNameMode);
            });
          }
        } else {
          pillsEl.classList.remove('nsa-batch-select-mode');
          pillsEl.innerHTML = `<span class="nsa-seg-thumb" aria-hidden="true"></span>` + allOptions.map(b => `
            <button type="button" class="nsa-batch-pill ${b === currentBatch ? 'active' : ''}" data-batch="${this.escapeHtml(b)}">
              ${b === 'ALL' ? 'All Batches' : this.escapeHtml(b)}
            </button>
          `).join('');

          pillsEl.querySelectorAll('.nsa-batch-pill').forEach(btn => {
            btn.addEventListener('click', async () => {
              currentBatch = btn.getAttribute('data-batch') || 'ALL';
              pillsEl.querySelectorAll('.nsa-batch-pill').forEach(b => b.classList.toggle('active', b === btn));
              syncSegThumb(pillsEl);
              if (root.AttendanceStorage && typeof root.AttendanceStorage.saveSelectedBatch === 'function') {
                await root.AttendanceStorage.saveSelectedBatch(currentBatch);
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
            if (root.AttendanceStorage && typeof root.AttendanceStorage.saveTimetableNameMode === 'function') {
              await root.AttendanceStorage.saveTimetableNameMode(currentNameMode);
            }
            renderGridOnly(currentBatch, currentNameMode);
          });
        });
        requestAnimationFrame(() => syncSegThumb(namePillsEl));
      }

      const roomSwitch = document.getElementById('nsa-tt-room-switch');
      if (roomSwitch) {
        const hasRooms = root.TimetableUtils.WEEKDAYS.some(day => (timetableData[day] || []).some(s => s.room));
        roomSwitch.checked = hasRooms && showRoom;
        roomSwitch.disabled = !hasRooms;
        document.getElementById('nsa-tt-room-label').textContent = hasRooms
          ? 'Show place of lecture or lab'
          : 'No places in this timetable. Import it again to add them.';
        roomSwitch.onchange = async () => {
          showRoom = roomSwitch.checked;
          renderGridOnly(currentBatch, currentNameMode, false);
          await root.AttendanceStorage.saveTimetableShowRoom(showRoom);
        };
      }

      renderGridOnly(currentBatch, currentNameMode);
    }

    renderCalendarSyncWidget(msgOverride = '') {
      const widget = document.getElementById('nsa-cal-sync-widget');
      if (!widget || !root.TimetableUtils || typeof root.TimetableUtils.renderSyncFooterHTML !== 'function') return;
      const recs = root.attendanceDetector ? root.attendanceDetector.records : [];
      if (!msgOverride && this.syncStatus && this.syncStatus.status === 'syncing') {
        const existingPill = widget.querySelector('.nsa-cal-sync-pill.is-syncing');
        if (existingPill) {
          const pct = Math.max(0, Math.min(100, Number(this.syncStatus.progress) || 0));
          const done = Number(this.syncStatus.completedCourses) || 0;
          const total = Number(this.syncStatus.totalCourses) || 0;
          const fillEl = existingPill.querySelector('.nsa-cal-sync-fill');
          const pctEl = existingPill.querySelector('.nsa-cal-sync-prog-top strong');
          const countEl = existingPill.querySelector('.nsa-cal-sync-count');
          if (fillEl) fillEl.style.width = `${pct}%`;
          if (pctEl) pctEl.textContent = `${pct}%`;
          if (countEl && total > 0) countEl.textContent = `(${done}/${total})`;
          return;
        }
      }
      widget.innerHTML = root.TimetableUtils.renderSyncFooterHTML(this.syncStatus, this.courseDetails, recs, msgOverride);
    }

    async tryAutoFetchRemoteTimetable({ manual = false } = {}) {
      if (!root.TimetableUtils || typeof root.TimetableUtils.fetchRemoteIndex !== 'function') {
        if (!manual) this.showImportView();
        return;
      }
      const statusEl = document.getElementById('nsa-calendar-status');
      const checkBtn = document.getElementById('nsa-cal-check-repo-btn');
      const records = this.records && this.records.length
        ? this.records
        : (root.attendanceDetector ? root.attendanceDetector.extractAttendance() : []);
      if (!records || records.length === 0) {
        if (!manual) this.showImportView();
        if (manual && statusEl) {
          statusEl.className = 'nsa-cal-status error';
          statusEl.textContent = 'Open attendance report first to match subjects.';
        }
        return;
      }

      if (manual && checkBtn) {
        checkBtn.disabled = true;
        checkBtn.textContent = 'Checking Repo...';
      }

      try {
        if (manual && statusEl) {
          statusEl.className = 'nsa-cal-status';
          statusEl.textContent = 'Checking available timetables on Repo...';
        }
        const indexList = await root.TimetableUtils.fetchRemoteIndex();
        const matches = root.TimetableUtils.matchRemoteTimetables(records, indexList);
        if (!matches || matches.length === 0) {
          if (!manual) this.showImportView();
          if (statusEl) {
            statusEl.className = manual ? 'nsa-cal-status error' : 'nsa-cal-status';
            statusEl.textContent = manual ? 'No matching timetable found on Repo yet.' : '';
          }
          return;
        }

        const applyEntry = async (entry) => {
          let data = await root.TimetableUtils.fetchRemoteTimetable(entry.file_name);
          const check = this.validateTimetableSchema(data);
          if (!check.valid) return false;
          // Shared timetables may have no rooms; MIS knows the student's own ones.
          const mis = manual ? await this.fetchMisTimetable(records).catch(() => null) : null;
          if (mis) data = root.TimetableUtils.mergeClassTimetable(data, mis).data;
          if (root.AttendanceStorage && typeof root.AttendanceStorage.saveTimetable === 'function') {
            await root.AttendanceStorage.saveTimetable(data);
          }
          const input = document.getElementById('nsa-calendar-json-input');
          if (input) input.value = JSON.stringify(data, null, 2);
          await this.showTimetableView(data);
          return true;
        };

        if (matches.length === 1 && matches[0].score >= 0.70) {
          const ok = await applyEntry(matches[0].entry);
          if (ok && statusEl) statusEl.textContent = '';
          if (!ok && !manual) this.showImportView();
          return;
        }

        if (!manual) this.showImportView();
        if (statusEl) {
          statusEl.className = 'nsa-cal-status nsa-cal-success';
          statusEl.innerHTML = '<span>Matching class timetables found:</span> ' + matches.slice(0, 4).map((m, idx) =>
            `<button type="button" class="nsa-cal-copy-btn" data-remote-idx="${idx}" style="margin:4px 4px 0 0;">${this.escapeHtml(m.entry.title || m.entry.file_name)}</button>`
          ).join('');
          statusEl.querySelectorAll('[data-remote-idx]').forEach(btn => {
            btn.addEventListener('click', async () => {
              const idx = Number(btn.getAttribute('data-remote-idx'));
              const chosen = matches[idx];
              if (!chosen) return;
              btn.disabled = true;
              btn.textContent = 'Loading...';
              await applyEntry(chosen.entry);
            });
          });
        }
      } catch (_) {
        if (!manual) this.showImportView();
        if (statusEl) {
          statusEl.className = manual ? 'nsa-cal-status error' : 'nsa-cal-status';
          statusEl.textContent = manual ? 'Unable to reach GitHub Repo right now.' : '';
        }
      } finally {
        if (manual && checkBtn) {
          checkBtn.disabled = false;
          checkBtn.textContent = 'Find Online on GitHub';
        }
      }
    }

    async openCalendarModal(triggerEl = null) {
      const overlay = document.getElementById('nsa-calendar-overlay');
      const modalEl = document.getElementById('nsa-calendar-modal');
      const preview = document.getElementById('nsa-cal-prompt-preview');
      const input = document.getElementById('nsa-calendar-json-input');
      const statusEl = document.getElementById('nsa-calendar-status');
      if (!overlay || !modalEl) return;

      const anchorEl = triggerEl || document.getElementById('nsa-floating-trigger');
      this.lastCalendarTriggerEl = anchorEl || null;

      if (preview) {
        preview.textContent = this.getTimetablePrompt();
      }
      if (statusEl) {
        statusEl.className = 'nsa-cal-status';
        statusEl.textContent = '';
      }

      let saved = null;
      if (root.AttendanceStorage && typeof root.AttendanceStorage.getTimetable === 'function') {
        saved = await root.AttendanceStorage.getTimetable();
      }

      if (saved && saved.data) {
        if (input) input.value = JSON.stringify(saved.data, null, 2);
        this.showMisTimetable(saved.data);
      } else {
        this.showFindingOnlineView('Finding your timetable...');
        this.fetchMisTimetable(root.attendanceDetector ? root.attendanceDetector.records : [])
          .catch(() => null)
          .then(async data => {
            if (!data) return this.tryAutoFetchRemoteTimetable({ manual: false });
            await root.AttendanceStorage.saveTimetable(data);
            return this.showMisTimetable(data);
          });
      }

      if (!this._calHistoryPushed && window.history && typeof window.history.pushState === 'function') {
        this._calHistoryPushed = true;
        try { window.history.pushState({ nsaCalendarOpen: true }, ''); } catch (_) {}
      }
      this.zoomOpen(overlay, modalEl, anchorEl);
    }

    closeCalendarModal(fromPopState = false) {
      const hoverPop = document.getElementById('nsa-tt-hover-popover');
      if (hoverPop) hoverPop.classList.remove('visible');
      const overlay = document.getElementById('nsa-calendar-overlay');
      const modalEl = document.getElementById('nsa-calendar-modal');
      if (!overlay) return;

      if (!fromPopState && this._calHistoryPushed && window.history && typeof window.history.back === 'function') {
        this._calHistoryPushed = false;
        try { window.history.back(); } catch (_) {}
      } else {
        this._calHistoryPushed = false;
      }

      this.zoomClose(overlay, modalEl, this.lastCalendarTriggerEl);
    }

    openFloatingPopup() {
      const popup = document.getElementById('nsa-floating-popup');
      const overlay = document.getElementById('nsa-floating-overlay');
      if (popup && overlay) {
        popup.classList.add('nsa-open');
        overlay.classList.add('nsa-open');
        this.isFloatingPopupOpen = true;
        const target = root.attendanceCalculator ? root.attendanceCalculator.targetPercentage : 85;
        this.syncTargetUI(target);
        this.syncCourseFilterUI(this.floatingCourseFilter);
        requestAnimationFrame(() => this.syncCourseFilterUI(this.floatingCourseFilter));
        this.renderFloatingPopupContent();
      }
    }

    closeFloatingPopup() {
      const popup = document.getElementById('nsa-floating-popup');
      const overlay = document.getElementById('nsa-floating-overlay');
      const fConfigMenu = document.getElementById('nsa-fpopup-config-menu');
      const fFilterButtons = document.querySelectorAll('#nsaFloatingTypeFilter .nsa-batch-pill');
      fFilterButtons.forEach(btn => {
        btn.addEventListener('click', () => {
          this.floatingCourseFilter = btn.getAttribute('data-course-filter') || 'all';
          this.syncCourseFilterUI(this.floatingCourseFilter);
          this.renderFloatingPopupContent();
        });
      });

      const fConfigBtn = document.getElementById('nsa-fpopup-config-btn');
      if (fConfigMenu) fConfigMenu.classList.remove('open');
      if (fConfigBtn) fConfigBtn.setAttribute('aria-expanded', 'false');
      if (popup && overlay) {
        popup.classList.remove('nsa-open');
        overlay.classList.remove('nsa-open');
        this.isFloatingPopupOpen = false;
      }
    }

    toggleFloatingPopup() {
      if (this.isFloatingPopupOpen) {
        this.closeFloatingPopup();
      } else {
        this.openFloatingPopup();
      }
    }

    syncCourseFilterUI(filterVal) {
      const segContainer = document.getElementById('nsaFloatingTypeFilter');
      if (!segContainer) return;
      let activeBtn = null;
      segContainer.querySelectorAll('.nsa-batch-pill').forEach(btn => {
        if (btn.getAttribute('data-course-filter') === filterVal) {
          btn.classList.add('active');
          activeBtn = btn;
        } else {
          btn.classList.remove('active');
        }
      });
      const thumb = segContainer.querySelector('.nsa-seg-thumb');
      if (thumb && activeBtn && activeBtn.offsetWidth > 0) {
        thumb.style.width = `${activeBtn.offsetWidth}px`;
        thumb.style.transform = `translateX(${activeBtn.offsetLeft}px)`;
      }
    }

    syncTargetUI(target) {
      ['nsaFloatingTargetToggle', 'nsa-drawer-target-seg'].forEach(containerId => {
        const segContainer = document.getElementById(containerId);
        if (!segContainer) return;
        let activeBtn = null;
        segContainer.querySelectorAll('.nsa-batch-pill').forEach(btn => {
          if (Number(btn.getAttribute('data-target')) === target) {
            btn.classList.add('active');
            activeBtn = btn;
          } else {
            btn.classList.remove('active');
          }
        });
        const thumb = segContainer.querySelector('.nsa-seg-thumb');
        if (thumb && activeBtn && activeBtn.offsetWidth > 0) {
          thumb.style.width = `${activeBtn.offsetWidth}px`;
          thumb.style.transform = `translateX(${activeBtn.offsetLeft}px)`;
        }
      });
    }

    renderFloatingPopupContent() {
      const list = document.getElementById('nsaFloatingCourseList');
      const countBadge = document.getElementById('nsaFloatingCourseCount');
      if (!list) return;

      const records = root.attendanceDetector ? root.attendanceDetector.records : [];
      if (!records || records.length === 0) {
        list.innerHTML = `
          <div class="nsa-loading">
            No courses detected yet.<br>
            <span style="font-size:11px; color:#64748b; margin-top:4px; display:inline-block;">
              Please ensure attendance report has loaded.
            </span>
          </div>
        `;
        if (countBadge) countBadge.textContent = '0 courses';
        return;
      }

      const filter = this.floatingCourseFilter || 'all';
      const filteredRecords = records.filter(rec => {
        if (filter === 'lecture') return rec.loadType !== 'Practical';
        if (filter === 'lab') return rec.loadType === 'Practical';
        return true;
      });

      const unitWord = filter === 'lecture' ? 'lecture' : (filter === 'lab' ? 'lab' : 'course');
      if (countBadge) countBadge.textContent = `${filteredRecords.length} ${unitWord}${filteredRecords.length === 1 ? '' : 's'}`;

      const target = root.attendanceCalculator ? root.attendanceCalculator.targetPercentage : 85;
      const calc = root.AttendanceCalculations;

      if (filteredRecords.length === 0) {
        list.innerHTML = `<div class="nsa-loading">No ${filter === 'all' ? 'courses' : unitWord + 's'} found.</div>`;
        return;
      }

      let html = '';
      filteredRecords.forEach(rec => {
        const p = Number(rec.present) || 0;
        const t = Number(rec.total) || 0;
        const pct = calc ? calc.calculatePercentage(p, t) : Math.round((p / (t || 1)) * 100);
        const isBelow = pct < target;
        const safeLeaves = calc ? calc.calculateSafeBunks(p, t, target) : 0;
        const needClasses = calc ? calc.calculateRequiredClasses(p, t, target) : 0;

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

        const typeBadge = rec.loadType === 'Practical' ? 'nsa-type-prac' : 'nsa-type-lec';
        const details = (this.courseDetails || {})[rec.id];
        let staleTagHtml = '';
        if (root.TimetableUtils && typeof root.TimetableUtils.computeCoursePendingStats === 'function') {
          const lookup = root.TimetableUtils.buildSessionLookup(records, this.courseDetails || {}, new Date());
          const pending = root.TimetableUtils.computeCoursePendingStats(rec, details, this.timetableData, this.selectedBatch, lookup, new Date());
          if (pending) {
            staleTagHtml = `
              <span class="nsa-card-badge nsa-badge-warning" style="margin-top: 3px;" title="${this.escapeHtml(pending.longMessage)}">
                <span class="nsa-dot nsa-dot-warning"></span>${this.escapeHtml(pending.shortLabel)}
              </span>
            `;
          }
        }

        html += `
          <div class="nsa-card" data-fsubject-id="${rec.id || ''}" title="Click to view detailed leave simulator for ${rec.courseName}">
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
              <span class="nsa-card-pct" style="color: ${isBelow ? '#dc2626' : '#059669'};">
                ${pct}%
              </span>
              ${statusTagHtml}
              ${staleTagHtml}
            </div>
          </div>
        `;
      });

      list.innerHTML = html;

      // Clicking any course card opens the deep-dive drawer for that course
      const cards = list.querySelectorAll('.nsa-card');
      cards.forEach(card => {
        card.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const subjectId = card.getAttribute('data-fsubject-id');
          this.closeFloatingPopup();
          this.openDrawer(subjectId);
        });
      });
    }

    handleDataUpdated(records) {
      if (records && records.length > 0) this.autoLoadMisTimetable(records);
      this.injectInlineTableButtons(records);
      this.updateSubjectDropdown(records);
      if (this.isFloatingPopupOpen) {
        this.renderFloatingPopupContent();
      }
      if (!this.hasAutoSyncedDetails && records && records.length > 0 && root.attendanceDetector && typeof root.attendanceDetector.syncAllCourseDetails === 'function') {
        const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
        const needsSync = records.some(r => {
          const d = (this.courseDetails || {})[r.id];
          if (!d || !d.latestSessionTimestamp || !d.syncedAt || !Array.isArray(d.sessions)) return true;
          const syncedTime = new Date(d.syncedAt).getTime();
          return isNaN(syncedTime) || (Date.now() - syncedTime) > SIX_HOURS_MS;
        });
        if (needsSync) {
          this.hasAutoSyncedDetails = true;
          root.attendanceDetector.syncAllCourseDetails();
        }
      }
      // ONLY re-render drawer if drawer is open AND not yet rendered
      if (this.isDrawerOpen && !this.drawerRenderedOnce) {
        this.drawerRenderedOnce = true;
        this.renderDrawerContent();
        const content = document.getElementById('nsa-drawer-content');
        if (content) {
          content.scrollTop = 0;
        }
      }
    }

    injectInlineTableButtonsQuietly(records) {
      this.injectInlineTableButtons(records);
      this.updateSubjectDropdown(records);
    }

    updateSubjectDropdown(records) {
      const select = document.getElementById('nsa-subject-select');
      if (!select) return;

      select.innerHTML = records.map(r => `
        <option value="${r.id}" ${r.id === this.selectedSubjectId ? 'selected' : ''}>
          ${r.courseName} (${r.loadType})
        </option>
      `).join('');
    }

    updateSimulatorDOM(rec, target, calc) {
      const sim = this.simState[rec.id] || { miss: 0, attend: 0 };
      const p = Number(rec.present) || 0;
      const t = Number(rec.total) || 0;
      const basePct = calc.calculatePercentage(p, t);
      const simP = p + sim.attend;
      const simT = t + sim.attend + sim.miss;
      const simPct = calc.calculatePercentage(simP, simT);
      const simDiff = Math.round((simPct - basePct) * 100) / 100;
      const isSimBelow = simPct < target;

      const missVal = document.getElementById('nsa-sim-miss-val');
      const attVal = document.getElementById('nsa-sim-att-val');
      const resPct = document.getElementById('nsa-sim-result-pct');
      const resSessions = document.getElementById('nsa-sim-result-sessions');
      const resDiff = document.getElementById('nsa-sim-result-diff');

      if (missVal) missVal.textContent = String(sim.miss);
      if (attVal) attVal.textContent = String(sim.attend);
      if (resPct) {
        resPct.textContent = `${simPct}%`;
        resPct.style.color = isSimBelow ? '#dc2626' : '#059669';
      }
      if (resSessions) resSessions.textContent = `(${simP}/${simT})`;
      if (resDiff) {
        resDiff.textContent = `${simDiff > 0 ? '+' : ''}${simDiff}%`;
        resDiff.style.color = simDiff >= 0 ? '#059669' : '#dc2626';
      }
    }

    injectInlineTableButtons(records) {
      records.forEach(rec => {
        if (!rec.rowElement) return;

        let btn = rec.rowElement.querySelector('.nsa-inline-btn');
        if (!btn) {
          const cells = Array.from(rec.rowElement.querySelectorAll('td'));
          if (!cells.length) return;

          const targetCell = cells[cells.length - 1];
          btn = document.createElement('button');
          btn.className = 'nsa-inline-btn';
          btn.type = 'button';
          targetCell.appendChild(btn);
        }

        btn.setAttribute('data-subject-id', rec.id);
        btn.innerHTML = `
          <svg class="nsa-svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>
          Info
        `;
        btn.title = `View leave calculations for ${rec.courseName} (${rec.loadType})`;
      });
    }

    renderDrawerContent() {
      const content = document.getElementById('nsa-drawer-content');
      const navBar = document.getElementById('nsa-subject-nav');
      const drawerSub = document.getElementById('nsa-drawer-sub');
      if (!content) return;

      const records = root.attendanceDetector ? root.attendanceDetector.records : [];
      if (!records || records.length === 0) {
        content.innerHTML = `
          <div style="text-align: center; padding: 40px; color: #64748b;">
            <div style="margin-bottom: 10px;">
              <svg class="nsa-svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#d97706" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>
            </div>
            <div style="font-weight: 700; color: #0f172a;">Attendance table not found</div>
            <div style="font-size: 12px; margin-top: 4px;">Make sure your attendance report has finished loading.</div>
          </div>
        `;
        return;
      }

      const target = root.attendanceCalculator ? root.attendanceCalculator.targetPercentage : 85;
      const calc = root.AttendanceCalculations;

      // Synchronize Target Chips UI
      document.querySelectorAll('.nsa-target-chip').forEach(c => {
        if (Number(c.getAttribute('data-target')) === target) c.classList.add('active');
        else c.classList.remove('active');
      });

      // Default selected subject with robust case-insensitive lookup
      if (!this.selectedSubjectId || !records.find(r => r.id === this.selectedSubjectId)) {
        const found = records.find(r => r.id.toLowerCase() === (this.selectedSubjectId || '').toLowerCase());
        this.selectedSubjectId = found ? found.id : (records[0] ? records[0].id : null);
      }

      this.updateSubjectDropdown(records);

      if (navBar) navBar.style.display = 'flex';
      if (drawerSub) drawerSub.textContent = 'Single Course Detailed Report';

      const rec = records.find(r => r.id === this.selectedSubjectId) || records[0];
        const p = Number(rec.present) || 0;
        const t = Number(rec.total) || 0;
        const currentPct = calc.calculatePercentage(p, t);
        const isBelow = currentPct < target;
        const safeLeaves = calc.calculateSafeBunks(p, t, target);
        const needClasses = calc.calculateRequiredClasses(p, t, target);

        // Simulation state for this course
        const sim = this.simState[rec.id] || { miss: 0, attend: 0 };
        const simP = p + sim.attend;
        const simT = t + sim.attend + sim.miss;
        const simPct = calc.calculatePercentage(simP, simT);
        const simDiff = Math.round((simPct - currentPct) * 100) / 100;
        const isSimBelow = simPct < target;

        // Leave scenarios
        const leaveScenarios = [1, 2, 3, 4].map(leaves => {
          const newPct = calc.calculatePercentage(p, t + leaves);
          const diff = Math.round((newPct - currentPct) * 100) / 100;
          return { leaves, newPct, diff, isSafe: newPct >= target };
        });

        // Attendance scenarios
        const attendScenarios = [1, 2, 3, 5].map(att => {
          const newPct = calc.calculatePercentage(p + att, t + att);
          const diff = Math.round((newPct - currentPct) * 100) / 100;
          return { att, newPct, diff, isSafe: newPct >= target };
        });

        const typeClass = rec.loadType === 'Practical' ? 'nsa-type-practical' : 'nsa-type-lecture';
        const details = (this.courseDetails || {})[rec.id];
        let drawerStaleWarningHtml = '';
        if (root.TimetableUtils && typeof root.TimetableUtils.computeCoursePendingStats === 'function') {
          const allRecs = root.attendanceDetector ? root.attendanceDetector.records : [rec];
          const lookup = root.TimetableUtils.buildSessionLookup(allRecs, this.courseDetails || {}, new Date());
          const pending = root.TimetableUtils.computeCoursePendingStats(rec, details, this.timetableData, this.selectedBatch, lookup, new Date());
          if (pending) {
            drawerStaleWarningHtml = `
              <div class="nsa-stale-warning-note">
                <span class="nsa-dot nsa-dot-warning"></span>
                <span><strong>Note:</strong> ${this.escapeHtml(pending.longMessage)}</span>
              </div>
            `;
          }
        }

        const selectOptionsHtml = records.map(r => `
          <option value="${this.escapeHtml(r.id)}" ${r.id === this.selectedSubjectId ? 'selected' : ''}>
            ${this.escapeHtml(r.courseName)} (${this.escapeHtml(r.loadType)})
          </option>
        `).join('');

        content.innerHTML = `
          <div class="nsa-single-view">
            <!-- 1. Merged Subject Selector + Course Summary Card -->
            <div class="nsa-single-card nsa-merged-hero-card">
              <div class="nsa-merged-nav-row">
                <button type="button" class="nsa-nav-btn nsa-merged-nav-btn" id="nsa-btn-prev" title="Previous Subject" aria-label="Previous Subject">
                  <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>
                </button>
                <select class="nsa-subject-select nsa-merged-select" id="nsa-subject-select" aria-label="Select Course">
                  ${selectOptionsHtml}
                </select>
                <button type="button" class="nsa-nav-btn nsa-merged-nav-btn" id="nsa-btn-next" title="Next Subject" aria-label="Next Subject">
                  <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>
                </button>
              </div>
              <div class="nsa-merged-stats-row">
                <div class="nsa-merged-meta-left">
                  <span class="nsa-type-pill ${typeClass}">${rec.loadType}</span>
                  <span class="nsa-single-sessions">${p} Present / ${t} Total</span>
                </div>
                <div class="nsa-single-pct nsa-merged-pct" style="color: ${isBelow ? '#dc2626' : '#059669'};">
                  ${currentPct}%
                </div>
              </div>

              <!-- Visual Progress Bar vs Target -->
              <div class="nsa-track nsa-merged-track">
                <div class="nsa-fill" style="width: ${Math.min(100, currentPct)}%; background: ${isBelow ? '#dc2626' : '#059669'};"></div>
              </div>
              <div style="display:flex; justify-content:space-between; font-size:10.5px; color:#64748b; margin-top:2px;">
                <span>0%</span>
                <span style="font-weight:700; color: ${isBelow ? '#dc2626' : '#2563eb'};">Target: ${target}%</span>
                <span>100%</span>
              </div>
            </div>

            <!-- 2. The Main Answer: Safe Leave Status Banner -->
            <div class="nsa-leave-hero ${isBelow ? 'nsa-badge-danger' : 'nsa-badge-safe'}">
              <div class="nsa-leave-hero-title">
                ${isBelow ? `<span class="nsa-dot nsa-dot-danger"></span>Deficit: Attend ${needClasses} More Classes` : (safeLeaves > 0 ? `<span class="nsa-dot nsa-dot-safe"></span>${safeLeaves} Leaves Allowed` : `<span class="nsa-dot nsa-dot-warning"></span>0 Leaves Allowed (Attend All)`)}
              </div>
              <div class="nsa-leave-hero-desc">
                ${isBelow ? `
                  Your attendance is below the ${target}% threshold. You need to attend the next <strong>${needClasses} consecutive lectures</strong> to get back to ${target}%.
                ` : (safeLeaves > 0 ? `
                  You can safely miss up to <strong>${safeLeaves} upcoming classes</strong> and your attendance will stay at or above ${target}%.
                ` : `
                  You are exactly on the ${target}% boundary. Any missed class will push you below target.
                `)}
              </div>
              ${drawerStaleWarningHtml}
            </div>

            <!-- 3. What Happens If You Take Leaves? (Detailed Grid) -->
            <div class="nsa-section-card">
              <div class="nsa-section-head">
                <span class="nsa-section-label">
                  <svg class="nsa-svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#dc2626" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 18 13.5 8.5 8.5 13.5 1 6"></polyline><polyline points="17 18 23 18 23 12"></polyline></svg>
                  If You Take Leaves (Scenario Analysis)
                </span>
              </div>
              <div class="nsa-scenario-grid">
                ${leaveScenarios.map(sc => `
                  <div class="nsa-scenario-item">
                    <span class="nsa-scenario-title">Take ${sc.leaves} Leave${sc.leaves > 1 ? 's' : ''}</span>
                    <div class="nsa-scenario-value-row">
                      <span class="nsa-scenario-pct" style="color: ${sc.isSafe ? '#059669' : '#dc2626'};">${sc.newPct}%</span>
                      <span class="nsa-scenario-diff" style="color: #dc2626;">${sc.diff}%</span>
                    </div>
                  </div>
                `).join('')}
              </div>
            </div>

            <!-- 4. What Happens If You Attend Classes? -->
            <div class="nsa-section-card">
              <div class="nsa-section-head">
                <span class="nsa-section-label">
                  <svg class="nsa-svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#059669" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"></polyline><polyline points="17 6 23 6 23 12"></polyline></svg>
                  If You Attend Classes (Catch-Up Analysis)
                </span>
              </div>
              <div class="nsa-scenario-grid">
                ${attendScenarios.map(sc => `
                  <div class="nsa-scenario-item">
                    <span class="nsa-scenario-title">Attend +${sc.att} Class${sc.att > 1 ? 'es' : ''}</span>
                    <div class="nsa-scenario-value-row">
                      <span class="nsa-scenario-pct" style="color: ${sc.isSafe ? '#059669' : '#dc2626'};">${sc.newPct}%</span>
                      <span class="nsa-scenario-diff" style="color: #059669;">+${sc.diff}%</span>
                    </div>
                  </div>
                `).join('')}
              </div>
            </div>

            <!-- 5. Interactive Custom Leave & Attendance Simulator -->
            <div class="nsa-section-card">
              <div class="nsa-section-head">
                <span class="nsa-section-label">
                  <svg class="nsa-svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#2563eb" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="2"></rect><line x1="8" y1="6" x2="16" y2="6"></line><line x1="8" y1="10" x2="16" y2="10"></line><line x1="8" y1="14" x2="12" y2="14"></line><line x1="8" y1="18" x2="10" y2="18"></line></svg>
                  Custom Leave Simulator (What-If Calculator)
                </span>
              </div>
              <div class="nsa-single-sim-box">
                <div class="nsa-sim-stepper-row">
                  <span class="nsa-sim-stepper-label">Miss Classes (Leaves):</span>
                  <div class="nsa-stepper-ctrl">
                    <button type="button" class="nsa-stepper-btn" data-act="sim-miss-dec" title="Decrease Leaves">-</button>
                    <span class="nsa-stepper-val" id="nsa-sim-miss-val">${sim.miss}</span>
                    <button type="button" class="nsa-stepper-btn" data-act="sim-miss-inc" title="Increase Leaves">+</button>
                  </div>
                </div>

                <div class="nsa-sim-stepper-row">
                  <span class="nsa-sim-stepper-label">Attend Extra Classes:</span>
                  <div class="nsa-stepper-ctrl">
                    <button type="button" class="nsa-stepper-btn" data-act="sim-att-dec" title="Decrease Attended">-</button>
                    <span class="nsa-stepper-val" id="nsa-sim-att-val">${sim.attend}</span>
                    <button type="button" class="nsa-stepper-btn" data-act="sim-att-inc" title="Increase Attended">+</button>
                  </div>
                </div>

                <div class="nsa-sim-result-row">
                  <span class="nsa-sim-result-text">
                    Projected: <strong id="nsa-sim-result-pct" style="color: ${isSimBelow ? '#dc2626' : '#059669'}; font-size: 15px;">${simPct}%</strong> <span id="nsa-sim-result-sessions">(${simP}/${simT})</span>
                  </span>
                  <span id="nsa-sim-result-diff" style="font-weight: 700; font-size: 12px; color: ${simDiff >= 0 ? '#059669' : '#dc2626'};">
                    ${simDiff > 0 ? '+' : ''}${simDiff}%
                  </span>
                </div>
              </div>
            </div>
          </div>
        `;
    }

    bindMessageListeners() {
      if (!this._popStateBound) {
        this._popStateBound = true;
        window.addEventListener('popstate', () => {
          if (this._marksHistoryPushed) {
            this.closeMarksPopup(true);
            return;
          }
          const calOverlay = document.getElementById('nsa-calendar-overlay');
          if (calOverlay && calOverlay.classList.contains('open')) {
            this._calHistoryPushed = false;
            this.closeCalendarModal(true);
            return;
          }
          const drawerEl = document.getElementById('nsa-drawer');
          if (drawerEl && drawerEl.classList.contains('nsa-open')) {
            this._drawerHistoryPushed = false;
            this.closeDrawer(true);
          }
        });
      }

      window.addEventListener('nsa-android-action', (ev) => {
        const action = ev && ev.detail && ev.detail.action;
        if (action === 'OPEN_CALENDAR_MODAL') {
          this.closeFloatingPopup();
          this.openCalendarModal();
        } else if (action === 'OPEN_DRAWER') {
          this.openDrawer(this.selectedSubjectId);
        }
      });

      if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.onMessage) return;

      chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
        if (request.action === 'GET_ATTENDANCE_DATA') {
          const records = root.attendanceDetector ? root.attendanceDetector.extractAttendance() : [];
          const target = root.attendanceCalculator ? root.attendanceCalculator.targetPercentage : 85;
          const analysis = root.attendanceCalculator ? root.attendanceCalculator.analyzeAll(records, target) : null;

          sendResponse({
            success: true,
            isAttendancePage: true,
            url: window.location.href,
            records: records,
            analysis: analysis
          });
          return true;
        }

        if (request.action === 'OPEN_DRAWER') {
          if (request.focusSubjectId) {
            this.selectedSubjectId = request.focusSubjectId;
            this.viewMode = 'single';
          }
          this.openDrawer(this.selectedSubjectId);
          sendResponse({ success: true });
          return true;
        }

        if (request.action === 'OPEN_CALENDAR_MODAL') {
          this.closeFloatingPopup();
          this.openCalendarModal();
          sendResponse({ success: true });
          return true;
        }

        if (request.action === 'SET_TARGET') {
          if (root.attendanceCalculator) {
            root.attendanceCalculator.setTargetPercentage(request.target);
            this.renderDrawerContent();
          }
          sendResponse({ success: true, target: request.target });
          return true;
        }

        if (request.action === 'SYNC_ALL_DETAILS') {
          if (!root.attendanceDetector || typeof root.attendanceDetector.syncAllCourseDetails !== 'function') {
            sendResponse({ success: false, message: 'Detector not ready' });
            return true;
          }
          root.attendanceDetector.syncAllCourseDetails()
            .then(result => sendResponse(result))
            .catch(err => sendResponse({ success: false, message: err && err.message ? err.message : 'Sync failed' }));
          return true;
        }
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => new PageIntegration());
  } else {
    new PageIntegration();
  }
})(typeof self !== 'undefined' ? self : this);

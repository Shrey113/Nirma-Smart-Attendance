/**
 * Nirma Smart Attendance - Robust Attendance Detector
 * Parses Nirma University MIS attendance tables with sorting headers, nested structures, and dynamic updates.
 */
(function (root) {
  'use strict';

  if (root.__nsa_attendance_detector_initialized) {
    return;
  }
  root.__nsa_attendance_detector_initialized = true;

  class AttendanceDetector {
    constructor() {
      this.records = [];
      this.accumulatedRecords = new Map();
      this.rowPostbacks = new Map();
      this.isSyncingDetails = false;
      this.hasAutoExpandedLength = false;
      this.observers = [];
      this.onDataDetectedCallbacks = [];
      this.lastDataSignature = '';
      this.hasExtractedOnce = false;
      this.pendingDetailsCourseId = null;
      try {
        this.pendingDetailsCourseId = sessionStorage.getItem('nsa_pending_details_id') || null;
      } catch (e) {}
      console.log('[NSA] AttendanceDetector initialized on:', window.location.href);
    }

    /**
     * Automatically switch the table "Show: 10" dropdown to 50 or 100 on desktop & mobile
     * so that all courses (e.g. 12+ courses) are rendered on a single page immediately.
     */
    autoExpandTableLength() {
      if (this.hasAutoExpandedLength) return false;

      try {
        const candidates = document.querySelectorAll('select[name*="length"], select[id*="length"], .dataTables_length select, select');
        for (let i = 0; i < candidates.length; i++) {
          const sel = candidates[i];
          const options = Array.from(sel.options).map(o => String(o.value || o.textContent).trim());
          const has10 = options.includes('10');
          const hasBig = options.some(v => v === '50' || v === '100' || v === '25' || v === '-1');

          if (has10 && hasBig) {
            const targetVal = options.includes('100') ? '100' :
                              (options.includes('50') ? '50' :
                              (options.includes('-1') ? '-1' :
                              (options.includes('25') ? '25' : null)));

            if (targetVal && sel.value !== targetVal) {
              console.log(`[NSA] Auto-expanding table length from ${sel.value} to ${targetVal}`);
              this.hasAutoExpandedLength = true;
              sel.value = targetVal;
              sel.dispatchEvent(new Event('change', { bubbles: true }));
              return true;
            }
          }
        }
      } catch (err) {
        console.warn('[NSA] Error auto-expanding table length:', err);
      }
      return false;
    }

    onDataDetected(callback) {
      if (typeof callback === 'function') {
        this.onDataDetectedCallbacks.push(callback);
      }
    }

    notifySubscribers(data) {
      this.onDataDetectedCallbacks.forEach(cb => {
        try { cb(data); } catch (e) { console.error('[NSA] Subscriber error:', e); }
      });
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('nsa-attendance-updated', { detail: data }));
      }
    }

    /**
     * Check if current frame/page qualifies as an attendance view
     */
    isAttendancePage() {
      const url = window.location.href.toLowerCase();
      if (url.includes('studentattendancereport.aspx') || url.includes('attendancereport')) {
        return true;
      }
      // Or check if the DOM contains "Present Sessions" header
      const bodyText = (document.body ? document.body.innerText : '').toLowerCase();
      return bodyText.includes('present session') || (bodyText.includes('present') && bodyText.includes('absent'));
    }

    /**
     * Clean header text by stripping sort indicators (↕, ▲, ▼, etc.), newlines, and excess spaces
     */
    normalizeHeader(text) {
      if (!text) return '';
      return text
        .replace(/[↕▲▼↑↓\n\r\t]/g, ' ')
        .replace(/[^\w\s%]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
    }

    cleanCell(str) {
      if (!str) return '';
      return str.replace(/\s+/g, ' ').replace(/[\n\r\t]/g, ' ').trim();
    }

    extractInt(str) {
      if (!str) return 0;
      const match = String(str).match(/\d+/);
      return match ? parseInt(match[0], 10) : 0;
    }

    extractFloat(str) {
      if (!str) return 0;
      const match = String(str).match(/\d+(\.\d+)?/);
      return match ? parseFloat(match[0]) : 0;
    }

    parseLoadType(text) {
      const lower = String(text || '').toLowerCase();
      if (lower.includes('prac') || lower === 'p' || lower.includes('lab')) return 'Practical';
      if (lower.includes('tut') || lower === 't') return 'Tutorial';
      return 'Lecture';
    }

    /**
     * Check if a table contains attendance columns
     */
    looksLikeAttendanceTable(table) {
      const text = this.normalizeHeader(table.textContent);
      const hasPresent = text.includes('present') || text.includes('attended');
      const hasAbsent = text.includes('absent');
      const hasSessions = text.includes('session');
      return (hasPresent && hasAbsent) || (hasPresent && hasSessions);
    }

    /**
     * Locate all attendance candidate tables
     */
    findAttendanceTables() {
      const tables = Array.from(document.querySelectorAll('table'));
      return tables.filter(tbl => this.looksLikeAttendanceTable(tbl));
    }

    /**
     * Parse column mapping by inspecting header rows (<thead> or top <tr>s)
     */
    mapHeaderColumns(table) {
      const colMap = {
        courseCode: -1,
        courseName: -1,
        courseShortName: -1,
        loadType: -1,
        present: -1,
        absent: -1,
        total: -1,
        percentage: -1,
        detailsAction: -1
      };

      const rows = Array.from(table.querySelectorAll('tr'));
      if (!rows.length) return colMap;

      // Scan up to the first 4 rows for headers (handles multi-header tables)
      for (let r = 0; r < Math.min(4, rows.length); r++) {
        const cells = Array.from(rows[r].querySelectorAll('th, td'));
        cells.forEach((cell, idx) => {
          const txt = this.normalizeHeader(cell.textContent);
          if (!txt) return;

          // Present column
          if (colMap.present === -1 && (txt.includes('present session') || txt === 'present' || txt === 'p' || txt.includes('attended') || txt.includes('total present'))) {
            colMap.present = idx;
          }
          // Absent column
          else if (colMap.absent === -1 && (txt.includes('absent session') || txt === 'absent' || txt === 'a' || txt.includes('total absent'))) {
            colMap.absent = idx;
          }
          // Total column
          else if (colMap.total === -1 && (txt.includes('total session') || txt.includes('conducted') || (txt.includes('total') && !txt.includes('present') && !txt.includes('absent')))) {
            colMap.total = idx;
          }
          // Percentage column
          else if (colMap.percentage === -1 && (txt.includes('percentage') || txt.includes('percent') || txt.includes('%'))) {
            colMap.percentage = idx;
          }
          // Load Type / Component column
          else if (colMap.loadType === -1 && (txt.includes('component') || txt.includes('load type') || txt === 'type' || txt.includes('scheme'))) {
            colMap.loadType = idx;
          }
          // Course Code
          else if (colMap.courseCode === -1 && (txt.includes('course code') || txt.includes('subject code') || txt === 'code')) {
            colMap.courseCode = idx;
          }
          // Course Short Name
          else if (colMap.courseShortName === -1 && (txt.includes('short name') || txt.includes('short_name') || txt === 'short' || txt.includes('abbr'))) {
            colMap.courseShortName = idx;
          }
          // Course Name
          else if (colMap.courseName === -1 && (txt.includes('course name') || txt.includes('subject name') || txt.includes('course title') || txt === 'course' || txt === 'subject' || txt === 'paper')) {
            colMap.courseName = idx;
          }
          // Details / Action
          else if (colMap.detailsAction === -1 && (txt.includes('detail') || txt.includes('action') || txt.includes('view'))) {
            colMap.detailsAction = idx;
          }
        });
      }

      console.log('[NSA] Mapped columns:', colMap);
      return colMap;
    }

    /**
     * Primary extraction logic
     */
    extractAttendance() {
      if (!this.isAttendancePage()) {
        console.log('[NSA] Not on attendance page; skipping extraction.');
        return [];
      }

      const tables = this.findAttendanceTables();
      console.log(`[NSA] Found ${tables.length} potential attendance tables.`);

      const detected = [];
      const seenKeys = new Set();

      tables.forEach((table, tableIndex) => {
        const colMap = this.mapHeaderColumns(table);
        const rows = Array.from(table.querySelectorAll('tr'));

        rows.forEach((row, rowIndex) => {
          const cells = Array.from(row.querySelectorAll('td'));
          if (cells.length < 3) return; // Skip headers or sub-rows

          // Extract Present & Absent
          let present = 0;
          let absent = 0;
          let total = 0;

          if (colMap.present !== -1 && cells[colMap.present]) {
            present = this.extractInt(cells[colMap.present].textContent);
          }
          if (colMap.absent !== -1 && cells[colMap.absent]) {
            absent = this.extractInt(cells[colMap.absent].textContent);
          }
          if (colMap.total !== -1 && cells[colMap.total]) {
            total = this.extractInt(cells[colMap.total].textContent);
          }

          // If header mapping couldn't find present/absent, infer from row numbers
          if (colMap.present === -1 || colMap.absent === -1) {
            // Find numeric cells
            const numCells = [];
            cells.forEach((c, idx) => {
              const val = this.extractInt(c.textContent);
              if (/^\s*\d+\s*$/.test(c.textContent.trim())) {
                numCells.push({ idx, val });
              }
            });

            // If we have at least 2 integer cells (Present, Absent)
            if (numCells.length >= 2) {
              // Usually the last two integers before any % cell
              present = numCells[numCells.length - 2].val;
              absent = numCells[numCells.length - 1].val;
            }
          }

          // Calculate Total if absent/omitted (Nirma MIS usually omits total sessions)
          if (total === 0 || total < present) {
            total = present + absent;
          }

          // Must have at least 1 session to be a valid course row
          if (total <= 0 && present <= 0 && absent <= 0) {
            return;
          }

          // Extract Course Code, Short Name, and Course Name
          let courseCode = '';
          let courseName = '';
          let courseShortName = '';
          let loadTypeRaw = '';

          if (colMap.courseCode !== -1 && cells[colMap.courseCode]) {
            courseCode = this.cleanCell(cells[colMap.courseCode].textContent);
          }
          if (colMap.courseShortName !== -1 && cells[colMap.courseShortName]) {
            courseShortName = this.cleanCell(cells[colMap.courseShortName].textContent);
          }
          if (colMap.courseName !== -1 && cells[colMap.courseName]) {
            courseName = this.cleanCell(cells[colMap.courseName].textContent);
          }
          if (colMap.loadType !== -1 && cells[colMap.loadType]) {
            loadTypeRaw = this.cleanCell(cells[colMap.loadType].textContent);
          }

          // Direct cell scanning fallback to guarantee Course Code and Name regardless of header names
          if (!courseCode || !courseName || !loadTypeRaw) {
            cells.forEach(cell => {
              const txt = this.cleanCell(cell.textContent);
              if (!txt) return;

              // Match standard university course codes (e.g. 2CS401, 2IT502, CE301, MA101, HS101)
              if (!courseCode && /\b[0-9A-Za-z]{2,4}[0-9]{3,4}[A-Za-z]?\b/.test(txt) && !/^\d+$/.test(txt)) {
                courseCode = txt;
              }
              // Match component / load type
              if (!loadTypeRaw) {
                const low = txt.toLowerCase();
                if (low.includes('practical') || low.includes('lab') || low === 'p') loadTypeRaw = 'Practical';
                else if (low.includes('tutorial') || low === 't') loadTypeRaw = 'Tutorial';
                else if (low.includes('lecture') || low.includes('theory') || low === 'l') loadTypeRaw = 'Lecture';
              }
              // Match descriptive course name
              if (!courseName && /[a-zA-Z]{4,}/.test(txt) && !txt.includes('Info') && !txt.includes('Leaves')) {
                const low = txt.toLowerCase();
                if (!['lecture', 'practical', 'tutorial', 'theory', 'lab', 'present', 'absent', 'view', 'action', 'detail', 'details'].includes(low)) {
                  courseName = txt;
                }
              }
            });
          }

          // Check if Load Type is embedded in course name (e.g. "Computer Networks (Practical)")
          const combined = (courseName + ' ' + (cells.map(c => c.textContent).join(' '))).toLowerCase();
          if (!loadTypeRaw) {
            if (combined.includes('practical') || combined.includes('lab') || combined.includes('(p)')) {
              loadTypeRaw = 'Practical';
            } else if (combined.includes('tutorial') || combined.includes('(t)')) {
              loadTypeRaw = 'Tutorial';
            } else {
              loadTypeRaw = 'Lecture';
            }
          }

          const loadType = this.parseLoadType(loadTypeRaw);
          // Sorting-invariant identifiers (never use rowIndex)
          const finalName = courseName || courseCode || `Course (${present}/${total})`;
          const finalCode = courseCode || (courseName ? courseName.slice(0, 8).trim() : `C_${present}_${absent}`);

          // Unique deduplication key keeping Lecture & Practical distinct
          const dedupeKey = `${finalCode.toLowerCase()}_${finalName.toLowerCase()}_${loadType}`;
          if (seenKeys.has(dedupeKey)) return;
          seenKeys.add(dedupeKey);

          // Calculate Percentage
          const calcEngine = root.AttendanceCalculations;
          const presentPercentage = calcEngine
            ? calcEngine.calculatePercentage(present, total)
            : Math.round((present / (total || 1)) * 10000) / 100;
          const absentPercentage = Math.round((100 - presentPercentage) * 100) / 100;

          // Generate stable semantic ID invariant to table sorting, filtering, and reordering
          const stableId = 'course_' + (finalCode + '_' + loadType).toLowerCase().replace(/[^a-z0-9]/g, '_');
          row.dataset.nsaSubjectId = stableId;

          const postback = this.extractPostbackFromRow(row);
          if (postback) {
            this.rowPostbacks.set(stableId, postback);
          }

          const record = {
            id: stableId,
            courseCode: finalCode,
            courseName: finalName,
            courseShortName: courseShortName || finalCode.toUpperCase(),
            loadType: loadType,
            present: present,
            absent: absent,
            total: total,
            presentPercentage: presentPercentage,
            absentPercentage: absentPercentage,
            tableIndex: tableIndex,
            rowIndex: rowIndex,
            rowElement: row
          };

          detected.push(record);
        });
      });

      // Automatically expand "Show: 10" dropdown to show all courses on desktop & mobile
      if (!this.hasAutoExpandedLength) {
        this.autoExpandTableLength();
      }

      // If we are on the "Details" sub-view (Session Date / Is Present ?), parse and save it
      if (detected.length === 0) {
        this.extractDetails();
      }

      // Accumulate across paginated pages (merging by stable ID so courses on page 2+ are never lost)
      detected.forEach(r => {
        this.accumulatedRecords.set(r.id, r);
      });
      const allRecords = Array.from(this.accumulatedRecords.values());

      console.log(`[NSA] Extracted ${detected.length} courses on current page (accumulated total: ${allRecords.length}):`, allRecords);
      this.records = allRecords;

      const dataSignature = allRecords.map(r => `${r.id}:${r.present}:${r.absent}:${r.total}`).join('|');
      const hasDataChanged = dataSignature !== this.lastDataSignature;

      // Only notify subscribers and persist if data actually changed or initial extraction
      if (hasDataChanged || !this.hasExtractedOnce) {
        this.lastDataSignature = dataSignature;
        this.hasExtractedOnce = true;

        // Save accumulated courses to chrome.storage
        if (root.AttendanceStorage && allRecords.length > 0) {
          root.AttendanceStorage.saveAttendanceData(allRecords.map(r => {
            const { rowElement, ...clean } = r;
            return clean;
          }));
        }

        this.notifySubscribers(allRecords);
      } else {
        // Attendance numbers are identical: only quiet row button updates on visible rows, NEVER re-render drawer
        if (root.pageIntegration && typeof root.pageIntegration.injectInlineTableButtonsQuietly === 'function') {
          root.pageIntegration.injectInlineTableButtonsQuietly(detected);
        }
      }
      return allRecords;
    }

    startObserving() {
      // Immediate extraction & auto-expansion
      this.autoExpandTableLength();
      this.extractAttendance();
      this.syncServerTime();

      // 1. Observer for dynamic table changes, sorting, and ASP.NET postbacks
      const targetNode = document.body || document.documentElement;
      if (targetNode) {
        let timer = null;
        const observer = new MutationObserver((mutations) => {
          // STRICT FILTER: Ignore any mutation inside our extension wrapper or on our buttons!
          let hasExternalMutation = false;
          for (let i = 0; i < mutations.length; i++) {
            const m = mutations[i];
            const t = m.target;
            if (!t) continue;
            // If target is inside #nsa-root-wrapper or has .nsa-inline-btn, ignore it
            const insideNSA = (t.id === 'nsa-root-wrapper') || 
                              (t.closest && t.closest('#nsa-root-wrapper')) ||
                              (t.classList && t.classList.contains('nsa-inline-btn')) ||
                              (t.closest && t.closest('.nsa-inline-btn'));
            if (!insideNSA) {
              hasExternalMutation = true;
              break;
            }
          }
          if (!hasExternalMutation) return;

          clearTimeout(timer);
          timer = setTimeout(() => {
            this.extractAttendance();
          }, 350);
        });

        observer.observe(targetNode, { childList: true, subtree: true });
        this.observers.push(observer);
      }

      // 2. Intercept table sort, pagination, and "Details" button clicks
      document.addEventListener('click', (e) => {
        const target = e.target;
        if (target && !target.closest('.nsa-inline-btn')) {
          const row = target.closest('tr');
          const clickable = target.closest('a, button, input[type="button"], input[type="submit"], span, div');
          const label = clickable ? (clickable.textContent || clickable.value || '').trim().toLowerCase() : '';
          if (row && label === 'details') {
            const btnInfo = row.querySelector('.nsa-inline-btn[data-subject-id]');
            const subjectId = row.dataset.nsaSubjectId || (btnInfo ? btnInfo.getAttribute('data-subject-id') : null);
            if (subjectId) {
              this.pendingDetailsCourseId = subjectId;
              try { sessionStorage.setItem('nsa_pending_details_id', subjectId); } catch (err) {}
              setTimeout(() => this.extractDetails(), 250);
              setTimeout(() => this.extractDetails(), 800);
            }
          }
        }

        const isHeaderOrSortOrPage = target.closest('th, thead, .sorting, [class*="sort"], a[href*="Sort"], a[href*="__doPostBack"], .paginate_button, .pagination, [class*="page"], a[data-dt-idx]');
        if (isHeaderOrSortOrPage) {
          setTimeout(() => this.extractAttendance(), 60);
          setTimeout(() => this.extractAttendance(), 200);
          setTimeout(() => this.extractAttendance(), 600);
        }
      }, true);

      // 3. ASP.NET AJAX PageRequestManager hook if present on Nirma WebForms portal
      try {
        if (typeof window.Sys !== 'undefined' && window.Sys.WebForms && window.Sys.WebForms.PageRequestManager) {
          const prm = window.Sys.WebForms.PageRequestManager.getInstance();
          prm.add_endRequest(() => {
            setTimeout(() => this.extractAttendance(), 100);
          });
        }
      } catch (e) {}
    }

    parseDMYDate(str) {
      const clean = String(str || '').trim();
      const m = clean.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})(?:\s+.*)?$/);
      if (m) {
        const day = parseInt(m[1], 10);
        const month = parseInt(m[2], 10) - 1;
        const year = parseInt(m[3], 10);
        const dt = new Date(year, month, day, 0, 0, 0, 0);
        return isNaN(dt.getTime()) ? null : dt;
      }
      const mMon = clean.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})(?:\s+.*)?$/);
      if (mMon) {
        const dt = new Date(`${mMon[1]} ${mMon[2]} ${mMon[3]} 00:00:00`);
        if (!isNaN(dt.getTime())) {
          return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate(), 0, 0, 0, 0);
        }
      }
      return null;
    }

    /**
     * Extract ASP.NET WebForms postback info from a row's "Details" button/link
     */
    extractPostbackFromRow(row) {
      if (!row) return null;
      const candidates = row.querySelectorAll('a, button, input[type="submit"], input[type="button"]');
      for (let i = 0; i < candidates.length; i++) {
        const el = candidates[i];
        if (el.classList && el.classList.contains('nsa-inline-btn')) continue;
        const label = (el.textContent || el.value || '').trim().toLowerCase();
        if (label !== 'details') continue;

        const href = el.getAttribute('href') || '';
        const onclick = el.getAttribute('onclick') || '';
        const combined = `${href} ${onclick}`;
        const pbMatch = combined.match(/__doPostBack\(\s*['"]([^'"]*)['"]\s*,\s*['"]([^'"]*)['"]\s*\)/);
        if (pbMatch) {
          return {
            type: 'dopostback',
            eventTarget: pbMatch[1],
            eventArgument: pbMatch[2]
          };
        }

        const name = el.getAttribute('name');
        if (name) {
          return {
            type: 'submit',
            name: name,
            value: el.value || el.textContent.trim() || 'Details'
          };
        }
      }
      return null;
    }

    /**
     * Parse "Session Date" / "Is Present ?" table from any Document (live DOM or fetched HTML)
     */
    parseDetailsFromDocument(doc) {
      if (!doc) return null;
      const tables = doc.querySelectorAll('table');
      for (let t = 0; t < tables.length; t++) {
        const table = tables[t];
        if (table.closest && table.closest('#nsa-root-wrapper')) continue;

        let headerRow = null;
        const thead = table.querySelector('thead');
        if (thead) {
          const rows = thead.querySelectorAll('tr');
          if (rows.length > 0) headerRow = rows[rows.length - 1];
        }
        if (!headerRow) {
          headerRow = table.querySelector('tr');
        }
        if (!headerRow) continue;

        const headers = Array.from(headerRow.querySelectorAll('th, td')).map(c => this.normalizeHeader(c.textContent));
        const dateIdx = headers.findIndex(h => h.includes('session date') || h === 'date');
        const presentIdx = headers.findIndex(h => h.includes('is present') || h.includes('present'));
        const timeIdx = headers.findIndex(h => h.includes('time') || h.includes('slot') || h.includes('period'));
        const topicIdx = headers.findIndex(h => h.includes('topic') || h.includes('remark') || h.includes('description'));

        if (dateIdx === -1 || presentIdx === -1) continue;

        const tbody = table.querySelector('tbody');
        const bodyRows = tbody ? Array.from(tbody.querySelectorAll('tr')) : Array.from(table.querySelectorAll('tr')).slice(1);

        let latestDate = null;
        let latestDateStr = '';
        let sessionCount = 0;
        const sessions = [];

        bodyRows.forEach(row => {
          const cells = row.querySelectorAll('td');
          if (!cells || cells.length <= Math.max(dateIdx, presentIdx)) return;

          const dateStr = this.cleanCell(cells[dateIdx].textContent);
          const parsed = this.parseDMYDate(dateStr);
          if (!parsed) return;

          const presentRaw = this.cleanCell(cells[presentIdx].textContent).toLowerCase();
          const isPresent = /^(yes|y|present|p|true|1|✓|✔)$/i.test(presentRaw)
            || (presentRaw.includes('present') && !presentRaw.includes('absent') && !presentRaw.includes('not'))
            || presentRaw.includes('yes');

          const timeSlot = (timeIdx !== -1 && cells[timeIdx]) ? this.cleanCell(cells[timeIdx].textContent) : '';
          const topic = (topicIdx !== -1 && cells[topicIdx]) ? this.cleanCell(cells[topicIdx].textContent) : '';
          const dateKey = `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
          sessions.push({
            dateStr,
            dateKey,
            timestamp: parsed.getTime(),
            isPresent,
            timeSlot: timeSlot || null,
            topic: topic || null
          });

          sessionCount++;
          if (!latestDate || parsed.getTime() > latestDate.getTime()) {
            latestDate = parsed;
            latestDateStr = dateStr;
          }
        });

        if (sessionCount > 0 && latestDate) {
          sessions.sort((a, b) => a.timestamp - b.timestamp);
          return {
            latestSessionDate: latestDateStr,
            latestSessionTimestamp: latestDate.getTime(),
            totalSessions: sessionCount,
            sessions,
            syncedAt: new Date().toISOString()
          };
        }
      }
      return null;
    }

    /**
     * Parse Nirma MIS "Details" sub-view (Session Date / Is Present ?)
     * and store the latest session date for the active course.
     */
    extractDetails() {
      if (!this.isAttendancePage()) return null;

      let subjectId = this.pendingDetailsCourseId;
      if (!subjectId) {
        try { subjectId = sessionStorage.getItem('nsa_pending_details_id'); } catch (e) {}
      }
      if (!subjectId) return null;

      const detailsPayload = this.parseDetailsFromDocument(document);
      if (detailsPayload) {
        if (root.AttendanceStorage && typeof root.AttendanceStorage.saveCourseDetails === 'function') {
          root.AttendanceStorage.saveCourseDetails(subjectId, detailsPayload);
        }
        console.log(`[NSA] Captured Details for ${subjectId}:`, detailsPayload);
        return detailsPayload;
      }
      return null;
    }

    /**
     * Background fetch() sync for all courses' Details pages using ASP.NET WebForms postbacks
     */
    async syncAllCourseDetails(options = {}) {
      if (this.isSyncingDetails) {
        return { success: false, reason: 'ALREADY_SYNCING' };
      }

      const SYNC_COOLDOWN_MS = 3 * 60 * 1000;
      if (!options.bypassCooldown && root.AttendanceStorage && typeof root.AttendanceStorage.getSyncStatus === 'function') {
        const currentSync = await root.AttendanceStorage.getSyncStatus();
        if (currentSync && currentSync.lastSyncedAt) {
          const lastMs = Date.parse(currentSync.lastSyncedAt);
          if (!isNaN(lastMs)) {
            const elapsedMs = Date.now() - lastMs;
            if (elapsedMs >= 0 && elapsedMs < SYNC_COOLDOWN_MS) {
              const remainingSeconds = Math.max(1, Math.ceil((SYNC_COOLDOWN_MS - elapsedMs) / 1000));
              return {
                success: false,
                reason: 'COOLDOWN',
                remainingSeconds,
                message: `Please wait ${remainingSeconds}s before syncing again.`
              };
            }
          }
        }
      }
      if (this.rowPostbacks.size === 0) {
        this.extractAttendance();
      }
      if (this.rowPostbacks.size === 0) {
        return {
          success: false,
          reason: 'NO_MAIN_TABLE',
          message: 'Open the main attendance table on Nirma MIS to sync all dates.'
        };
      }

      const form = document.querySelector('form');
      if (!form) {
        return { success: false, reason: 'NO_FORM', message: 'Portal form not found.' };
      }

      this.isSyncingDetails = true;
      let syncedCount = 0;
      let failedCount = 0;
      let processedCount = 0;
      const totalCount = this.rowPostbacks.size;

      const saveProgress = async (patch) => {
        if (root.AttendanceStorage && typeof root.AttendanceStorage.saveSyncStatus === 'function') {
          await root.AttendanceStorage.saveSyncStatus(Object.assign({ updatedAt: Date.now() }, patch));
        }
      };

      await saveProgress({
        status: 'syncing',
        progress: 0,
        completedCourses: 0,
        totalCourses: totalCount,
        failedCourses: 0,
        currentCourseName: '',
        lastError: null
      });

      try {
        const actionAttr = form.getAttribute('action');
        const actionUrl = actionAttr ? new URL(actionAttr, window.location.href).href : window.location.href;
        const parser = new DOMParser();
        const recordById = new Map((this.records || []).map(r => [r.id, r]));

        for (const [subjectId, postback] of this.rowPostbacks.entries()) {
          const rec = recordById.get(subjectId);
          const courseLabel = rec ? rec.courseName : subjectId;

          await saveProgress({
            status: 'syncing',
            progress: Math.round((processedCount / Math.max(1, totalCount)) * 100),
            completedCourses: processedCount,
            totalCourses: totalCount,
            failedCourses: failedCount,
            currentCourseName: courseLabel
          });

          try {
            const formData = new FormData(form);
            if (postback.type === 'dopostback') {
              formData.set('__EVENTTARGET', postback.eventTarget);
              formData.set('__EVENTARGUMENT', postback.eventArgument || '');
            } else if (postback.type === 'submit') {
              formData.set(postback.name, postback.value);
            }

            const res = await fetch(actionUrl, {
              method: 'POST',
              body: formData,
              credentials: 'same-origin'
            });

            if (res.ok) {
              const serverDateHdr = res.headers ? res.headers.get('date') : null;
              if (serverDateHdr && root.AttendanceStorage && typeof root.AttendanceStorage.saveServerTimeOffset === 'function') {
                await root.AttendanceStorage.saveServerTimeOffset(serverDateHdr);
              }
              const html = await res.text();
              const doc = parser.parseFromString(html, 'text/html');
              const detailsPayload = this.parseDetailsFromDocument(doc);
              if (detailsPayload) {
                if (rec && typeof rec.total === 'number') {
                  detailsPayload.expectedTotal = rec.total;
                  detailsPayload.isCompleteHistory = detailsPayload.totalSessions >= rec.total;
                }
                if (root.AttendanceStorage && typeof root.AttendanceStorage.saveCourseDetails === 'function') {
                  await root.AttendanceStorage.saveCourseDetails(subjectId, detailsPayload);
                }
                syncedCount++;
              } else {
                failedCount++;
              }
            } else {
              failedCount++;
            }
          } catch (err) {
            failedCount++;
            console.warn(`[NSA] Failed background fetch for ${subjectId}:`, err);
          }

          processedCount++;
          if (processedCount < totalCount) {
            await saveProgress({
              status: 'syncing',
              progress: Math.round((processedCount / Math.max(1, totalCount)) * 100),
              completedCourses: processedCount,
              totalCourses: totalCount,
              failedCourses: failedCount,
              currentCourseName: courseLabel
            });

            await new Promise(r => setTimeout(r, 150));
          }
        }

        const nowIso = new Date().toISOString();
        await saveProgress({
          status: failedCount > 0 && syncedCount < totalCount ? 'partial' : 'complete',
          progress: 100,
          completedCourses: syncedCount,
          totalCourses: totalCount,
          failedCourses: failedCount,
          currentCourseName: '',
          lastSyncedAt: nowIso,
          lastError: failedCount > 0 ? `${failedCount} subject(s) could not be synced.` : null
        });

        return { success: true, syncedCount, failedCount, totalCount };
      } catch (outerErr) {
        await saveProgress({
          status: 'error',
          currentCourseName: '',
          lastError: outerErr && outerErr.message ? outerErr.message : 'Sync failed.'
        });
        throw outerErr;
      } finally {
        this.isSyncingDetails = false;
      }
    }

    async syncServerTime() {
      try {
        const res = await fetch(window.location.href, { method: 'HEAD', credentials: 'same-origin' });
        const dateHdr = res.headers ? res.headers.get('date') : null;
        if (dateHdr && root.AttendanceStorage && typeof root.AttendanceStorage.saveServerTimeOffset === 'function') {
          await root.AttendanceStorage.saveServerTimeOffset(dateHdr);
        }
      } catch (e) {}
    }

    stopObserving() {
      this.observers.forEach(o => o.disconnect());
      this.observers = [];
    }
  }

  root.attendanceDetector = new AttendanceDetector();
})(typeof self !== 'undefined' ? self : this);

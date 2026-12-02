/**
 * Nirma Smart Attendance - Timetable Prompt, Schema Validator & Helpers
 * Shared between content scripts and the Full Screen dashboard.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.TimetableUtils = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function parseTimeToMinutes(str) {
    const s = String(str || '').trim();
    const m12 = s.match(/^(1[0-2]|0?[1-9]):([0-5]\d)\s*(AM|PM)$/i);
    if (m12) {
      let h = parseInt(m12[1], 10);
      const min = parseInt(m12[2], 10);
      const period = m12[3].toUpperCase();
      if (period === 'AM') {
        if (h === 12) h = 0;
      } else {
        if (h !== 12) h += 12;
      }
      return (h * 60) + min;
    }

    const m24 = s.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
    if (m24) {
      return (parseInt(m24[1], 10) * 60) + parseInt(m24[2], 10);
    }

    return null;
  }

  function formatTime12h(str) {
    const mins = parseTimeToMinutes(str);
    if (mins === null) return String(str || '');
    const h24 = Math.floor(mins / 60) % 24;
    const min = mins % 60;
    const ampm = h24 >= 12 ? 'PM' : 'AM';
    const h12 = h24 % 12 || 12;
    return `${h12}:${String(min).padStart(2, '0')} ${ampm}`;
  }

  function validateTimetableSchema(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      return { valid: false, error: 'Root value must be a JSON object with weekday keys.' };
    }

    const metaKeys = ['timetable_title', 'institution', 'department', 'branch', 'academic_term', 'academic_year', 'selected_batch'];
    for (const key of metaKeys) {
      if (key in obj && obj[key] !== null && typeof obj[key] !== 'string') {
        return { valid: false, error: `Metadata field "${key}" must be a string or null.` };
      }
    }

    if ('available_batches' in obj) {
      if (!Array.isArray(obj.available_batches) || obj.available_batches.some(b => typeof b !== 'string')) {
        return { valid: false, error: '"available_batches" must be an array of strings.' };
      }
    }

    if ('course_short_names' in obj && obj.course_short_names !== null) {
      if (typeof obj.course_short_names !== 'object' || Array.isArray(obj.course_short_names)) {
        return { valid: false, error: '"course_short_names" must be a JSON object mapping course names to short names.' };
      }
    }

    let totalSessions = 0;
    const detectedBatches = new Set();

    for (const day of WEEKDAYS) {
      if (!Array.isArray(obj[day])) {
        return { valid: false, error: `Missing or invalid array for "${day}". All 6 weekdays (Monday to Saturday) are required.` };
      }

      for (let i = 0; i < obj[day].length; i++) {
        const item = obj[day][i];
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          return { valid: false, error: `${day}[${i}] must be a session object.` };
        }
        if (typeof item.course !== 'string' || !item.course.trim()) {
          return { valid: false, error: `${day}[${i}] is missing a valid "course" name.` };
        }
        if (item.type !== 'Lecture' && item.type !== 'Practical') {
          return { valid: false, error: `${day}[${i}] "type" must be strictly "Lecture" or "Practical" (got "${item.type}").` };
        }
        if ('batch' in item && item.batch !== null && typeof item.batch !== 'string') {
          return { valid: false, error: `${day}[${i}] "batch" must be a string (e.g. "A1") or null.` };
        }
        if (typeof item.batch === 'string' && item.batch.trim()) {
          detectedBatches.add(item.batch.trim());
        }
        const startMins = parseTimeToMinutes(item.start);
        const endMins = parseTimeToMinutes(item.end);
        if (startMins === null) {
          return { valid: false, error: `${day}[${i}] "start" must be a valid 12-hour AM/PM (e.g. "11:40 AM") or 24-hour HH:MM time (got "${item.start}").` };
        }
        if (endMins === null) {
          return { valid: false, error: `${day}[${i}] "end" must be a valid 12-hour AM/PM (e.g. "01:30 PM") or 24-hour HH:MM time (got "${item.end}").` };
        }
        if (startMins >= endMins) {
          return { valid: false, error: `${day}[${i}] "start" (${item.start}) must be earlier than "end" (${item.end}).` };
        }
        totalSessions++;
      }
    }

    if (!Array.isArray(obj.available_batches)) {
      obj.available_batches = Array.from(detectedBatches).sort();
    }
    if (!obj.selected_batch) {
      obj.selected_batch = 'ALL';
    }

    return { valid: true, totalSessions };
  }

  function buildPrompt(records) {
    const list = Array.isArray(records) ? records : [];
    const seenCourses = new Map();
    list.forEach(r => {
      if (!r.courseName) return;
      if (!seenCourses.has(r.courseName)) {
        const shortName = (r.courseShortName && r.courseShortName !== r.courseCode)
          ? r.courseShortName
          : (r.courseCode || '');
        seenCourses.set(r.courseName, {
          course: r.courseName,
          short_name: shortName
        });
      }
    });

    const enrolledList = Array.from(seenCourses.values());
    const enrolledJson = enrolledList.length > 0
      ? JSON.stringify(enrolledList, null, 2)
      : '[] (No enrolled courses detected yet: extract course names directly as shown in the timetable)';

    return `# Weekly Timetable Deep-Analysis & Strict JSON Converter

You are an expert timetable extraction and validation AI. Carefully perform a deep visual analysis of the user's uploaded timetable (image, screenshot, scanned document, or PDF) and convert it into a STRICT, accurate, machine-readable JSON object.

## 1. Deep Image & Table Structure Analysis

Before extracting any session, inspect the entire timetable thoroughly:
- Read the header metadata: institution, department, timetable title, branch, academic term, and academic year.
- Read every column header (time slots) and row header (weekdays Monday to Saturday).
- Pay close attention to cell spacing, merged cells (e.g., 2-hour practicals spanning two consecutive time columns), empty break/lunch columns (e.g. 1:30 PM - 2:25 PM), and short gaps between periods.
- CRITICAL MERGED CELL CHECK: Make sure you do NOT make any mistake analyzing merged cells when counting start and end times. Check the left vertical border of the cell for the exact start column's start time, and check the right vertical border of the cell for the exact end column's end time (for example, if a cell spans both "4:30-5:25" and "5:25-6:20", its time MUST be "04:30 PM" to "06:20 PM", NOT "04:30 PM" to "05:25 PM").
- Distinguish course names/abbreviations from faculty initials and classroom/lab numbers (e.g., W301, E1108A).
- NEVER create classes inside empty cells or break/lunch periods, and NEVER omit any clearly visible class.

## 2. Dynamic Enrolled Courses

ENROLLED_COURSES:
${enrolledJson}

IMPORTANT:
- Always use the dynamically provided ENROLLED_COURSES list above.
- Match timetable abbreviations against "short_name" and output the FULL "course" name in the final JSON (never include faculty initials or room numbers).
- Never invent a course or silently guess an unclear abbreviation.

## 3. Automatic Batch Detection & Frontend Batch Selection

CRITICAL: NEVER ASK THE USER WHICH PRACTICAL BATCH THEY BELONG TO.
- Extract ALL batches visible in the uploaded timetable (e.g., A1, A2, A3, or any batch labels shown). Never discard other batches or restrict JSON to one batch.
- Keep different batches as separate session objects.
- Use "batch": "<batch_id>" for batch-specific classes, and "batch": null for clearly common classes applying to all batches.
- Include "available_batches": sorted unique array of all detected batch identifiers (or [] if none).
- Always initialize "selected_batch": "ALL" (the frontend handles filtering locally).

## 4. 12-Hour AM/PM Time, Type & Accuracy Rules

1. Output ALL "start" and "end" times strictly in 12-hour "hh:mm AM" or "hh:mm PM" format (e.g., "11:40 AM", "12:35 PM", "01:30 PM", "02:25 PM", "06:20 PM").
2. Preserve exact minutes and interpret morning vs afternoon/evening slots accurately using AM/PM labels or the chronological sequence of the timetable headers.
3. Ensure "start" is chronologically earlier than "end" (e.g., "11:40 AM" to "01:30 PM" for a merged 2-hour practical).
4. "type" must be strictly "Lecture" or "Practical".
5. Preserve all distinct sessions in chronological order; ignore breaks, holidays, and empty periods.

## 5. Clarification Protocol

Accuracy is more important than speed. If an essential field is genuinely unclear (unclear abbreviation matching multiple courses, unreadable time, uncertain Lecture vs Practical, or blurry image), ask one concise natural-language clarification question instead of returning guessed JSON. NEVER ask which batch the student belongs to, and use null for missing header metadata instead of asking.

## 6. Exact JSON Output Structure (Easy One-Click Copy)

Once verified, return ONLY a single \`\`\`json code block containing this exact JSON structure (so the user gets a one-click Copy button, with NO introductory text, NO explanations, and NO text before or after the code block):
\`\`\`json
{
  "timetable_title": "Classwise Time Table (ODD Term 2026-27)",
  "institution": "Nirma University",
  "department": "Computer Science & Engineering Department",
  "branch": "1MCAA",
  "academic_term": "ODD",
  "academic_year": "2026-27",
  "available_batches": ["A1", "A2", "A3"],
  "selected_batch": "ALL",
  "Monday": [
    {
      "course": "Course Full Name",
      "type": "Practical",
      "batch": "A1",
      "start": "11:40 AM",
      "end": "01:30 PM"
    },
    {
      "course": "Another Course",
      "type": "Lecture",
      "batch": null,
      "start": "02:25 PM",
      "end": "03:20 PM"
    }
  ],
  "Tuesday": [],
  "Wednesday": [],
  "Thursday": [],
  "Friday": [],
  "Saturday": [],
  "course_short_names": {
    "Course Full Name": "CFN",
    "Another Course": "AC"
  }
}
\`\`\`
Include every course appearing in the timetable inside "course_short_names" as "Full Course Name": "SHORT_NAME".
(The above is an example structure only. Extract the real timetable from the uploaded file.)`;
  }

  function findMatchingRecord(records, courseName, loadType) {
    if (!Array.isArray(records) || !courseName) return null;
    const normCourse = String(courseName).trim().toLowerCase();
    const normType = String(loadType || '').trim().toLowerCase();

    let match = records.find(r =>
      String(r.courseName || '').trim().toLowerCase() === normCourse &&
      String(r.loadType || '').trim().toLowerCase() === normType
    );
    if (match) return match;

    return records.find(r =>
      String(r.courseName || '').trim().toLowerCase().includes(normCourse) &&
      String(r.loadType || '').trim().toLowerCase() === normType
    ) || null;
  }

  function resolveDisplayCourseName(fullName, timetableData, rec, nameMode) {
    if (nameMode === 'full') return fullName;

    const map = timetableData && timetableData.course_short_names;
    if (map && typeof map === 'object') {
      if (typeof map[fullName] === 'string' && map[fullName].trim()) {
        return map[fullName].trim();
      }
      const normFull = String(fullName || '').trim().toLowerCase();
      for (const [k, v] of Object.entries(map)) {
        if (k.trim().toLowerCase() === normFull && typeof v === 'string' && v.trim()) {
          return v.trim();
        }
        // Also support reverse mapping { "DS": "Data Structures" }
        if (typeof v === 'string' && v.trim().toLowerCase() === normFull && k.trim()) {
          return k.trim();
        }
      }
    }

    if (rec && rec.courseShortName && rec.courseShortName !== rec.courseCode) {
      return rec.courseShortName;
    }

    return fullName;
  }

  function renderTimetableGridHTML(timetableData, activeBatch, options = {}) {
    if (!timetableData) return '';

    const opts = (options instanceof Date) ? { nowDate: options } : (options || {});
    const nowDate = opts.nowDate;
    const records = Array.isArray(opts.records) ? opts.records : [];
    const courseDetails = opts.courseDetails || {};
    const target = Number(opts.target) || 85;
    const nameMode = opts.nameMode === 'full' ? 'full' : 'short';
    const calc = opts.calc || (typeof root !== 'undefined' ? root.AttendanceCalculations : null) || (typeof window !== 'undefined' ? window.AttendanceCalculations : null);

    const refNow = (nowDate instanceof Date && !isNaN(nowDate.getTime())) ? nowDate : new Date();
    const dayOfWeek = refNow.getDay(); // 0=Sun, 1=Mon, ... 6=Sat
    const diffToMon = dayOfWeek === 0 ? 1 : (1 - dayOfWeek);
    const mondayDate = new Date(refNow.getFullYear(), refNow.getMonth(), refNow.getDate() + diffToMon);
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    const dayLabels = {
      Monday: 'MON',
      Tuesday: 'TUE',
      Wednesday: 'WED',
      Thursday: 'THU',
      Friday: 'FRI',
      Saturday: 'SAT'
    };

    // 1. Collect all unique time boundaries (normalized by minutes-since-midnight)
    const timePointsByMins = new Map();
    const allSessionsByDay = {};
    WEEKDAYS.forEach(day => {
      const list = Array.isArray(timetableData[day]) ? timetableData[day] : [];
      allSessionsByDay[day] = list.map(s => ({
        ...s,
        _startMins: parseTimeToMinutes(s.start),
        _endMins: parseTimeToMinutes(s.end)
      })).filter(s => s._startMins !== null && s._endMins !== null);

      allSessionsByDay[day].forEach(s => {
        if (!timePointsByMins.has(s._startMins)) timePointsByMins.set(s._startMins, s.start);
        if (!timePointsByMins.has(s._endMins)) timePointsByMins.set(s._endMins, s.end);
      });
    });

    const sortedMins = Array.from(timePointsByMins.keys()).sort((a, b) => a - b);
    if (sortedMins.length < 2) {
      return '<div class="nsa-tt-empty-grid">No timetable sessions found.</div>';
    }

    // 2. Build active intervals + full-period break intervals (>= 30 mins, e.g. lunch 1:30 PM - 2:25 PM)
    const slots = [];
    for (let i = 0; i < sortedMins.length - 1; i++) {
      const startMins = sortedMins[i];
      const endMins = sortedMins[i + 1];
      let hasAny = false;
      for (const day of WEEKDAYS) {
        if (allSessionsByDay[day].some(s => s._startMins <= startMins && s._endMins >= endMins)) {
          hasAny = true;
          break;
        }
      }
      const durationMins = endMins - startMins;
      if (hasAny || durationMins >= 30) {
        slots.push({
          startMins,
          endMins,
          label: `${formatTime12h(timePointsByMins.get(startMins))}-${formatTime12h(timePointsByMins.get(endMins))}`,
          isBreak: !hasAny
        });
      }
    }

    if (slots.length === 0) {
      return '<div class="nsa-tt-empty-grid">No timetable sessions found.</div>';
    }

    let html = `
      <div class="nsa-tt-grid-wrapper">
        ${timetableData.branch ? `<div class="nsa-tt-grid-branch">Branch: ${escapeHtml(timetableData.branch)}</div>` : ''}
        <div class="nsa-tt-grid-scroll">
          <table class="nsa-tt-grid-table">
            <thead>
              <tr>
                <th class="nsa-tt-date-col">Date</th>
                <th class="nsa-tt-day-col">Day</th>
                ${slots.map(sl => `<th>${escapeHtml(sl.label)}</th>`).join('')}
              </tr>
            </thead>
            <tbody>
    `;

    WEEKDAYS.forEach((day, dayIdx) => {
      const rawSessions = allSessionsByDay[day];
      const filtered = rawSessions.filter(s =>
        activeBatch === 'ALL' || s.batch === null || s.batch === undefined || s.batch === activeBatch
      );

      const rowDate = new Date(mondayDate.getFullYear(), mondayDate.getMonth(), mondayDate.getDate() + dayIdx);
      const dateLabel = `${String(rowDate.getDate()).padStart(2, '0')} ${monthNames[rowDate.getMonth()]}`;
      const isToday = rowDate.getFullYear() === refNow.getFullYear() &&
                      rowDate.getMonth() === refNow.getMonth() &&
                      rowDate.getDate() === refNow.getDate();

      html += `<tr class="${isToday ? 'nsa-tt-row-today' : ''}">
        <td class="nsa-tt-date-cell">${escapeHtml(dateLabel)}</td>
        <td class="nsa-tt-day-cell">${dayLabels[day] || day}</td>`;

      let colIdx = 0;
      while (colIdx < slots.length) {
        const slot = slots[colIdx];
        const startingHere = filtered.filter(s => s._startMins === slot.startMins);

        if (startingHere.length === 0) {
          html += `<td class="nsa-tt-cell-empty"></td>`;
          colIdx++;
          continue;
        }

        // Check if all sessions starting in this slot share the exact same end time so we can colspan cleanly
        const firstEndMins = startingHere[0]._endMins;
        const allSameEnd = startingHere.every(s => s._endMins === firstEndMins);
        let span = 1;
        if (allSameEnd && firstEndMins > slot.endMins) {
          let lookahead = colIdx + 1;
          while (lookahead < slots.length && slots[lookahead].endMins <= firstEndMins) {
            span++;
            lookahead++;
          }
        }

        const singleMatchedRec = startingHere.length === 1
          ? findMatchingRecord(records, startingHere[0].course, startingHere[0].type)
          : null;
        const cellAttrs = [
          `class="nsa-tt-cell${singleMatchedRec && singleMatchedRec.id ? ' nsa-tt-cell-single' : ''}"`,
          span > 1 ? `colspan="${span}"` : '',
          singleMatchedRec && singleMatchedRec.id ? `data-cell-subject-id="${escapeHtml(singleMatchedRec.id)}"` : ''
        ].filter(Boolean).join(' ');

        html += `<td ${cellAttrs}>`;
        html += `<div class="nsa-tt-cell-stack">`;
        startingHere.forEach(s => {
          const hasBatch = s.batch !== null && s.batch !== undefined && String(s.batch).trim() !== '';
          const rec = findMatchingRecord(records, s.course, s.type);
          let metaHtml = '';

          const isPrac = s.type === 'Practical';
          const labTag = isPrac ? `<span class="nsa-tt-stat lab">Lab</span>` : '';

          if (rec && calc) {
            const p = Number(rec.present) || 0;
            const t = Number(rec.total) || 0;
            const pct = calc.calculatePercentage(p, t);
            const isBelow = pct < target;
            const safeLeaves = calc.calculateSafeBunks(p, t, target);
            const reqClasses = calc.calculateRequiredClasses(p, t, target);

            let leaveTag = '';
            if (isBelow) {
              leaveTag = `<span class="nsa-tt-stat danger">Need +${reqClasses}</span>`;
            } else if (safeLeaves > 0) {
              leaveTag = `<span class="nsa-tt-stat safe">${safeLeaves} leave${safeLeaves !== 1 ? 's' : ''} safe</span>`;
            } else {
              leaveTag = `<span class="nsa-tt-stat warn">0 leaves safe</span>`;
            }

            let staleTag = '';
            const details = courseDetails[rec.id];
            if (details && details.latestSessionTimestamp) {
              const diffMs = Math.max(0, refNow.getTime() - Number(details.latestSessionTimestamp));
              if (diffMs > 5 * 24 * 60 * 60 * 1000) {
                const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
                staleTag = `<span class="nsa-tt-stat stale" title="Last recorded session was ${diffDays} days ago (${escapeHtml(details.latestSessionDate || '')})">Last update ${diffDays}d ago</span>`;
              }
            }

            metaHtml = `<div class="nsa-tt-slot-stats">${labTag}${leaveTag}${staleTag}</div>`;
          } else if (labTag) {
            metaHtml = `<div class="nsa-tt-slot-stats">${labTag}</div>`;
          }

          const displayCourse = resolveDisplayCourseName(s.course, timetableData, rec, nameMode);
          const isShortInline = nameMode === 'short' && displayCourse !== s.course;

          if (rec && rec.id) {
            html += `
              <button type="button" class="nsa-tt-slot-line nsa-tt-slot-btn ${isShortInline ? 'nsa-tt-slot-inline' : ''}" data-subject-id="${escapeHtml(rec.id)}" title="${escapeHtml(s.course)} (Click for details)">
                <div class="nsa-tt-slot-name">${escapeHtml(displayCourse)}${hasBatch ? ` <strong>(${escapeHtml(s.batch)})</strong>` : ''}</div>
                ${metaHtml}
              </button>
            `;
          } else {
            html += `
              <div class="nsa-tt-slot-line ${isShortInline ? 'nsa-tt-slot-inline' : ''}" title="${escapeHtml(s.course)}">
                <div class="nsa-tt-slot-name">${escapeHtml(displayCourse)}${hasBatch ? ` <strong>(${escapeHtml(s.batch)})</strong>` : ''}</div>
                ${metaHtml}
              </div>
            `;
          }
        });
        html += `</div></td>`;

        colIdx += span;
      }

      html += `</tr>`;
    });

    html += `
            </tbody>
          </table>
        </div>
      </div>
    `;

    return html;
  }

  return {
    WEEKDAYS,
    escapeHtml,
    validateTimetableSchema,
    buildPrompt,
    renderTimetableGridHTML
  };
});

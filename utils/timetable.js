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

  const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const FULL_DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const CALENDAR_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const DAY_SHORT_LABELS = {
    Monday: 'MON',
    Tuesday: 'TUE',
    Wednesday: 'WED',
    Thursday: 'THU',
    Friday: 'FRI',
    Saturday: 'SAT',
    Sunday: 'SUN'
  };

  function toDateKey(dt) {
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }

  function formatShortDate(dt) {
    return `${String(dt.getDate()).padStart(2, '0')} ${MONTH_NAMES[dt.getMonth()]}`;
  }

  function formatSyncAge(tsOrIso, nowMs = Date.now()) {
    if (!tsOrIso) return 'Never';
    const ts = typeof tsOrIso === 'number' ? tsOrIso : Date.parse(tsOrIso);
    if (isNaN(ts)) return 'Never';
    const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
    if (diffSec < 45) return 'Just now';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDay = Math.floor(diffHr / 24);
    return `${diffDay}d ago`;
  }

  function buildSessionLookup(records, courseDetails, refNow) {
    const byRecordId = new Map();
    const datesWithAnyRecord = new Set();
    let earliestTimestamp = null;
    let hasAnySessions = false;
    let syncedRecordCount = 0;
    const validRecords = (Array.isArray(records) ? records : []).filter(r => r && r.id);

    const detailsObj = courseDetails && typeof courseDetails === 'object' ? courseDetails : {};
    validRecords.forEach(rec => {
      const det = detailsObj[rec.id];
      const sessions = det && Array.isArray(det.sessions) ? det.sessions : null;
      if (!sessions) return;

      hasAnySessions = true;
      syncedRecordCount++;
      const byDateKey = new Map();
      sessions.forEach(sess => {
        if (!sess || !sess.dateKey) return;
        datesWithAnyRecord.add(sess.dateKey);
        if (typeof sess.timestamp === 'number' && !isNaN(sess.timestamp)) {
          if (earliestTimestamp === null || sess.timestamp < earliestTimestamp) {
            earliestTimestamp = sess.timestamp;
          }
        }
        if (!byDateKey.has(sess.dateKey)) byDateKey.set(sess.dateKey, []);
        byDateKey.get(sess.dateKey).push(sess);
      });
      byRecordId.set(rec.id, byDateKey);
    });

    const todayStart = new Date(refNow.getFullYear(), refNow.getMonth(), refNow.getDate()).getTime();
    const totalRecordCount = validRecords.length;
    const isDbSufficientlySynced = totalRecordCount > 0 &&
      syncedRecordCount >= Math.max(1, Math.ceil(totalRecordCount * 0.7));

    return {
      byRecordId,
      datesWithAnyRecord,
      earliestTimestamp: earliestTimestamp !== null ? earliestTimestamp : todayStart,
      hasAnySessions,
      syncedRecordCount,
      totalRecordCount,
      isDbSufficientlySynced,
      todayStart
    };
  }

  /**
   * Resolve each scheduled session on a given date to:
   * 'present' | 'absent' | 'missing' | 'holiday' | 'upcoming' | 'unsynced' | 'before-term'
   */
  function resolveDaySessionsWithStatus(daySessions, rowDate, records, lookup) {
    const dateKey = toDateKey(rowDate);
    const rowDayStart = new Date(rowDate.getFullYear(), rowDate.getMonth(), rowDate.getDate()).getTime();
    const isToday = rowDayStart === lookup.todayStart;
    const isPastDay = rowDayStart < lookup.todayStart;
    const dayHasAnyRecord = lookup.datesWithAnyRecord.has(dateKey);
    const usedCounts = new Map();

    const sorted = [...daySessions].sort((a, b) => (a._startMins || 0) - (b._startMins || 0));
    const resolved = sorted.map(s => {
      const rec = findMatchingRecord(records, s.course, s.type);
      let status = 'upcoming';
      let matchedSession = null;

      if (rec && rec.id && lookup.byRecordId.has(rec.id)) {
        const byDate = lookup.byRecordId.get(rec.id);
        const list = byDate.get(dateKey) || [];
        const idx = usedCounts.get(rec.id) || 0;

        if (idx < list.length) {
          matchedSession = list[idx];
          status = matchedSession.isPresent ? 'present' : 'absent';
          usedCounts.set(rec.id, idx + 1);
        } else if (isPastDay) {
          if (rowDayStart < lookup.earliestTimestamp) {
            status = 'before-term';
          } else if (dayHasAnyRecord) {
            status = 'missing';
          } else if (lookup.isDbSufficientlySynced) {
            status = 'holiday';
          } else {
            status = 'unsynced';
          }
        } else {
          status = 'upcoming';
        }
      } else if (isPastDay) {
        status = 'unsynced';
      }

      return { session: s, rec, status, matchedSession };
    });

    // Collect any extra MIS sessions recorded on this date that weren't matched to timetable slots
    const extraSessions = [];
    if (isPastDay || isToday) {
      (Array.isArray(records) ? records : []).forEach(rec => {
        if (!rec || !rec.id || !lookup.byRecordId.has(rec.id)) return;
        const list = lookup.byRecordId.get(rec.id).get(dateKey) || [];
        const used = usedCounts.get(rec.id) || 0;
        for (let i = used; i < list.length; i++) {
          extraSessions.push({
            rec,
            status: list[i].isPresent ? 'present' : 'absent',
            sessionData: list[i]
          });
        }
      });
    }

    return { resolved, extraSessions, dateKey, isToday, isPastDay, dayHasAnyRecord };
  }

  /**
   * Compute how many scheduled Lectures or Labs for `rec` occurred AFTER its last
   * recorded MIS session date on active college days without being uploaded yet.
   */
  function computeCoursePendingStats(rec, details, timetableData, activeBatch, lookup, refNow) {
    if (!rec || !rec.id || !details || !details.latestSessionTimestamp) return null;

    const latestTs = Number(details.latestSessionTimestamp);
    if (isNaN(latestTs)) return null;

    const ref = (refNow instanceof Date && !isNaN(refNow.getTime())) ? refNow : new Date();
    const todayStart = lookup ? lookup.todayStart : new Date(ref.getFullYear(), ref.getMonth(), ref.getDate()).getTime();
    const latestDt = new Date(latestTs);
    const latestDayStart = new Date(latestDt.getFullYear(), latestDt.getMonth(), latestDt.getDate()).getTime();
    const diffDays = Math.max(0, Math.floor((todayStart - latestDayStart) / 86400000));
    const isPrac = String(rec.loadType || '').toLowerCase() === 'practical';
    const unitSingular = isPrac ? 'lab' : 'lecture';
    const unitPlural = isPrac ? 'labs' : 'lectures';
    const latestDateLabel = details.latestSessionDate || '';

    // When timetable is imported, count exact unrecorded scheduled Lectures / Labs on active college days
    if (timetableData && typeof timetableData === 'object') {
      const batch = activeBatch || timetableData.selected_batch || 'ALL';
      const slotsByWeekday = new Map();

      WEEKDAYS.forEach(dayName => {
        const list = Array.isArray(timetableData[dayName]) ? timetableData[dayName] : [];
        const uniqueSlotKeys = new Set();
        list.forEach(s => {
          if (!s || !s.course) return;
          if (batch !== 'ALL' && s.batch !== null && s.batch !== undefined && s.batch !== batch) return;
          const sStart = parseTimeToMinutes(s.start);
          const sEnd = parseTimeToMinutes(s.end);
          if (sStart === null || sEnd === null) return;
          const matched = findMatchingRecord([rec], s.course, s.type);
          if (matched) {
            // Deduplicate multi-batch overlapping slots when batch === 'ALL'
            uniqueSlotKeys.add(`${sStart}-${sEnd}`);
          }
        });
        slotsByWeekday.set(dayName, uniqueSlotKeys.size);
      });

      let pendingCount = 0;
      const datesWithAny = lookup ? lookup.datesWithAnyRecord : null;
      const hasActiveDatesIndex = datesWithAny && datesWithAny.size > 0;

      for (let ts = latestDayStart + 86400000; ts < todayStart; ts += 86400000) {
        const dt = new Date(ts);
        const dayName = FULL_DAY_NAMES[dt.getDay()];
        if (dayName === 'Sunday') continue;
        const countOnDay = slotsByWeekday.get(dayName) || 0;
        if (countOnDay <= 0) continue;

        const dKey = toDateKey(dt);
        if (hasActiveDatesIndex && !datesWithAny.has(dKey)) {
          continue; // Holiday / zero classes recorded across any subject on this day
        }
        pendingCount += countOnDay;
      }

      if (pendingCount > 0) {
        const unitWord = pendingCount === 1 ? unitSingular : unitPlural;
        return {
          pendingCount,
          unitSingular,
          unitPlural,
          staleDays: diffDays,
          latestSessionDate: latestDateLabel,
          shortLabel: `Last ${pendingCount} ${unitWord} not updated`,
          longMessage: `Last ${pendingCount} ${unitWord} have no attendance data yet (last recorded: ${latestDateLabel}).`
        };
      }
      return null;
    }

    // Fallback if timetable is not imported yet: count active college days after latest session (or > 5 days)
    if (lookup && lookup.datesWithAnyRecord && lookup.datesWithAnyRecord.size > 0) {
      let activeDaysMissed = 0;
      for (let ts = latestDayStart + 86400000; ts < todayStart; ts += 86400000) {
        if (lookup.datesWithAnyRecord.has(toDateKey(new Date(ts)))) {
          activeDaysMissed++;
        }
      }
      if (activeDaysMissed >= 2) {
        return {
          pendingCount: activeDaysMissed,
          unitSingular,
          unitPlural,
          staleDays: diffDays,
          latestSessionDate: latestDateLabel,
          shortLabel: `${activeDaysMissed} active days unrecorded`,
          longMessage: `No ${unitSingular} attendance uploaded across the last ${activeDaysMissed} active college days (since ${latestDateLabel}).`
        };
      }
      return null;
    }

    if (diffDays > 5) {
      return {
        pendingCount: diffDays,
        unitSingular,
        unitPlural,
        staleDays: diffDays,
        latestSessionDate: latestDateLabel,
        shortLabel: `No ${unitSingular} data (${diffDays}d)`,
        longMessage: `Attendance data hasn't been updated in ${diffDays} days (since ${latestDateLabel}). Import timetable to count exact lectures.`
      };
    }

    return null;
  }

  function renderStatusBadgeHTML(rec, calc, target, pendingStats) {
    if (!rec || !calc) return '';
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

    const pendingTag = (pendingStats && pendingStats.shortLabel)
      ? `<span class="nsa-tt-stat stale">${escapeHtml(pendingStats.shortLabel)}</span>`
      : '';

    return `${leaveTag}${pendingTag}`;
  }

  function getFilteredDaySessions(timetableData, day, activeBatch) {
    const list = Array.isArray(timetableData[day]) ? timetableData[day] : [];
    return list.map(s => ({
      ...s,
      _startMins: parseTimeToMinutes(s.start),
      _endMins: parseTimeToMinutes(s.end)
    })).filter(s =>
      s._startMins !== null &&
      s._endMins !== null &&
      (activeBatch === 'ALL' || s.batch === null || s.batch === undefined || s.batch === activeBatch)
    );
  }

  function buildHoverPayload(params) {
    const { s, rec, calc, target, slotStatus, matchedSession, dateLabel, dayName, pendingStats, displayCourse } = params;
    const hasStats = Boolean(rec && calc);
    const p = hasStats ? (Number(rec.present) || 0) : null;
    const t = hasStats ? (Number(rec.total) || 0) : null;
    const pct = hasStats ? calc.calculatePercentage(p, t) : null;
    const safeLeaves = hasStats ? calc.calculateSafeBunks(p, t, target) : null;
    const reqClasses = hasStats ? calc.calculateRequiredClasses(p, t, target) : null;

    return JSON.stringify({
      status: slotStatus,
      courseFull: s.course,
      courseShort: displayCourse,
      loadType: s.type === 'Practical' ? 'Practical Lab' : 'Lecture',
      batch: s.batch || null,
      dateLabel,
      dayName,
      timeLabel: `${formatTime12h(s.start)} – ${formatTime12h(s.end)}`,
      present: p,
      total: t,
      pct,
      safeLeaves,
      reqClasses,
      target,
      pendingLabel: pendingStats ? pendingStats.longMessage : null,
      recordedTime: matchedSession && matchedSession.timeSlot ? matchedSession.timeSlot : null,
      topic: matchedSession && matchedSession.topic ? matchedSession.topic : null,
      clickable: Boolean(rec && rec.id)
    });
  }

  function renderTimetableGridHTML(timetableData, activeBatch, options = {}) {
    if (!timetableData) return '';

    const opts = (options instanceof Date) ? { nowDate: options } : (options || {});
    const nowDate = opts.nowDate;
    const records = Array.isArray(opts.records) ? opts.records : [];
    const courseDetails = opts.courseDetails || {};
    const target = Number(opts.target) || 85;
    const nameMode = opts.nameMode === 'full' ? 'full' : 'short';
    const weekOffset = Number(opts.weekOffset) || 0;
    const calc = opts.calc || (typeof root !== 'undefined' ? root.AttendanceCalculations : null) || (typeof window !== 'undefined' ? window.AttendanceCalculations : null);

    const refNow = (nowDate instanceof Date && !isNaN(nowDate.getTime())) ? nowDate : new Date();
    const dayOfWeek = refNow.getDay(); // 0=Sun, 1=Mon, ... 6=Sat
    const diffToMon = (dayOfWeek === 0 ? -6 : (1 - dayOfWeek)) + (weekOffset * 7);
    const mondayDate = new Date(refNow.getFullYear(), refNow.getMonth(), refNow.getDate() + diffToMon);
    const lookup = buildSessionLookup(records, courseDetails, refNow);

    // Precompute smart Lecture/Lab pending counts per enrolled course
    const pendingByCourseId = new Map();
    records.forEach(rec => {
      if (!rec || !rec.id) return;
      const det = courseDetails[rec.id];
      const pStats = computeCoursePendingStats(rec, det, timetableData, activeBatch, lookup, refNow);
      if (pStats) pendingByCourseId.set(rec.id, pStats);
    });

    // 1. Collect all unique time boundaries (normalized by minutes-since-midnight)
    const timePointsByMins = new Map();
    const allSessionsByDay = {};
    CALENDAR_DAYS.forEach(day => {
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
      for (const day of CALENDAR_DAYS) {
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

    const weekendOffDays = [];
    CALENDAR_DAYS.forEach((day, dayIdx) => {
      const rawSessions = allSessionsByDay[day];
      const filtered = rawSessions.filter(s =>
        activeBatch === 'ALL' || s.batch === null || s.batch === undefined || s.batch === activeBatch
      );

      const rowDate = new Date(mondayDate.getFullYear(), mondayDate.getMonth(), mondayDate.getDate() + dayIdx);
      const dateLabel = formatShortDate(rowDate);
      const dayResolution = resolveDaySessionsWithStatus(filtered, rowDate, records, lookup);
      if ((day === 'Saturday' || day === 'Sunday') && filtered.length === 0) {
        weekendOffDays.push({
          label: `${dateLabel} ${day}`,
          isToday: dayResolution.isToday
        });
        return;
      }
      const statusBySession = new Map();
      dayResolution.resolved.forEach(item => {
        statusBySession.set(item.session, item);
      });

      html += `<tr class="${dayResolution.isToday ? 'nsa-tt-row-today' : ''}">
        <td class="nsa-tt-date-cell">${escapeHtml(dateLabel)}</td>
        <td class="nsa-tt-day-cell">${DAY_SHORT_LABELS[day] || day}</td>`;

      let colIdx = 0;
      while (colIdx < slots.length) {
        const slot = slots[colIdx];
        const startingHere = filtered.filter(s => s._startMins === slot.startMins);

        if (startingHere.length === 0) {
          html += `<td class="nsa-tt-cell-empty"></td>`;
          colIdx++;
          continue;
        }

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
        const singleStatus = startingHere.length === 1 && statusBySession.get(startingHere[0])
          ? statusBySession.get(startingHere[0]).status
          : '';
        const colorStates = ['present', 'absent', 'missing', 'holiday'];
        const cellStatusClass = colorStates.includes(singleStatus) ? ` nsa-tt-cell-${singleStatus}` : '';
        const cellAttrs = [
          `class="nsa-tt-cell${singleMatchedRec && singleMatchedRec.id ? ' nsa-tt-cell-single' : ''}${cellStatusClass}"`,
          span > 1 ? `colspan="${span}"` : '',
          singleMatchedRec && singleMatchedRec.id ? `data-cell-subject-id="${escapeHtml(singleMatchedRec.id)}"` : ''
        ].filter(Boolean).join(' ');

        html += `<td ${cellAttrs}>`;
        html += `<div class="nsa-tt-cell-stack">`;
        startingHere.forEach(s => {
          const hasBatch = s.batch !== null && s.batch !== undefined && String(s.batch).trim() !== '';
          const resolvedItem = statusBySession.get(s);
          const rec = resolvedItem ? resolvedItem.rec : findMatchingRecord(records, s.course, s.type);
          const slotStatus = resolvedItem ? resolvedItem.status : 'upcoming';
          const matchedSession = resolvedItem ? resolvedItem.matchedSession : null;
          const pendingStats = rec && rec.id ? (pendingByCourseId.get(rec.id) || null) : null;

          const isPrac = s.type === 'Practical';
          const labTag = isPrac ? `<span class="nsa-tt-stat lab">Lab</span>` : '';
          const statsTagHtml = renderStatusBadgeHTML(rec, calc, target, pendingStats);
          const metaHtml = (labTag || statsTagHtml)
            ? `<div class="nsa-tt-slot-stats">${labTag}${statsTagHtml}</div>`
            : '';

          const displayCourse = resolveDisplayCourseName(s.course, timetableData, rec, nameMode);
          const isShortInline = nameMode === 'short' && displayCourse !== s.course;
          const statusBoxClass = colorStates.includes(slotStatus) ? ` nsa-tt-slot-${slotStatus}` : '';
          const hoverPayload = buildHoverPayload({
            s,
            rec,
            calc,
            target,
            slotStatus,
            matchedSession,
            dateLabel,
            dayName: day,
            pendingStats,
            displayCourse
          });

          if (rec && rec.id) {
            html += `
              <button type="button" class="nsa-tt-slot-line nsa-tt-slot-btn${statusBoxClass} ${isShortInline ? 'nsa-tt-slot-inline' : ''}" data-subject-id="${escapeHtml(rec.id)}" data-tt-hover="${escapeHtml(hoverPayload)}">
                <div class="nsa-tt-slot-name">${escapeHtml(displayCourse)}${hasBatch ? ` <strong>(${escapeHtml(s.batch)})</strong>` : ''}</div>
                ${metaHtml}
              </button>
            `;
          } else {
            html += `
              <div class="nsa-tt-slot-line${statusBoxClass} ${isShortInline ? 'nsa-tt-slot-inline' : ''}" data-tt-hover="${escapeHtml(hoverPayload)}">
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
        </div>`;

    if (weekendOffDays.length > 0) {
      const parts = weekendOffDays.map(item =>
        item.isToday
          ? `<span style="color:#2563eb; font-weight:700; background:#eff6ff; padding:2px 6px; border-radius:5px;">${escapeHtml(item.label)}</span>`
          : `<span>${escapeHtml(item.label)}</span>`
      );
      const verb = weekendOffDays.length > 1 ? "don't have lectures" : "doesn't have lectures";
      html += `<div style="margin-top:8px; font-size:11.5px; color:#64748b; text-align:center;">${parts.join(' and ')} ${verb}.</div>`;
    }

    html += `
      </div>
    `;

    return html;
  }

  function renderCalendarViewHTML(timetableData, activeBatch, options = {}) {
    if (!timetableData) return '';

    const opts = options || {};
    const refNow = (opts.nowDate instanceof Date && !isNaN(opts.nowDate.getTime())) ? opts.nowDate : new Date();
    const weekOffset = Number(opts.weekOffset) || 0;

    const dayOfWeek = refNow.getDay();
    const diffToMon = (dayOfWeek === 0 ? -6 : (1 - dayOfWeek)) + (weekOffset * 7);
    const mon = new Date(refNow.getFullYear(), refNow.getMonth(), refNow.getDate() + diffToMon);
    const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6);
    const weekRangeLabel = weekOffset === 0
      ? `This Week (${formatShortDate(mon)} – ${formatShortDate(sun)})`
      : `${formatShortDate(mon)} – ${formatShortDate(sun)} ${sun.getFullYear()}`;

    const prevIcon = `<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>`;
    const nextIcon = `<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>`;

    const navBarHtml = `
      <div class="nsa-tt-nav-bar">
        <div class="nsa-tt-nav-left">
          <div class="nsa-tt-week-nav">
            <button type="button" class="nsa-tt-week-btn" data-tt-action="prev-week" title="Previous Week" aria-label="Previous Week">${prevIcon}</button>
            <span class="nsa-tt-week-label">${escapeHtml(weekRangeLabel)}</span>
            <button type="button" class="nsa-tt-week-btn" data-tt-action="next-week" title="Next Week" aria-label="Next Week">${nextIcon}</button>
            ${weekOffset !== 0 ? `<button type="button" class="nsa-tt-today-btn" data-tt-action="this-week">This Week</button>` : ''}
          </div>
          <div class="nsa-tt-legend" aria-label="Status color key">
            <span class="nsa-tt-legend-item"><span class="nsa-tt-legend-dot present"></span>Present</span>
            <span class="nsa-tt-legend-item"><span class="nsa-tt-legend-dot absent"></span>Absent</span>
            <span class="nsa-tt-legend-item"><span class="nsa-tt-legend-dot missing"></span>Missing</span>
            <span class="nsa-tt-legend-item"><span class="nsa-tt-legend-dot holiday"></span>Holiday</span>
          </div>
        </div>
      </div>
    `;

    const bodyHtml = renderTimetableGridHTML(timetableData, activeBatch, opts);

    return `${navBarHtml}${bodyHtml}`;
  }

  function resolveEffectiveSyncStatus(syncStatus, courseDetails, records) {
    const recCount = Array.isArray(records) ? records.length : 0;
    if (syncStatus && syncStatus.status === 'syncing') {
      const pct = Number(syncStatus.progress) || 0;
      const done = Number(syncStatus.completedCourses) || 0;
      const total = Number(syncStatus.totalCourses) || 0;
      const updatedMs = Number(syncStatus.updatedAt) || 0;
      const isStaleSync = updatedMs > 0 && (Date.now() - updatedMs > 45000);
      const isDone = pct >= 100 || (total > 0 && done >= total);
      if (!isDone && !isStaleSync) {
        return syncStatus;
      }
    }
    if (syncStatus && syncStatus.status !== 'syncing' && syncStatus.lastSyncedAt) {
      return syncStatus;
    }
    const detailsObj = courseDetails && typeof courseDetails === 'object' ? courseDetails : {};
    let maxTs = 0;
    let syncedWithSessions = 0;
    Object.values(detailsObj).forEach(d => {
      if (!d) return;
      if (Array.isArray(d.sessions)) syncedWithSessions++;
      if (d.syncedAt) {
        const ts = Date.parse(d.syncedAt);
        if (!isNaN(ts) && ts > maxTs) maxTs = ts;
      }
    });
    if (syncedWithSessions > 0 && maxTs > 0) {
      return {
        status: recCount > 0 && syncedWithSessions >= recCount ? 'complete' : 'partial',
        progress: recCount > 0 ? Math.min(100, Math.round((syncedWithSessions / recCount) * 100)) : 100,
        completedCourses: syncedWithSessions,
        totalCourses: recCount || syncedWithSessions,
        failedCourses: 0,
        lastSyncedAt: new Date(maxTs).toISOString()
      };
    }
    if (syncStatus && syncStatus.status === 'syncing') {
      return Object.assign({}, syncStatus, {
        status: syncStatus.lastSyncedAt ? 'complete' : 'idle',
        progress: syncStatus.lastSyncedAt ? 100 : 0
      });
    }
    return syncStatus || {
      status: 'idle',
      progress: 0,
      completedCourses: 0,
      totalCourses: recCount,
      failedCourses: 0,
      lastSyncedAt: null
    };
  }

  function renderSyncFooterHTML(syncStatus, courseDetails, records, messageOverride = '') {
    const eff = resolveEffectiveSyncStatus(syncStatus, courseDetails, records);
    const pct = Math.max(0, Math.min(100, Number(eff.progress) || 0));
    const total = Number(eff.totalCourses) || 0;
    const done = Number(eff.completedCourses) || 0;

    if (messageOverride) {
      return `
        <div class="nsa-cal-sync-pill is-warn">
          <span class="nsa-cal-sync-dot warn"></span>
          <span class="nsa-cal-sync-text">${escapeHtml(messageOverride)}</span>
        </div>
      `;
    }

    if (eff.status === 'syncing') {
      const sub = eff.currentCourseName ? ` · ${eff.currentCourseName}` : '';
      return `
        <div class="nsa-cal-sync-pill is-syncing" title="Syncing ${done}/${total} subjects${escapeHtml(sub)}">
          <span class="nsa-cal-spinner-sm" aria-hidden="true"></span>
          <div class="nsa-cal-sync-prog-meta">
            <div class="nsa-cal-sync-prog-top">
              <span>Syncing DB</span>
              <strong>${pct}%</strong>
              ${total > 0 ? `<span class="nsa-cal-sync-count">(${done}/${total})</span>` : ''}
            </div>
            <div class="nsa-cal-sync-track">
              <div class="nsa-cal-sync-fill" style="width:${pct}%"></div>
            </div>
          </div>
        </div>
      `;
    }

    const refreshIconSvg = `<svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path></svg>`;

    if (eff.lastSyncedAt) {
      const ageText = formatSyncAge(eff.lastSyncedAt);
      const dt = new Date(eff.lastSyncedAt);
      const exactTitle = !isNaN(dt.getTime())
        ? `Last synced ${dt.toLocaleDateString()} at ${dt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}${total > 0 ? ` · ${done}/${total} subjects` : ''}`
        : 'Attendance Details Database Synced';
      const isPartial = eff.status === 'partial' || (total > 0 && done < total);
      const dotClass = isPartial ? 'warn' : 'ok';
      const elapsedMs = !isNaN(dt.getTime()) ? Math.max(0, Date.now() - dt.getTime()) : Infinity;
      const cooldownMs = 3 * 60 * 1000;
      const inCooldown = elapsedMs < cooldownMs;
      const remMins = inCooldown ? Math.max(1, Math.ceil((cooldownMs - elapsedMs) / 60000)) : 0;
      const btnTitle = inCooldown
        ? `Available within ${remMins} min`
        : 'Re-sync all subject Details (0–100%)';

      return `
        <div class="nsa-cal-sync-pill" title="${escapeHtml(exactTitle)}">
          <span class="nsa-cal-sync-dot ${dotClass}"></span>
          <span class="nsa-cal-sync-text">${isPartial && total > 0 ? `Synced ${done}/${total} · ${escapeHtml(ageText)}` : `Synced ${escapeHtml(ageText)}`}</span>
          <button type="button" class="nsa-cal-sync-refresh-btn${inCooldown ? ' is-cooldown' : ''}" data-cal-sync-trigger="true" title="${escapeHtml(btnTitle)}" aria-label="${escapeHtml(btnTitle)}">
            ${refreshIconSvg}
          </button>
        </div>
      `;
    }

    return `
      <div class="nsa-cal-sync-pill is-idle" title="Sync all Nirma MIS Details tables to populate your past timeline">
        <span class="nsa-cal-sync-dot warn"></span>
        <span class="nsa-cal-sync-text">Not synced</span>
        <button type="button" class="nsa-cal-sync-refresh-btn" data-cal-sync-trigger="true" title="Sync all subject Details (0–100%)">
          ${refreshIconSvg}
          <span>Sync</span>
        </button>
      </div>
    `;
  }

  function renderHoverPopoverHTML(data) {
    if (!data) return '';
    const statusMap = {
      present: { label: 'Present', cls: 'present', msg: `You were marked Present in this ${data.loadType} on ${data.dateLabel}.` },
      absent: { label: 'Absent', cls: 'absent', msg: `You were marked Absent in this ${data.loadType} on ${data.dateLabel}.` },
      missing: { label: 'Attendance Missing', cls: 'missing', msg: `Other subjects recorded classes on ${data.dateLabel}, but this ${data.loadType} has no MIS entry yet.` },
      holiday: { label: 'Holiday / No Classes', cls: 'holiday', msg: `Zero classes were recorded across all subjects in MIS on ${data.dateLabel}.` },
      unsynced: { label: 'Sync Required', cls: 'unsynced', msg: `Click Sync near Done to load past Present/Absent details for this ${data.loadType}.` },
      'before-term': { label: 'Scheduled Slot', cls: 'upcoming', msg: `Before earliest recorded MIS session (${data.dateLabel}).` },
      upcoming: { label: 'Upcoming Class', cls: 'upcoming', msg: `Scheduled on ${data.dayName}, ${data.dateLabel} · ${data.timeLabel}.` }
    };

    const meta = statusMap[data.status] || statusMap.upcoming;
    let statsHtml = '';
    if (data.present !== null && data.total !== null) {
      const targetLine = data.pct < data.target
        ? `<span class="nsa-pop-tag danger">Need +${data.reqClasses} to reach ${data.target}%</span>`
        : (data.safeLeaves > 0
          ? `<span class="nsa-pop-tag safe">${data.safeLeaves} leave${data.safeLeaves !== 1 ? 's' : ''} safe</span>`
          : `<span class="nsa-pop-tag warn">0 leaves safe</span>`);

      statsHtml = `
        <div class="nsa-pop-stats-row">
          <span class="nsa-pop-score">${data.present}/${data.total} attended (<strong>${data.pct}%</strong>)</span>
          ${targetLine}
        </div>
      `;
    }

    const pendingHtml = data.pendingLabel
      ? `<div class="nsa-pop-pending-warn">${escapeHtml(data.pendingLabel)}</div>`
      : '';
    const extraMeta = [data.recordedTime, data.topic].filter(Boolean).join(' · ');

    return `
      <div class="nsa-pop-top nsa-pop-${meta.cls}">
        <span class="nsa-pop-status-badge"><span class="nsa-pop-dot"></span>${escapeHtml(meta.label)}</span>
        <span class="nsa-pop-datetime">${escapeHtml(data.dateLabel)} · ${escapeHtml(data.timeLabel)}</span>
      </div>
      <div class="nsa-pop-body">
        <div class="nsa-pop-title">${escapeHtml(data.courseFull)}${data.batch ? ` <span class="nsa-pop-batch">(${escapeHtml(data.batch)})</span>` : ''}</div>
        <div class="nsa-pop-type">${escapeHtml(data.loadType)}${extraMeta ? ` · ${escapeHtml(extraMeta)}` : ''}</div>
        <div class="nsa-pop-msg nsa-pop-msg-${meta.cls}">${escapeHtml(meta.msg)}</div>
        ${statsHtml}
        ${pendingHtml}
        ${data.clickable ? `<div class="nsa-pop-hint">Click box to open attendance details &amp; simulator</div>` : ''}
      </div>
    `;
  }

  function attachGridHoverPopover(containerEl, mountParent) {
    if (!containerEl || containerEl.__nsaHoverBound) return;
    containerEl.__nsaHoverBound = true;

    const host = mountParent || document.body;
    let popEl = document.getElementById('nsa-tt-hover-popover');
    if (!popEl) {
      popEl = document.createElement('div');
      popEl.id = 'nsa-tt-hover-popover';
      popEl.className = 'nsa-tt-hover-popover';
      popEl.setAttribute('role', 'tooltip');
      host.appendChild(popEl);
    }

    let lastTouchTime = 0;
    let activeTarget = null;
    let showTimer = null;

    const isMouseDevice = (e) => {
      if (Date.now() - lastTouchTime < 900) return false;
      if (e && e.pointerType && e.pointerType !== 'mouse') return false;
      if (window.matchMedia && !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return false;
      return true;
    };

    const hide = () => {
      clearTimeout(showTimer);
      activeTarget = null;
      popEl.classList.remove('visible');
    };

    const positionNear = (targetEl) => {
      const rect = targetEl.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;

      popEl.style.left = '0px';
      popEl.style.top = '0px';
      const popRect = popEl.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const gap = 10;

      let left = rect.left + (rect.width / 2) - (popRect.width / 2);
      left = Math.max(12, Math.min(vw - popRect.width - 12, left));

      let top = rect.top - popRect.height - gap;
      let placeBelow = false;
      if (top < 12) {
        top = rect.bottom + gap;
        placeBelow = true;
      }
      if (top + popRect.height > vh - 12) {
        top = Math.max(12, vh - popRect.height - 12);
      }

      popEl.classList.toggle('below', placeBelow);
      popEl.style.left = `${Math.round(left)}px`;
      popEl.style.top = `${Math.round(top)}px`;
    };

    document.addEventListener('touchstart', () => {
      lastTouchTime = Date.now();
      hide();
    }, { passive: true });

    containerEl.addEventListener('pointerover', (e) => {
      if (!isMouseDevice(e)) return;
      const target = e.target.closest('[data-tt-hover]');
      if (!target) return;
      if (target === activeTarget) return;

      activeTarget = target;
      clearTimeout(showTimer);
      const raw = target.getAttribute('data-tt-hover');
      if (!raw) return;

      showTimer = setTimeout(() => {
        if (activeTarget !== target) return;
        try {
          const data = JSON.parse(raw);
          popEl.innerHTML = renderHoverPopoverHTML(data);
          popEl.classList.add('visible');
          positionNear(target);
        } catch (err) {
          hide();
        }
      }, 90);
    });

    containerEl.addEventListener('pointerout', (e) => {
      if (!activeTarget) return;
      const toEl = e.relatedTarget;
      if (toEl && activeTarget.contains(toEl)) return;
      const nextTarget = toEl && toEl.closest ? toEl.closest('[data-tt-hover]') : null;
      if (nextTarget === activeTarget) return;
      hide();
    });

    containerEl.addEventListener('scroll', hide, { passive: true, capture: true });
    containerEl.addEventListener('mousedown', hide, { passive: true });
    window.addEventListener('resize', hide, { passive: true });
  }

  const REMOTE_INDEX_URL = 'https://raw.githubusercontent.com/Shrey113/Nirma-Smart-Attendance/main/timetables/index.json';
  const REMOTE_BASE_URL = 'https://raw.githubusercontent.com/Shrey113/Nirma-Smart-Attendance/main/timetables/';

  function normalizeSubjectKey(name) {
    return String(name || '')
      .toLowerCase()
      .replace(/\((lecture|practical|lab|tutorial)[^)]*\)/gi, ' ')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  function matchRemoteTimetables(localRecords, indexList) {
    if (!Array.isArray(localRecords) || !Array.isArray(indexList) || localRecords.length === 0) {
      return [];
    }
    const localSet = new Set(
      localRecords
        .map(r => normalizeSubjectKey(r && (r.subject || r.name || r.courseName)))
        .filter(Boolean)
    );
    if (localSet.size === 0) return [];

    const matches = [];
    for (const entry of indexList) {
      if (!entry || !entry.file_name || !Array.isArray(entry.subjects) || entry.subjects.length === 0) {
        continue;
      }
      const remoteSet = new Set(entry.subjects.map(normalizeSubjectKey).filter(Boolean));
      if (remoteSet.size === 0) continue;

      let hit = 0;
      for (const s of localSet) {
        if (remoteSet.has(s)) {
          hit++;
        } else {
          for (const rs of remoteSet) {
            if ((s.length >= 4 && rs.includes(s)) || (rs.length >= 4 && s.includes(rs))) {
              hit++;
              break;
            }
          }
        }
      }
      const denom = Math.max(localSet.size, remoteSet.size);
      const score = denom > 0 ? hit / denom : 0;
      if (score >= 0.70) {
        matches.push({ entry, score });
      }
    }
    matches.sort((a, b) => b.score - a.score);
    return matches;
  }

  async function fetchRemoteIndex() {
    const res = await fetch(REMOTE_INDEX_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error('Failed to fetch timetable index');
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  }

  async function fetchRemoteTimetable(fileName) {
    const cleanFile = String(fileName || '').replace(/^\/+/, '');
    if (!cleanFile) throw new Error('Invalid timetable file name');
    const res = await fetch(REMOTE_BASE_URL + encodeURIComponent(cleanFile), { cache: 'no-store' });
    if (!res.ok) throw new Error('Failed to fetch timetable JSON');
    return await res.json();
  }

  return {
    WEEKDAYS,
    escapeHtml,
    formatSyncAge,
    buildSessionLookup,
    computeCoursePendingStats,
    resolveEffectiveSyncStatus,
    renderSyncFooterHTML,
    attachGridHoverPopover,
    validateTimetableSchema,
    buildPrompt,
    renderTimetableGridHTML,
    renderCalendarViewHTML,
    matchRemoteTimetables,
    fetchRemoteIndex,
    fetchRemoteTimetable
  };
});

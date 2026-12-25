/**
 * Nirma Smart Attendance - Marks, SGPA and CGPA
 * Reads the student's own marks and results from the portal and draws the marks popup.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./timetable.js'));
  } else {
    root.MarksUtils = factory(root.TimetableUtils);
  }
})(typeof self !== 'undefined' ? self : this, function (portal) {
  'use strict';

  const MARKS_PATH = '/Examination/StudentExamMarksDetail.aspx';
  const RESULTS_PATH = '/Examination/StudentResultDetail.aspx';
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const TYPE_LABELS = { CE: 'Continuous Evaluation', LPW: 'Lab / Practical Work', SEE: 'Semester End Exam' };
  const esc = portal.escapeHtml;

  const cellText = cell => String((cell && cell.textContent) || '').replace(/\s+/g, ' ').trim();
  const formatNumber = value => (/^\d+(\.\d+)?$/.test(value) ? String(Number(value)) : String(value || '-'));

  /** Rows of the first table that has every wanted column, as objects keyed like `columns`. */
  function readTable(doc, columns) {
    for (const table of Array.from(doc.querySelectorAll('table'))) {
      if (!table.rows || table.rows.length === 0) continue;
      const headers = Array.from(table.rows[0].cells).map(c => cellText(c).toLowerCase());
      const index = {};
      Object.entries(columns).forEach(([key, name]) => {
        index[key] = headers.findIndex(h => h.startsWith(name));
      });
      if (Object.values(index).some(i => i === -1)) continue;
      return Array.from(table.rows).slice(1)
        .filter(row => row.cells.length >= headers.length)
        .map(row => {
          const out = {};
          Object.keys(index).forEach(key => { out[key] = cellText(row.cells[index[key]]); });
          return out;
        });
    }
    return [];
  }

  /**
   * Combine the portal's two reports. "Component Result" holds its official overall out of 100
   * for each exam type; "Detail Result" holds the single exams. Nothing is estimated here.
   */
  function parseMarks(detailDoc, componentDoc) {
    const courses = {};
    const courseOf = (code, name) => {
      const key = code.toUpperCase();
      courses[key] = courses[key] || { name, overall: {}, items: [] };
      return courses[key];
    };
    readTable(componentDoc, { code: 'course code', course: 'course name', type: 'exam type', overall: 'overall marks' }).forEach(r => {
      if (r.code && r.type && r.overall) courseOf(r.code, r.course).overall[r.type.toUpperCase()] = r.overall;
    });
    readTable(detailDoc, {
      code: 'course code', course: 'course name', type: 'exam type', date: 'exam date', name: 'exam name',
      obtained: 'obtained marks', total: 'total marks'
    }).forEach(({ code, course, ...item }) => {
      if (code && item.type) courseOf(code, course).items.push({ ...item, type: item.type.toUpperCase() });
    });
    return courses;
  }

  /** Declared results, oldest first as the portal lists them: [{ semester, sgpa, cgpa }] */
  function parseResults(doc) {
    return readTable(doc, { semester: 'semester', sgpa: 'sgpa', cgpa: 'cgpa' })
      .filter(r => r.semester && /\d/.test(r.sgpa));
  }

  async function loadPage(body, path = MARKS_PATH) {
    const res = await fetch(path, body
      ? { method: 'POST', body, credentials: 'same-origin' }
      : { credentials: 'same-origin' });
    if (!res.ok) throw new Error(`Portal returned ${res.status}`);
    return new DOMParser().parseFromString(await res.text(), 'text/html');
  }

  /**
   * Load marks for a term (e.g. "Technology2026-27ODD"). Throws if the portal cannot be read,
   * so saved marks are only replaced by a real answer; no marks yet gives an empty `courses`.
   */
  async function fetchMarks(termText) {
    let page = await loadPage();
    const findTerm = () => portal.listTermOptions(portal.findTermSelect(page)).find(t => t.text === termText);

    if (!findTerm()) {
      // Terms are listed only after an institute is chosen.
      const select = page.querySelector('select');
      const institutes = Array.from((select && select.options) || [])
        .filter(o => o.value && o.value !== '0' && o.text.trim().toLowerCase() !== 'select');
      const institute = institutes.find(o => termText.startsWith(o.text.trim())) || institutes[0];
      if (!institute) throw new Error('Marks form not found');
      const body = new FormData(page.querySelector('form'));
      body.set(select.name, institute.value);
      body.set('__EVENTTARGET', select.name);
      page = await loadPage(body);
    }

    const term = findTerm();
    const radios = Array.from(page.querySelectorAll('input[type="radio"]'));
    const generate = Array.from(page.querySelectorAll('input[type="submit"]'))
      .find(b => String(b.value || '').trim().toLowerCase() === 'generate');
    if (!term || radios.length < 2 || !generate) throw new Error('Marks form not found');

    const report = radio => {
      const body = new FormData(page.querySelector('form'));
      body.set(portal.findTermSelect(page).name, term.value);
      body.set(radio.name, radio.value);
      body.set(generate.name, generate.value);
      return loadPage(body);
    };
    const detail = await report(radios[0]);
    const component = await report(radios[1]);
    if (!portal.findTermSelect(detail) || !portal.findTermSelect(component)) {
      throw new Error('Unexpected marks page');
    }
    // Results are extra: keep the marks even if that page fails (null means "could not read").
    const results = await loadPage(null, RESULTS_PATH).then(parseResults).catch(() => null);
    return { term: term.text, updatedAt: new Date().toISOString(), results, courses: parseMarks(detail, component) };
  }

  /** "OOP_CE_Sessional_IR_2026" -> "Sessional": drop parts the drawer already shows. */
  function cleanExamName(name, rec, type) {
    const escapeRegex = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    let out = String(name || '');
    [rec.courseCode, rec.courseName].filter(part => part && part.length > 3).forEach(part => {
      out = out.replace(new RegExp(escapeRegex(part), 'ig'), ' ');
    });
    const noise = [rec.courseShortName, type, 'IR'].filter(Boolean).map(s => s.toUpperCase());
    out = out.replace(/_/g, ' ').split(/\s+/)
      .filter(w => w && !noise.includes(w.toUpperCase()) && !/^20\d{2}$/.test(w))
      .join(' ').replace(/^[\s-]+|[\s-]+$/g, '');
    return out || String(name || 'Exam');
  }

  /** Portal exam dates are MM/DD/YYYY. */
  function formatExamDate(value) {
    const m = String(value || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    return m && MONTHS[m[1] - 1] ? `${Number(m[2])} ${MONTHS[m[1] - 1]} ${m[3]}` : String(value || '');
  }

  const REFRESH_ICON = '<svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path></svg>';

  /** Status pill in the popup footer, styled like the timetable one. */
  function renderSyncHTML(marks, { loading = false, error = '' } = {}) {
    if (loading) {
      return '<div class="nsa-cal-sync-pill"><span class="nsa-cal-spinner-sm" aria-hidden="true"></span><span>Syncing marks...</span></div>';
    }
    const text = error || (marks ? `Synced ${portal.formatSyncAge(marks.updatedAt)}` : 'Not synced');
    const ok = marks && !error;
    return `
      <div class="nsa-cal-sync-pill${ok ? '' : ' is-warn'}">
        <span class="nsa-cal-sync-dot ${ok ? 'ok' : 'warn'}"></span>
        <span>${esc(text)}</span>
        <button type="button" class="nsa-cal-sync-refresh-btn" data-marks-sync title="Sync marks from MIS" aria-label="Sync marks from MIS">${REFRESH_ICON}</button>
      </div>
    `;
  }

  function renderResultsHTML(results) {
    const latest = results && results[results.length - 1];
    const stat = (label, value) => `
      <div class="nsa-marks-stat">
        <span>${label}</span>
        <strong${value ? '' : ' class="nsa-marks-none"'}>${value ? esc(value) : 'Not declared'}</strong>
      </div>`;
    const history = results && results.length > 1
      ? `<div>${results.map(r => `
          <div class="nsa-marks-item">
            <span class="nsa-marks-name">${esc(r.semester)}</span>
            <span class="nsa-marks-score"><small>SGPA</small> ${esc(r.sgpa)} <small>CGPA</small> ${esc(r.cgpa || '-')}</span>
          </div>`).join('')}</div>`
      : '';
    return `
      <div class="nsa-marks-stats">
        ${stat(latest ? `SGPA, ${esc(latest.semester)}` : 'SGPA', latest && latest.sgpa)}
        ${stat('CGPA', latest && latest.cgpa)}
      </div>
      ${results === null ? '<div class="nsa-marks-empty">Could not read SGPA and CGPA from MIS this time.</div>' : ''}
      ${history}
    `;
  }

  // --- SGPA estimate -------------------------------------------------------------------------
  // Rules: Nirma University Handbook I, Chapter 5, Academic Regulations for MCA (2-Year),
  // R.13 (marks to grade), R.10 (grade to points), R.15 (passing), R.16 (SPI, now shown as SGPA).
  const HANDBOOK_URL = 'https://nirmawebsite.s3.ap-south-1.amazonaws.com/wp-content/uploads/2025/02/Handbook-I-on-240322-for-print-Mandatory-Regulatory-Statutory-Provisions.pdf';
  const GRADES = [
    { min: 90, grade: 'A+', points: 10 },
    { min: 80, grade: 'A', points: 9 },
    { min: 70, grade: 'B+', points: 8 },
    { min: 60, grade: 'B', points: 7 },
    { min: 50, grade: 'C+', points: 6 }
  ];
  const FAIL = { grade: 'FF', points: 0 };
  // CE from 45 can pass by gracing (R.15.2), so only a lower CE fails the course here.
  const PASS_MARKS = { CE: 45, LPW: 50, SEE: 50 };

  // Credits printed in the published MCA Semester I scheme (3MCA101 to 3MCA106). The 2026 scheme is
  // not online, so these are only starting values for MCA course codes and the student can edit them.
  const MCA_COURSE = /^6CS1\d\d/;
  const MCA_CREDITS = {
    'object oriented programming': 3,
    'data structures': 4,
    'operating system': 4,
    'database management system': 4,
    'computer networks': 4,
    'web technology': 2
  };
  // Weights are not published for MCA; 30/30/40 is what the institute's B.Tech scheme uses.
  const DEFAULT_PLAN = { see: 70, weights: { CE: 30, LPW: 30, SEE: 40 }, courses: {} };
  const PLAN_LIMITS = { see: 100, credits: 40, weight: 100 };

  function normalizePlan(plan) {
    const saved = plan || {};
    return {
      see: saved.see ?? DEFAULT_PLAN.see,
      weights: { ...DEFAULT_PLAN.weights, ...saved.weights },
      courses: { ...saved.courses }
    };
  }

  /** New plan after the student edits one calculator field. An empty field goes back to the default. */
  function editPlan(plan, { field, key, value }) {
    const next = normalizePlan(plan);
    const text = String(value).trim();
    const number = text === '' || !Number.isFinite(Number(text))
      ? undefined
      : Math.min(PLAN_LIMITS[field === 'seeAll' ? 'see' : field], Math.max(0, Number(text)));
    if (field === 'seeAll') next.see = number ?? DEFAULT_PLAN.see;
    else if (field === 'weight') next.weights[key] = number ?? DEFAULT_PLAN.weights[key];
    else next.courses[key] = { ...next.courses[key], [field]: number };
    return next;
  }

  function estimateCourse(code, course, plan) {
    const edits = plan.courses[code] || {};
    const marks = {};
    Object.keys(TYPE_LABELS).forEach(type => {
      const value = parseFloat(course.overall[type]);
      if (Number.isFinite(value)) marks[type] = value;
    });
    const hasSee = 'SEE' in marks;
    // A lab-only course has no end-sem exam unless the student types a mark for it.
    const labOnly = !('CE' in course.overall) && !course.items.some(i => i.type === 'CE');
    if (!hasSee) {
      const expected = edits.see ?? (labOnly ? undefined : plan.see);
      if (expected !== undefined) marks.SEE = expected;
    }

    const types = Object.keys(marks);
    const weight = types.reduce((sum, type) => sum + plan.weights[type], 0);
    const total = weight ? types.reduce((sum, type) => sum + marks[type] * plan.weights[type], 0) / weight : null;
    const failed = types.some(type => marks[type] < PASS_MARKS[type]);
    // toFixed drops float noise such as 79.99999999999999.
    const grade = total === null ? null
      : (!failed && GRADES.find(g => Number(total.toFixed(6)) >= g.min)) || FAIL;
    const name = String(course.name || '').toLowerCase().trim();
    const defaultCredits = (MCA_COURSE.test(code) && MCA_CREDITS[name]) || 0;
    const credits = edits.credits ?? defaultCredits;
    return { code, name: course.name || code, credits, defaultCredits, total, grade, hasSee, labOnly, see: marks.SEE, typedSee: edits.see };
  }

  /** SGPA = sum(credits x grade points) / sum(credits), over courses that carry credits. */
  function estimateSgpa(marks, savedPlan) {
    const plan = normalizePlan(savedPlan);
    const rows = Object.entries((marks && marks.courses) || {}).map(([code, course]) => estimateCourse(code, course, plan));
    const counted = rows.filter(r => r.credits > 0 && r.grade);
    const credits = counted.reduce((sum, r) => sum + r.credits, 0);
    const points = counted.reduce((sum, r) => sum + r.credits * r.grade.points, 0);
    return { plan, rows, credits, points, sgpa: credits ? (points / credits).toFixed(2) : null };
  }

  const totalText = row => (!row.credits ? 'Not counted' : row.total === null ? 'No marks yet' : `Total ${Number(row.total.toFixed(1))}`);
  const pointsText = row => (row.credits && row.grade ? `${row.grade.grade} (${row.grade.points})` : '-');
  const workingText = est => (est.sgpa
    ? `${formatNumber(String(Number(est.points.toFixed(2))))} grade points ÷ ${est.credits} credits`
    : 'Add credits to see your SGPA');

  function renderEstimateHTML(marks, savedPlan) {
    const est = estimateSgpa(marks, savedPlan);
    const { plan } = est;
    const input = (field, key, value, label, extra = '') =>
      `<input type="number" inputmode="decimal" min="0" max="${PLAN_LIMITS[field]}" step="any" class="nsa-marks-input" data-plan="${field}" data-key="${esc(key)}" value="${esc(value ?? '')}" aria-label="${esc(label)}" ${extra}>`;
    return `
      <div>
        <div class="nsa-marks-title">SGPA estimate <small>not official</small></div>
        <div class="nsa-marks-stat" role="status">
          <strong data-calc="sgpa">${est.sgpa || '-'}</strong>
          <span data-calc="working">${esc(workingText(est))}</span>
        </div>
        <label class="nsa-marks-range">
          <span>If I score <b data-calc="seeAll">${plan.see}</b> in every end-sem exam (SEE)</span>
          <input type="range" min="0" max="100" step="1" value="${plan.see}" data-plan="seeAll">
        </label>
        <div class="nsa-marks-row nsa-marks-head"><span>Subject</span><span>Credits</span><span>SEE</span><span>Grade</span></div>
        ${est.rows.map(row => `
          <div class="nsa-marks-row${row.credits > 0 ? '' : ' is-skipped'}" data-row="${esc(row.code)}">
            <span class="nsa-marks-name">${esc(row.name)}<small data-calc="total">${totalText(row)}</small></span>
            ${input('credits', row.code, row.credits, `Credits for ${row.name}`, `placeholder="${row.defaultCredits}"`)}
            ${row.hasSee
              ? `<span title="From MIS">${esc(formatNumber(String(row.see)))}</span>`
              : input('see', row.code, row.typedSee, `Expected SEE marks for ${row.name}`, `placeholder="${row.labOnly ? 'none' : plan.see}"${row.labOnly ? ' data-lab-only' : ''}`)}
            <span data-calc="grade">${pointsText(row)}</span>
          </div>`).join('')}
        <details class="nsa-marks-course" data-code="how">
          <summary><span class="nsa-marks-name">How Nirma calculates this</span></summary>
          <ol class="nsa-marks-steps">
            <li>CE, LPW and SEE are joined into one total out of 100, using the weights of the subject.</li>
            <li>The total gives a grade, and each grade has points:
              <span class="nsa-marks-grades">${GRADES.map(g => `<span>${g.min}+ <b>${g.grade}</b> ${g.points}</span>`).join('')}<span>Below 50 <b>FF</b> 0</span></span></li>
            <li><b>SGPA</b> = sum of (credits × points) ÷ sum of credits, for one semester.</li>
            <li><b>CGPA</b> = the same sum over all semesters so far. In the first semester it equals SGPA.</li>
          </ol>
          <div class="nsa-marks-weights">Weights %
            ${Object.keys(TYPE_LABELS).map(type => `<label>${type} ${input('weight', type, plan.weights[type], `${TYPE_LABELS[type]} weight`, `placeholder="${DEFAULT_PLAN.weights[type]}"`)}</label>`).join('')}
          </div>
          <div class="nsa-marks-empty">
            Grades and formula: <a href="${HANDBOOK_URL}" target="_blank" rel="noopener noreferrer">Nirma Handbook I, MCA (2-year)</a>, rules 10, 13, 15 and 16.
            You also need 50 in LPW and in SEE to pass a subject.
            Credits come from the older MCA scheme and weights from the B.Tech scheme, because the 2026 MCA scheme is not online. Check them with your department.
            Nirma can also move the grade cut-offs based on how the whole class did, so your real grade may differ.
            Subjects with 0 credits are not counted.
          </div>
        </details>
      </div>
    `;
  }

  /** Refresh the calculated numbers in place, so the field being typed in keeps its focus. */
  function updateEstimate(body, marks, savedPlan) {
    const est = estimateSgpa(marks, savedPlan);
    const set = (scope, name, text) => {
      const el = scope.querySelector(`[data-calc="${name}"]`);
      if (el) el.textContent = text;
    };
    set(body, 'sgpa', est.sgpa || '-');
    set(body, 'working', workingText(est));
    set(body, 'seeAll', est.plan.see);
    body.querySelectorAll('[data-row]').forEach(el => {
      const row = est.rows.find(r => r.code === el.dataset.row);
      if (!row) return;
      set(el, 'total', totalText(row));
      set(el, 'grade', pointsText(row));
      el.classList.toggle('is-skipped', !(row.credits > 0));
      const see = el.querySelector('[data-plan="see"]:not([data-lab-only])');
      if (see) see.placeholder = est.plan.see;
    });
  }

  function renderCourseHTML(code, course, records) {
    const rec = (records || []).find(r => String(r.courseCode || '').toUpperCase() === code) || {};
    const naming = { courseCode: code, courseName: course.name, courseShortName: rec.courseShortName };
    const types = Array.from(new Set([...Object.keys(course.overall), ...course.items.map(i => i.type)])).sort();
    const scores = types.map(type => `
      <span class="nsa-marks-chip" title="${esc(TYPE_LABELS[type] || type)}"><small>${esc(type)}</small> ${
        type in course.overall ? esc(formatNumber(course.overall[type])) : '-'}</span>`).join('');
    const exams = types.map(type => course.items.filter(i => i.type === type).map(i => `
      <div class="nsa-marks-item">
        <span class="nsa-marks-name" title="${esc(i.name)}">${esc(cleanExamName(i.name, naming, type))}<small>${esc(type)}, ${esc(formatExamDate(i.date))}</small></span>
        <span class="nsa-marks-score">${esc(formatNumber(i.obtained))}<small>/${esc(formatNumber(i.total))}</small></span>
      </div>`).join('')).join('');
    return `
      <details class="nsa-marks-course" data-code="${esc(code)}">
        <summary><span class="nsa-marks-name">${esc(course.name || code)}</span>${scores}</summary>
        ${exams || '<div class="nsa-marks-empty">No single exams listed.</div>'}
      </details>
    `;
  }

  /** Popup body. `loading` only matters before the first sync; later syncs keep the old marks visible. */
  function renderBodyHTML(marks, records, { loading = false, plan = null } = {}) {
    if (!marks) {
      return `<div class="nsa-marks-empty nsa-marks-first">${loading
        ? 'Loading your marks from MIS...'
        : 'No marks loaded yet. Generate your attendance report, then press sync.'}</div>`;
    }
    const courses = Object.entries(marks.courses || {});
    return `
      ${renderResultsHTML(marks.results)}
      ${courses.length ? renderEstimateHTML(marks, plan) : ''}
      <div>
        <div class="nsa-marks-title">Internal marks <small>out of 100</small></div>
        ${courses.length
          ? courses.map(([code, course]) => renderCourseHTML(code, course, records)).join('')
          : '<div class="nsa-marks-empty">MIS has no internal marks for this term yet.</div>'}
      </div>
    `;
  }

  return { fetchMarks, parseMarks, parseResults, estimateSgpa, editPlan, updateEstimate, renderBodyHTML, renderSyncHTML };
});

/**
 * Nirma Smart Attendance - Storage Utility
 * Handles persistence for targets, preferences, and offline cache using chrome.storage.local
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.AttendanceStorage = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const STORAGE_KEYS = {
    TARGET_PERCENTAGE: 'nsa_target_percentage',
    ATTENDANCE_CACHE: 'nsa_attendance_cache',
    LAST_UPDATED: 'nsa_last_updated',
    SETTINGS: 'nsa_settings',
    COURSE_DETAILS: 'nsa_course_details',
    TIMETABLE: 'nsa_timetable_json',
    SELECTED_BATCH: 'nsa_selected_batch',
    SERVER_TIME_OFFSET: 'nsa_server_time_offset',
    TIMETABLE_NAME_MODE: 'nsa_timetable_name_mode',
    TIMETABLE_SHOW_ROOM: 'nsa_timetable_show_room',
    SYNC_STATUS: 'nsa_sync_status',
    MARKS: 'nsa_marks',
    SGPA_PLAN: 'nsa_sgpa_plan'
  };

  const DEFAULT_SETTINGS = {
    targetPercentage: 85,
    autoOpenDrawer: false,
    showBadgesInTable: true,
    compactView: false
  };

  const isChromeStorageAvailable = () => {
    try {
      return typeof chrome !== 'undefined' &&
        chrome.runtime &&
        Boolean(chrome.runtime.id) &&
        chrome.storage &&
        Boolean(chrome.storage.local);
    } catch (e) {
      return false;
    }
  };

  async function safeStorageGet(keys) {
    if (isChromeStorageAvailable()) {
      try {
        return await chrome.storage.local.get(keys);
      } catch (e) {
        // Fallback to localStorage if extension context was invalidated on reload
      }
    }
    const out = {};
    (Array.isArray(keys) ? keys : [keys]).forEach(k => {
      try {
        const raw = localStorage.getItem(k);
        if (raw !== null) {
          try {
            out[k] = JSON.parse(raw);
          } catch (parseErr) {
            out[k] = raw;
          }
        }
      } catch (e) {}
    });
    return out;
  }

  async function safeStorageSet(items) {
    if (isChromeStorageAvailable()) {
      try {
        await chrome.storage.local.set(items);
        return;
      } catch (e) {
        // Fallback to localStorage if extension context was invalidated on reload
      }
    }
    Object.entries(items || {}).forEach(([k, v]) => {
      try {
        localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
      } catch (e) {}
    });
  }

  const Storage = {
    /**
     * Get user target percentage (default: 85)
     */
    async getTargetPercentage() {
      const res = await safeStorageGet([STORAGE_KEYS.TARGET_PERCENTAGE]);
      return Number(res[STORAGE_KEYS.TARGET_PERCENTAGE]) || DEFAULT_SETTINGS.targetPercentage;
    },

    /**
     * Set user target percentage
     */
    async setTargetPercentage(target) {
      const num = Number(target) || 75;
      await safeStorageSet({ [STORAGE_KEYS.TARGET_PERCENTAGE]: num });
      return num;
    },

    /**
     * Cache extracted attendance records
     */
    async saveAttendanceData(records) {
      const payload = {
        [STORAGE_KEYS.ATTENDANCE_CACHE]: records,
        [STORAGE_KEYS.LAST_UPDATED]: new Date().toISOString()
      };
      await safeStorageSet(payload);
    },

    /**
     * Get cached attendance data
     */
    async getAttendanceData() {
      const res = await safeStorageGet([
        STORAGE_KEYS.ATTENDANCE_CACHE,
        STORAGE_KEYS.LAST_UPDATED
      ]);
      return {
        records: res[STORAGE_KEYS.ATTENDANCE_CACHE] || [],
        lastUpdated: res[STORAGE_KEYS.LAST_UPDATED] || null
      };
    },

    /**
     * Get settings
     */
    async getSettings() {
      const res = await safeStorageGet([STORAGE_KEYS.SETTINGS]);
      return Object.assign({}, DEFAULT_SETTINGS, res[STORAGE_KEYS.SETTINGS] || {});
    },

    /**
     * Save settings
     */
    async saveSettings(newSettings) {
      const current = await this.getSettings();
      const merged = Object.assign({}, current, newSettings);
      await safeStorageSet({ [STORAGE_KEYS.SETTINGS]: merged });
      return merged;
    },

    /**
     * Save parsed Details view metadata for a specific course
     */
    async saveCourseDetails(subjectId, details) {
      if (!subjectId || !details) return {};
      const current = await this.getCourseDetails();
      current[subjectId] = details;
      await safeStorageSet({ [STORAGE_KEYS.COURSE_DETAILS]: current });
      return current;
    },

    /**
     * Get all saved per-course Details metadata
     */
    async getCourseDetails() {
      const res = await safeStorageGet([STORAGE_KEYS.COURSE_DETAILS]);
      return res[STORAGE_KEYS.COURSE_DETAILS] || {};
    },

    /**
     * Save parsed weekly timetable JSON
     */
    async saveTimetable(timetableObj) {
      const payload = {
        data: timetableObj,
        updatedAt: new Date().toISOString()
      };
      await safeStorageSet({ [STORAGE_KEYS.TIMETABLE]: payload });
      return payload;
    },

    /**
     * Get saved weekly timetable JSON
     */
    async getTimetable() {
      const res = await safeStorageGet([STORAGE_KEYS.TIMETABLE]);
      return res[STORAGE_KEYS.TIMETABLE] || null;
    },

    /**
     * Save marks: { term, updatedAt, results, courses }
     */
    async saveMarks(marks) {
      await safeStorageSet({ [STORAGE_KEYS.MARKS]: marks });
      return marks;
    },

    /**
     * Get saved marks, or null
     */
    async getMarks() {
      const res = await safeStorageGet([STORAGE_KEYS.MARKS]);
      return res[STORAGE_KEYS.MARKS] || null;
    },

    /**
     * Save what the student typed in the SGPA estimate: { see, weights, courses }
     */
    async saveSgpaPlan(plan) {
      await safeStorageSet({ [STORAGE_KEYS.SGPA_PLAN]: plan });
      return plan;
    },

    /**
     * Get the saved SGPA estimate inputs, or null
     */
    async getSgpaPlan() {
      const res = await safeStorageGet([STORAGE_KEYS.SGPA_PLAN]);
      return res[STORAGE_KEYS.SGPA_PLAN] || null;
    },

    /**
     * Save selected practical batch preference (e.g. "ALL", "A1", "A2")
     */
    async saveSelectedBatch(batch) {
      const val = String(batch || 'ALL');
      await safeStorageSet({ [STORAGE_KEYS.SELECTED_BATCH]: val });
      return val;
    },

    /**
     * Get selected practical batch preference (default: "ALL")
     */
    async getSelectedBatch() {
      const res = await safeStorageGet([STORAGE_KEYS.SELECTED_BATCH]);
      return res[STORAGE_KEYS.SELECTED_BATCH] || 'ALL';
    },

    /**
     * Save server-to-local time offset from Nirma MIS HTTP Date header
     */
    async saveServerTimeOffset(serverDateHeader) {
      if (!serverDateHeader) return 0;
      const serverMs = Date.parse(serverDateHeader);
      if (isNaN(serverMs)) return 0;
      const offsetMs = serverMs - Date.now();
      await safeStorageSet({ [STORAGE_KEYS.SERVER_TIME_OFFSET]: offsetMs });
      return offsetMs;
    },

    /**
     * Get current Date adjusted by cached server time offset
     */
    async getServerNow() {
      const res = await safeStorageGet([STORAGE_KEYS.SERVER_TIME_OFFSET]);
      const offsetMs = Number(res[STORAGE_KEYS.SERVER_TIME_OFFSET]) || 0;
      return new Date(Date.now() + offsetMs);
    },

    /**
     * Save timetable display name mode ("short" | "full"), default "short"
     */
    async saveTimetableNameMode(mode) {
      const val = mode === 'full' ? 'full' : 'short';
      await safeStorageSet({ [STORAGE_KEYS.TIMETABLE_NAME_MODE]: val });
      return val;
    },

    /**
     * Get timetable display name mode (default "short")
     */
    async getTimetableNameMode() {
      const res = await safeStorageGet([STORAGE_KEYS.TIMETABLE_NAME_MODE]);
      return res[STORAGE_KEYS.TIMETABLE_NAME_MODE] === 'full' ? 'full' : 'short';
    },

    /**
     * Save whether the timetable shows the room of each class
     */
    async saveTimetableShowRoom(show) {
      await safeStorageSet({ [STORAGE_KEYS.TIMETABLE_SHOW_ROOM]: Boolean(show) });
      return Boolean(show);
    },

    /**
     * Get whether the timetable shows the room of each class (default true)
     */
    async getTimetableShowRoom() {
      const res = await safeStorageGet([STORAGE_KEYS.TIMETABLE_SHOW_ROOM]);
      return res[STORAGE_KEYS.TIMETABLE_SHOW_ROOM] !== false;
    },

    /**
     * Save live Details sync status (0-100% progress, lastSyncedAt, counts)
     */
    async saveSyncStatus(statusObj) {
      const current = await this.getSyncStatus();
      const merged = Object.assign({}, current, statusObj || {});
      await safeStorageSet({ [STORAGE_KEYS.SYNC_STATUS]: merged });
      return merged;
    },

    /**
     * Get live Details sync status
     */
    async getSyncStatus() {
      const res = await safeStorageGet([STORAGE_KEYS.SYNC_STATUS]);
      return res[STORAGE_KEYS.SYNC_STATUS] || {
        status: 'idle',
        progress: 0,
        completedCourses: 0,
        totalCourses: 0,
        failedCourses: 0,
        currentCourseName: '',
        lastSyncedAt: null
      };
    }
  };

  return Storage;
});

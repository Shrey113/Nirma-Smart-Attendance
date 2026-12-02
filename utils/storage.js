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
    TIMETABLE_NAME_MODE: 'nsa_timetable_name_mode'
  };

  const DEFAULT_SETTINGS = {
    targetPercentage: 85,
    autoOpenDrawer: false,
    showBadgesInTable: true,
    compactView: false
  };

  const isChromeStorageAvailable = () => {
    return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  };

  const Storage = {
    /**
     * Get user target percentage (default: 85)
     */
    async getTargetPercentage() {
      if (isChromeStorageAvailable()) {
        const res = await chrome.storage.local.get([STORAGE_KEYS.TARGET_PERCENTAGE]);
        return Number(res[STORAGE_KEYS.TARGET_PERCENTAGE]) || DEFAULT_SETTINGS.targetPercentage;
      }
      const val = localStorage.getItem(STORAGE_KEYS.TARGET_PERCENTAGE);
      return Number(val) || DEFAULT_SETTINGS.targetPercentage;
    },

    /**
     * Set user target percentage
     */
    async setTargetPercentage(target) {
      const num = Number(target) || 75;
      if (isChromeStorageAvailable()) {
        await chrome.storage.local.set({ [STORAGE_KEYS.TARGET_PERCENTAGE]: num });
      } else {
        localStorage.setItem(STORAGE_KEYS.TARGET_PERCENTAGE, String(num));
      }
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
      if (isChromeStorageAvailable()) {
        await chrome.storage.local.set(payload);
      } else {
        localStorage.setItem(STORAGE_KEYS.ATTENDANCE_CACHE, JSON.stringify(records));
        localStorage.setItem(STORAGE_KEYS.LAST_UPDATED, payload[STORAGE_KEYS.LAST_UPDATED]);
      }
    },

    /**
     * Get cached attendance data
     */
    async getAttendanceData() {
      if (isChromeStorageAvailable()) {
        const res = await chrome.storage.local.get([
          STORAGE_KEYS.ATTENDANCE_CACHE,
          STORAGE_KEYS.LAST_UPDATED
        ]);
        return {
          records: res[STORAGE_KEYS.ATTENDANCE_CACHE] || [],
          lastUpdated: res[STORAGE_KEYS.LAST_UPDATED] || null
        };
      }
      const raw = localStorage.getItem(STORAGE_KEYS.ATTENDANCE_CACHE);
      const lastUpdated = localStorage.getItem(STORAGE_KEYS.LAST_UPDATED);
      return {
        records: raw ? JSON.parse(raw) : [],
        lastUpdated
      };
    },

    /**
     * Get settings
     */
    async getSettings() {
      if (isChromeStorageAvailable()) {
        const res = await chrome.storage.local.get([STORAGE_KEYS.SETTINGS]);
        return Object.assign({}, DEFAULT_SETTINGS, res[STORAGE_KEYS.SETTINGS] || {});
      }
      const raw = localStorage.getItem(STORAGE_KEYS.SETTINGS);
      return Object.assign({}, DEFAULT_SETTINGS, raw ? JSON.parse(raw) : {});
    },

    /**
     * Save settings
     */
    async saveSettings(newSettings) {
      const current = await this.getSettings();
      const merged = Object.assign({}, current, newSettings);
      if (isChromeStorageAvailable()) {
        await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: merged });
      } else {
        localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(merged));
      }
      return merged;
    },

    /**
     * Save parsed Details view metadata for a specific course
     */
    async saveCourseDetails(subjectId, details) {
      if (!subjectId || !details) return {};
      const current = await this.getCourseDetails();
      current[subjectId] = details;
      if (isChromeStorageAvailable()) {
        await chrome.storage.local.set({ [STORAGE_KEYS.COURSE_DETAILS]: current });
      } else {
        localStorage.setItem(STORAGE_KEYS.COURSE_DETAILS, JSON.stringify(current));
      }
      return current;
    },

    /**
     * Get all saved per-course Details metadata
     */
    async getCourseDetails() {
      if (isChromeStorageAvailable()) {
        const res = await chrome.storage.local.get([STORAGE_KEYS.COURSE_DETAILS]);
        return res[STORAGE_KEYS.COURSE_DETAILS] || {};
      }
      const raw = localStorage.getItem(STORAGE_KEYS.COURSE_DETAILS);
      return raw ? JSON.parse(raw) : {};
    },

    /**
     * Save parsed weekly timetable JSON
     */
    async saveTimetable(timetableObj) {
      const payload = {
        data: timetableObj,
        updatedAt: new Date().toISOString()
      };
      if (isChromeStorageAvailable()) {
        await chrome.storage.local.set({ [STORAGE_KEYS.TIMETABLE]: payload });
      } else {
        localStorage.setItem(STORAGE_KEYS.TIMETABLE, JSON.stringify(payload));
      }
      return payload;
    },

    /**
     * Get saved weekly timetable JSON
     */
    async getTimetable() {
      if (isChromeStorageAvailable()) {
        const res = await chrome.storage.local.get([STORAGE_KEYS.TIMETABLE]);
        return res[STORAGE_KEYS.TIMETABLE] || null;
      }
      const raw = localStorage.getItem(STORAGE_KEYS.TIMETABLE);
      return raw ? JSON.parse(raw) : null;
    },

    /**
     * Save selected practical batch preference (e.g. "ALL", "A1", "A2")
     */
    async saveSelectedBatch(batch) {
      const val = String(batch || 'ALL');
      if (isChromeStorageAvailable()) {
        await chrome.storage.local.set({ [STORAGE_KEYS.SELECTED_BATCH]: val });
      } else {
        localStorage.setItem(STORAGE_KEYS.SELECTED_BATCH, val);
      }
      return val;
    },

    /**
     * Get selected practical batch preference (default: "ALL")
     */
    async getSelectedBatch() {
      if (isChromeStorageAvailable()) {
        const res = await chrome.storage.local.get([STORAGE_KEYS.SELECTED_BATCH]);
        return res[STORAGE_KEYS.SELECTED_BATCH] || 'ALL';
      }
      return localStorage.getItem(STORAGE_KEYS.SELECTED_BATCH) || 'ALL';
    },

    /**
     * Save server-to-local time offset from Nirma MIS HTTP Date header
     */
    async saveServerTimeOffset(serverDateHeader) {
      if (!serverDateHeader) return 0;
      const serverMs = Date.parse(serverDateHeader);
      if (isNaN(serverMs)) return 0;
      const offsetMs = serverMs - Date.now();
      if (isChromeStorageAvailable()) {
        await chrome.storage.local.set({ [STORAGE_KEYS.SERVER_TIME_OFFSET]: offsetMs });
      } else {
        localStorage.setItem(STORAGE_KEYS.SERVER_TIME_OFFSET, String(offsetMs));
      }
      return offsetMs;
    },

    /**
     * Get current Date adjusted by cached server time offset
     */
    async getServerNow() {
      let offsetMs = 0;
      if (isChromeStorageAvailable()) {
        const res = await chrome.storage.local.get([STORAGE_KEYS.SERVER_TIME_OFFSET]);
        offsetMs = Number(res[STORAGE_KEYS.SERVER_TIME_OFFSET]) || 0;
      } else {
        offsetMs = Number(localStorage.getItem(STORAGE_KEYS.SERVER_TIME_OFFSET)) || 0;
      }
      return new Date(Date.now() + offsetMs);
    },

    /**
     * Save timetable display name mode ("short" | "full"), default "short"
     */
    async saveTimetableNameMode(mode) {
      const val = mode === 'full' ? 'full' : 'short';
      if (isChromeStorageAvailable()) {
        await chrome.storage.local.set({ [STORAGE_KEYS.TIMETABLE_NAME_MODE]: val });
      } else {
        localStorage.setItem(STORAGE_KEYS.TIMETABLE_NAME_MODE, val);
      }
      return val;
    },

    /**
     * Get timetable display name mode (default "short")
     */
    async getTimetableNameMode() {
      if (isChromeStorageAvailable()) {
        const res = await chrome.storage.local.get([STORAGE_KEYS.TIMETABLE_NAME_MODE]);
        return res[STORAGE_KEYS.TIMETABLE_NAME_MODE] === 'full' ? 'full' : 'short';
      }
      return localStorage.getItem(STORAGE_KEYS.TIMETABLE_NAME_MODE) === 'full' ? 'full' : 'short';
    }
  };

  return Storage;
});

# antislop Audit 001 Follow-Up — Calendar Popup UI (2026-12-03)

All 9 findings resolved in `utils/timetable.js`, `content/page-integration.js`, `content/styles.css`, `dashboard/dashboard.html`, `dashboard/dashboard.css`, and `dashboard/dashboard.js`:

1. **[HIGH] [R-32] RESOLVED**: Added `Escape` key listeners to close `#nsa-calendar-overlay` and `:focus-visible` `2px solid #2563eb` outlines on all buttons, pills, and textareas inside `#nsa-calendar-modal`.
2. **[HIGH] [R-39] RESOLVED**: Added `aria-label="Close"` on `#nsa-calendar-close`, `aria-hidden="true"` on inline SVGs, `<label for="nsa-calendar-json-input">` for the JSON textarea, and `role="status" aria-live="polite"` on `#nsa-calendar-status`.
3. **[HIGH] [R-03] RESOLVED**: Set `min-height: 44px` on mobile (`@media (max-width: 639px)`) for `.nsa-cal-back-btn`, `.nsa-batch-pill`, `.nsa-tt-edit-btn`, `.nsa-cal-copy-btn`, `.nsa-cal-cancel-btn`, and `.nsa-cal-submit-btn`.
4. **[HIGH] [R-27] RESOLVED**: Added `#nsa-cal-loading-view` shown while `chrome.storage.local` resolves before switching to Import or Timetable view.
5. **[HIGH] [R-02] RESOLVED**: Removed both em dash (`—`) characters from `utils/timetable.js` `buildPrompt()` and updated schema error text to `Monday to Saturday`.
6. **[MEDIUM] [R-01] RESOLVED**: Replaced the decorative header gradient on `.nsa-cal-header` with flat `#f8fafc` matching the portal surface.
7. **[MEDIUM] [R-06] RESOLVED**: Replaced `'Inter'` in `content/styles.css` `#nsa-calendar-modal` with the native system UI font stack (`-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif`).
8. **[LOW] [R-05] RESOLVED**: Replaced the 3-step numbered card template in `#nsa-cal-import-view` with a direct 2-part prompt + JSON input layout.
9. **[LOW] [R-11] RESOLVED**: Unified `.nsa-batch-pill`, `.nsa-tt-synced-pill`, and `.nsa-tt-branch-pill` to `border-radius: 6px` matching toolbar buttons.

## Delivery Gate
- **R-02 PASS**: `Select-String` on `utils/timetable.js` and `dashboard/dashboard.html` returned 0 em dashes.
- **R-03 PASS**: `@media (max-width: 639px)` sets `100vw`/`100vh` sheet, horizontal scroll wrapper on `.nsa-tt-grid-scroll`, and `min-height: 44px` on all calendar controls.
- **R-26 / R-32 / R-39 PASS**: Code inspection verified `Escape`, backdrop click, Close/Back/Cancel/Done, Copy Prompt, Submit Timetable (with JSON/clarification/error feedback), Edit JSON, Batch pills, and Name Mode pills are all wired to native `<button>`/`<label>`/`role="status"` elements.
- **R-27 PASS**: Loading (`#nsa-cal-loading-view`), empty (`.nsa-tt-empty-grid`), clarification (`.nsa-cal-status.clarification`), and error (`.nsa-cal-status.error`) states are all handled.
- **R-35 NOTE**: Extension runtime UI requires browser reload in `chrome://extensions/` to click-test live; all modified JS files (`utils/timetable.js`, `content/page-integration.js`, `dashboard/dashboard.js`) passed `node --check` with exit code `0`.

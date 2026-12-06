---
name: google-photos-picker
description: Select photos or videos from the user's full Google Photos library with the Picker API. Use when the user wants to pick media interactively, browse beyond app-created content, or download selected picker items.
---

# Google Photos picker

1. Call `create_picker_session` and open/share the returned `pickerUri` so the user can select media in the browser.
2. Poll with `poll_picker_session` until `mediaItemsSet` is true (or the user cancels). Preserve `baseUrl`, `mimeType`, and `processingStatus` from the response.
3. For each needed item, call `download_picker_media`. Prefer `savePath` for large files or videos. Videos require `processingStatus: READY` and return transcoded MP4 (`isTranscoded: true`).
4. When finished, call `delete_picker_session` to clean up.
5. If a call fails, report the tool error and suggest `node dist/launcher.js --status --json` for daemon/auth problems.

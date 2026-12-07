# iPhone — manual check on a real phone (macOS)

The automated tests use a fake phone (`scripts/fake-phone.mjs`). Run this list on a real iPhone before a release that
touches `native/phone-mac` or `src/main/phone`. Use a phone whose photos are backed up; step 6 deletes one photo for good.

1. Build: `npm run phone:build && npm run dist` (or run the app from `npm run dev` after `npm run phone:build`).
2. Plug in the iPhone **locked**. picx shows it under Devices with "Unlock to continue". Unlock it (tap Trust the first
   time) — picx continues by itself.
3. First connection: "Use this folder" (`~/Pictures/<phone name>`). Every photo and video is copied into month
   folders; the count on the phone screen matches what the phone holds; edited photos show once (the edit), with the
   original listed under the photo's linked files (Info).
4. Unplug during copying, plug in again: copying resumes; no `.picx-part` files remain; no photo is copied twice.
5. Lock the phone during copying: "Unlock to continue"; unlock — it resumes.
6. Take a throwaway photo, connect, let it copy. Delete it in picx (viewer → Delete). On the phone screen:
   "1 photo you removed in picx is still on the phone" → Remove from phone → confirm. The photo is gone from the
   Photos app with no broken thumbnail. If it was an edited photo, check that the original is gone too.
7. Take a photo, copy it, then edit it on the phone (crop) without deleting in picx: nothing is removed; the edited
   version is copied as a new photo on the next connection.
8. With iCloud Photos on (if available): note what the phone lists and what "Remove from phone" reports.

Record findings (including step 6's edited-photo behaviour) in
`docs/superpowers/specs/2026-12-07-iphone-connect-design.md`.

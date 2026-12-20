# PetalDesk release checklist

1. Update the version in [package.json](package.json) and describe user-visible changes in the release draft.
2. Run `npm test`, `npm run test:offline-desktop`, and `npm run package:windows` on Windows. Extract the ZIP into a clean directory and launch `PetalDesk.cmd -LocalOnly -NoVoice`.
3. Push the reviewed source to `santhoshkumarsampathkumar/petaldesk` from an account authorized to manage that namespace. Check the Windows build workflow.
4. In GitHub Releases, draft a release with the tag matching the package version, such as `v0.1.0`. Attach both the ZIP and its SHA-256 file from `dist\`. Mark the initial release as a pre-release. Review the assets and notes before publishing.

The repository workflow tests and builds the package. It uploads a workflow artifact for review and leaves release publication to a maintainer.

## v0.1.0 draft notes

First Windows preview of PetalDesk, an open-source desktop assistant inspired by the floating interaction style of Skydive. Includes a centered composer, window-aware callouts, typed and push-to-talk requests, live follow-ups and cancellation, and verified desktop workflows for Calculator, Notepad, and Clock. The preview also supports local accessibility inspection and optional Top Billing planning. Requires Node.js 22 or newer, Windows PowerShell 5.1, and an interactive Windows desktop.

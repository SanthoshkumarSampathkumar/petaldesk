# PetalDesk

PetalDesk is an open-source alternative to Skydive for Windows. It brings typed and spoken requests into a compact floating composer, works with desktop apps through Windows accessibility, and puts short callouts next to the window they describe. You can revise a request or stop it while it is working.

**Version 0.1.0** is an early release. The verified action adapters cover Calculator, Notepad, and Windows Clock. Window inspection works with apps that expose accessible controls. The project is independent of Skydive and uses Windows UI Automation.

[Download the v0.1.0 Windows preview](https://github.com/santhoshkumarsampathkumar/petaldesk/releases/tag/v0.1.0) · [Setup and troubleshooting](docs/setup.md) · [Architecture and adapters](docs/architecture.md)

## Quick start

Use Windows 11 in an interactive desktop session with Node.js 22 or newer and the included Windows PowerShell 5.1. Extract the Windows ZIP and double-click **PetalDesk.cmd**, or start it from a source checkout:

```powershell
.\PetalDesk.cmd
```

Click the flower to start recording and click again to submit. You can also type a request or use Windows dictation in the composer. Send a revision while it is working or press **Stop**. **Esc** dismisses a visible callout or stops work when the composer has focus.

| Try this | Observable result |
| --- | --- |
| `Open Calculator and do 50 + 60` | PetalDesk finds one Calculator window and verifies the display shows **110**. |
| `Open Notepad and write "blue tulip", then append " and fern", then replace "blue" with "green"` | Opens a separate blank tab and verifies each edit, ending with **green tulip and fern**. |
| `Open Clock and start, then pause the stopwatch` | Navigates to Stopwatch and verifies the running and paused control states. |
| `Inspect this window` | Describes the last focused window and up to three visible accessible buttons in a callout. Focus the window you want to inspect, then return to PetalDesk. |

These requests run offline. Launch with `PetalDesk.cmd -LocalOnly -NoVoice` for a typed session with the planning and microphone paths disabled.

## Optional voice and natural-language planning

**Voice.** Use Windows dictation if it is available, or point PetalDesk at existing Whisper.cpp files with `PETALDESK_WHISPER_EXE` and `PETALDESK_WHISPER_MODEL`. A compatible `whisper-server.exe` and English GGML model are required for the flower microphone. PetalDesk can also detect the existing DeskDive voice installation on the same PC. Microphone audio goes to the loopback Whisper server. `-SpeakReplies` enables local Windows speech synthesis. Speech uses push-to-talk and final transcripts.

**Top Billing.** Provide the API base URL, model ID, and your existing key in `PETALDESK_TOP_BILLING_URL`, `PETALDESK_TOP_BILLING_MODEL`, and `PETALDESK_TOP_BILLING_KEY` in the launcher environment. PetalDesk also accepts the existing local DeskDive Top Billing profile if the three variables are unset. The planner receives instructions and returns an ordered workflow. PetalDesk validates it against supported operations and verifies outcomes locally. Screenshots, accessibility inspection results, and microphone audio are kept out of Top Billing requests.

## Extend desktop control

[adapters.json](adapters.json) registers Windows apps with their AppUserModelID, process and window match, ready element, optional page navigation, and named actions. Each action binds one UI Automation control to a separate observable postcondition. The model selects action IDs from the manifest. The local worker controls app activation, selector matching, and verification. Clock demonstrates this pattern. Calculator and Notepad use specialized verification for numeric output and editable text.

The repo includes a [contributor guide](CONTRIBUTING.md), [performance notes](BENCHMARKS.md), and a [release checklist](RELEASING.md). General visual grounding, continuous streaming speech, and more application adapters are open areas for contribution.

## Development

```powershell
npm test
npm run test:offline-desktop
npm run package:windows
```

The offline desktop test opens Calculator, a blank Notepad tab, and Windows Clock. It leaves harmless sample text in the unsaved tab. The packaging script produces a portable ZIP and SHA-256 checksum in `dist\`. Node, Whisper, model weights, credentials, and local configuration are external dependencies.

[MIT License](LICENSE)

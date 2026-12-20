# Architecture and adapter development

PetalDesk is a Windows companion with a floating WinForms composer, a Node.js request runner, and a Windows PowerShell UI Automation worker. The three processes communicate using line-delimited JSON over standard input and output. The UI keeps receiving follow-ups and interruption commands during provider calls and desktop actions.

| Component | Responsibility |
| --- | --- |
| [Start-PetalDesk.ps1](../Start-PetalDesk.ps1) and [Overlay.cs](../Overlay.cs) | Composer, microphone capture, callout placement, and process lifecycle. |
| [assistant.mjs](../assistant.mjs) | Local parsing, optional Top Billing planning, workflow validation, and cancellation. |
| [desktop.ps1](../desktop.ps1) | Window identity checks, UI Automation actions and postconditions, and local window inspection. |
| [adapters.json](../adapters.json) | Declarative Windows app registrations and verified actions. |

The runner validates a proposed workflow before dispatching its first action. It reports completion only after the desktop worker observes the expected state. A replacement turn cancels its predecessor and suppresses stale results. An OS call already issued can still finish. Top Billing receives the user's request or transcript for planning. Screen images, accessibility inspection results, and microphone audio stay out of planner requests. Local inspection reads the window title and a small sample of accessible button names.

## Add a verified adapter

Use Clock as the reference entry in [adapters.json](../adapters.json). A registration identifies an installed Windows app by AppUserModelID, expected process names, and window-title pattern. A `ready` control confirms the requested view. Optional navigation can reveal the page before the runner checks readiness.

An action names a control to invoke, the automation ID and accessible name of the expected state, and a short user-facing summary. For example, Clock's `start` action invokes the stopwatch toggle and waits for its name to become `Pause`. If the expected state is already present, no invocation is needed. The planner may choose the named action, and the worker resolves its controls locally.

When contributing an adapter, record the tested Windows build, app version, and UI language. Check an already-satisfied postcondition, an unavailable control, and cancellation between actions. The generic adapter path supports invoking accessible controls with observable name-based postconditions. Calculator and Notepad have specialized code for numeric and editable-text values.

## Test a change

- `npm test` runs the offline workflow and cancellation tests.
- `npm run test:offline-desktop` verifies Calculator, Notepad, and Clock in an interactive session.
- `npm run test:desktop` uses the configured Top Billing route with harmless prompts to exercise multiple apps, follow-ups, and interruption.
- `npm run test:voice-action` uses synthetic speech and an existing local Whisper setup to test transcription and action dispatch.
- `npm run test:speech` compares the installed Whisper English models with synthetic fixtures.

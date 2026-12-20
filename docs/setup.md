# Install and use PetalDesk

## Start the Windows preview

1. Download `petaldesk-0.1.0-windows.zip` and its `.sha256` companion from the [preview release](https://github.com/santhoshkumarsampathkumar/petaldesk/releases/tag/v0.1.0).
2. In the download directory, run `certutil -hashfile petaldesk-0.1.0-windows.zip SHA256` and compare the result with the first field in the checksum file.
3. Extract the ZIP and run `PetalDesk.cmd`. The preview uses an existing Node.js 22 or newer and Windows PowerShell 5.1 in an interactive Windows 11 session. It uses the installed Windows apps for desktop actions.
4. Type `Open Calculator and do 50 + 60`. PetalDesk verifies the display and shows a callout near the Calculator window.

| Flag | Effect |
| --- | --- |
| `-LocalOnly` | Uses built-in commands without calling Top Billing. |
| `-NoVoice` | Starts the composer without loading a Whisper server. |
| `-SpeakReplies` | Reads completed responses aloud using Windows speech synthesis. |
| `-SmallVoice` | Requests the small English model when using the detected DeskDive voice files. An explicit model path takes precedence. |

To try an offline typed session, use `PetalDesk.cmd -LocalOnly -NoVoice`.

## Enable optional integrations

| Environment variable | Value |
| --- | --- |
| `PETALDESK_WHISPER_EXE` | Path to an existing Whisper.cpp `whisper-server.exe` compatible with the transcription endpoint. |
| `PETALDESK_WHISPER_MODEL` | Path to an existing GGML Whisper model file. |
| `PETALDESK_TOP_BILLING_URL` | HTTPS API base URL, including a version path if required, without the `/chat/completions` suffix. |
| `PETALDESK_TOP_BILLING_MODEL` | Model ID for your existing Top Billing account. |
| `PETALDESK_TOP_BILLING_KEY` | Existing API key, supplied through the launcher environment. Keep it out of source, release assets, screenshots, and issue reports. |

Set all three Top Billing variables to use an explicit provider configuration. With all three unset, PetalDesk can read an existing DeskDive profile labeled `topbilling`. When Whisper paths are unset, PetalDesk checks for the installed DeskDive voice binaries and model under the local application data directory. The portable ZIP contains neither integrations' binaries, model weights, nor credentials.

## Troubleshoot

| Symptom | What to check |
| --- | --- |
| The composer does not start | Run `node --version` in a terminal, then launch `PetalDesk.cmd` from the same terminal to read startup errors. |
| The flower is disabled | Check both Whisper paths or use Windows dictation in the input field, if enabled on the PC. |
| A request needs Top Billing | Try one of the exact offline examples from the [README](../README.md), or configure the optional planner. |
| Calculator cannot be identified | Use Calculator's Standard mode and close extra Calculator windows before retrying. |
| An app step stops midway | Check that the target window and tab still exist and that the expected controls are visible. The preview's control labels were tested with the English Windows app UI. |
| No separate callout appears | Read the result in the composer. It uses that fallback when a callout would cover its subject. |

Use only non-sensitive text when reporting an issue. Include the PetalDesk version, Windows version, app version, exact request, and expected result.

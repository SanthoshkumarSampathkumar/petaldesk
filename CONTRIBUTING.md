# Contributing to PetalDesk

Run `npm test` before opening a pull request. The unit suite is offline and uses simulated desktop events. Run `npm run test:offline-desktop` in an interactive Windows session for an end-to-end check with the built-in apps.

When adding a desktop action, specify how the local worker can identify the target, tell that the action succeeded, and stop before dispatching another action if verification fails. Put registered Windows app adapters in `adapters.json`. Use a harmless test request and describe the observed postcondition and any Windows build or app-version dependency.

Use synthetic or non-sensitive content in examples, recordings, screenshots, test fixtures, and issue reports. Do not include account keys, tokens, private desktop captures, or machine-specific paths in changes.

# Issues

## Editor sort picker: focus isn't returned to the button in WebKit

- **Saw:** 2026-12-24, on Windows with Playwright 1.65.2. After choosing a sort option with the keyboard, the "Sort content" button isn't focused. Chromium and Firefox pass. CI doesn't catch it because it runs Chromium only.
- **Reproduce:** `bunx playwright test tests/picker.spec.ts:101 --project=webkit` fails every time with `expect(locator).toBeFocused() failed … Received: inactive`.
- **Why it matters:** someone using the editor by keyboard in Safari loses their place after sorting.

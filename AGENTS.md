# Repository Guidelines

## Project Structure

ONE is a WeChat Mini Program for gym bookings, coaching, and administration.

- `miniprogram/pages/<name>/` groups each page’s `index.js`, `index.json`, `index.wxml`, and `index.wxss`. Register pages in `miniprogram/app.json`.
- Shared UI lives in `miniprogram/components/`, `templates/`, and `styles/`. Store images in `miniprogram/images/` and translation sources in `miniprogram/locales/`.
- `miniprogram/utils/business-api.js` sends actions to `cloudfunctions/businessCore/index.js`. Keep business logic in `businessCore`. The `quickstartFunctions` directory contains examples only.

## Development and Build

Import the repository root into WeChat DevTools using `project.config.json`. Select a development cloud environment, verify `globalData.env` in `miniprogram/app.js`, and click **Compile**. To exercise backend changes, deploy `businessCore` to that environment with cloud dependency installation.

Run these commands from the repository root.

- `node tools/preview-miniprogram.js` starts a browser layout preview with sample data.
- `node tools/sync-i18n.js` regenerates the JavaScript and WXS dictionaries after locale edits. Include both outputs in the change.
- `node tools/check-package-size.js` estimates upload size. Verify the compiled package in DevTools.
- `node tools/render-user-guides.js` refreshes HTML after editing Markdown guides in `docs/`.

## Coding Style and Naming

Use CommonJS, single quotes, and camelCase functions. Prefer two-space indentation and omit trailing semicolons in new JavaScript modules. Preserve existing formatting in compact page files. Use kebab-case filenames such as `request-policy.js`. No repository-wide formatter or linter is configured.

## Testing

The suite has been tested with Node.js 22.14. The built-in test runner and mock cloud SDK require no dependency installation.

```sh
node --test --experimental-test-isolation=none cloudfunctions/businessCore/test/*.test.js tests/miniprogram/*.test.js
```

Name files `<feature>.test.js`. Cover permissions and business rules in the cloud suite and page interactions in the Mini Program suite. Native template tests may skip without the WeChat compiler. Verify phone authorization and cloud permissions in the target environment.

## Commits and Pull Requests

Recent commits use short, action-oriented Chinese or English summaries. An optional prefix such as `feat:` fits the history. Exclude unrelated IDE settings.

Describe the affected roles and workflows, link relevant issues, and report tests run or skipped. Include screenshots for UI changes and flag any cloud deployment or configuration steps.

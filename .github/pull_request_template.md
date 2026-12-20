## What

<!-- The change, in one or two sentences. -->

## Why

<!-- The problem it solves. Link the issue if there is one: Fixes #123 -->

## How tested

<!-- What you ran, and what you clicked through in the Extension Development Host. -->

## Checklist

- [ ] `npm run check-types`
- [ ] `npm run lint` (warnings fail the build — `--max-warnings 0`)
- [ ] `npm test`
- [ ] `npm run notices:check`
- [ ] Integration tests (`npm run test:integration`) pass; CI runs them on Linux, Windows and macOS and requires them to merge
- [ ] Verified manually in the Extension Development Host (F5), if the change is user-visible
- [ ] `CHANGELOG.md` updated, if the change is user-visible

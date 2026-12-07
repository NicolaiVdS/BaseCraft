# Contributing to BaseCraft

Thanks for your interest in BaseCraft. Bug reports, feature ideas and pull requests are welcome.

## Report a bug

Open an [issue](https://github.com/gdsolutions-dev/BaseCraft/issues/new/choose) with the bug report form. Please give:

- the BaseCraft version (File > About) and your system (Windows, macOS, Linux and its version);
- the steps that show the bug, what you expected and what happened;
- a small `.basecraft` file or Access file that shows it, if you can share one (remove any private data first).

For a problem importing an Access file, attach the import report BaseCraft offers to save at the end of the import.

## Suggest a feature

Open an issue with the feature request form. Tell us what you want to do and how you do it in Microsoft Access today, if you do.

## Send a pull request

1. Open an issue first for anything larger than a small fix, so we can agree on the approach.
2. Fork the repository and create a branch from `main`.
3. Build and test (Node.js 24 or later):

   ```sh
   npm install
   npm run dev        # start the app in development mode
   npm test           # unit tests (Vitest)
   npm run test:access # the tests that start real (hidden) Microsoft Access: Windows with Access only, skipped by npm test
   npm run typecheck  # TypeScript checks
   npm run e2e        # end-to-end tests (Playwright + Electron)
   ```

4. Add or update tests for what you change.
5. Keep the pull request focused on one change and describe what it does and why.
6. Sign the [Contributor License Agreement](CLA.md) when the bot asks (once).

Your pull request is not merged as is: we apply your change in our main repository and credit you as co-author, then close it.

User-facing text goes through the translation files in `src/shared/i18n/`: add new strings to `en.json` and leave the other languages to us if you do not speak them. A language BaseCraft does not have is a separate file: see [docs/translating.md](docs/translating.md).

## License

BaseCraft is licensed under the [GNU Affero General Public License v3.0](LICENSE).

Before we can merge your first pull request, you sign the [Contributor License Agreement](CLA.md) once: a bot comments on the pull request and you sign by replying with the sentence it gives. You keep the copyright on your work; the agreement lets SARL IN SET distribute it under the AGPL and under other licenses, including commercial ones.

## Code of conduct

This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md). By taking part, you agree to respect it.

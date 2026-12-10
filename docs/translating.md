# Adding a language to BaseCraft

BaseCraft comes with 11 interface languages. Any other language is a file you add yourself: one file holds all the texts of one language. You can use a file before it is finished: every text it does not translate is shown in English.

Language files need BaseCraft 0.9.1 or later: 0.9.0 does not have the **Add a language…** button.

## Use a language file

1. Download the file of your language from the [languages folder](../languages), or make one (see below).
2. Open File > Options > General.
3. Click **Add a language…** and choose the file, for example `uz.json`.

The interface switches to the new language at once, and the language stays in the list at the next start. The list shows how much of the interface each file translates, for example `O‘zbek (63%)`. To update a language, add its new file the same way: it replaces the old one.

BaseCraft checks the form of a file, not what its texts say. Add only files from the [languages folder](../languages) or from someone you trust: a wrong text could make you confirm a deletion, or allow the code of a database, by mistake.

If the file is missing or damaged when BaseCraft starts, the interface is in English and Options says why. Your choice is kept, so the language comes back with a good file.

## Translate

1. Download the English texts of your version: [src/shared/i18n/en.json](../src/shared/i18n/en.json) (choose the tag of your version on GitHub, for example `v0.9.1`). To start before that version is released, take the file of the `main` branch: a few texts may still change.
2. Rename the file to the code of your language: `uz.json` for Uzbek, `sv.json` for Swedish, `zh-TW.json` for Traditional Chinese. The [list of two-letter codes](https://en.wikipedia.org/wiki/List_of_ISO_639_language_codes) is on Wikipedia. A language that is built in cannot be replaced, nor can a variant of French be added.
3. Translate the text on the right of each colon. Never change the name on the left.
4. Save the file as UTF-8 and add it in Options to see the result. Add it again after each round of changes.

```json
{
  "ribbon": {
    "file": "Fayl"
  }
}
```

Rules for the texts:

- **Keep what is between double braces**, such as `{{name}}` or `{{count}}`: BaseCraft puts a value there. You can move it in the sentence. A text that loses one, or has one English does not have, is shown in English.
- **`&` marks the key** that chooses a menu command: `&Delete` is chosen with D. Put it before a letter of your own word, a different one for each command of a menu. In a title such as `Sort & Filter` it is an ordinary "and".
- **Plurals** are separate texts with an ending: `lossy_one` for one row, `lossy` or `lossy_other` for the others. If your language has more forms, add them with the endings `_zero`, `_two`, `_few` and `_many`. Russian, for example, needs `lossy_one`, `lossy_few` and `lossy_many`.
- **A text left exactly as in English counts as not translated**, unless one of the built-in languages keeps it in English too (`OK`, `PDF`).
- You may delete the texts you have not translated: the result is the same.

A new version of BaseCraft adds texts. An older file still works, with the new texts in English and a lower rate.

## Share your translation

Send your file as a pull request on [GitHub](https://github.com/gdsolutions-dev/BaseCraft/pulls), in the [languages folder](../languages), not as an attachment to an issue. Add your language and your name to the table of that folder's README: you keep the file up to date, and a new version of BaseCraft does not wait for it. On your first pull request, a bot asks you to sign the [Contributor License Agreement](../CLA.md): we need it to distribute your translation with BaseCraft, and you keep the copyright on your work. See [CONTRIBUTING.md](../CONTRIBUTING.md).

## Where the files are

Options copies the file to the `languages` folder of your BaseCraft settings:

- Windows: `%APPDATA%\basecraft\languages`
- macOS: `~/Library/Application Support/basecraft/languages`
- Linux: `~/.config/basecraft/languages`

To remove a language, choose another one in Options, then delete its file there.

On Windows and Linux, BaseCraft also reads a `languages` folder next to the application (next to the `.AppImage` file for an AppImage), so that an administrator can provide a language to every user of a computer. An update of BaseCraft may delete that folder. If both folders have the same language, the user's own file is used.

Files are read when BaseCraft starts. A file copied by hand appears at the next start.

In a browser, the languages are those of the computer that serves the database: its language files for File > Serve on the network, the folder given with `--languages` for the [web server](web.md).

## Limits

- Formulas, function names and SQL stay in English (French is the only language with function names of its own).
- The window is not mirrored for languages written from right to left.
- The sign-in page of the web server is not translated by these files.

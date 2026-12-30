# OMG IDL

The [OMG Interface Definition Language (IDL)](https://www.omg.org/spec/IDL)
(ISO/IEC 19516:2020) is a descriptive language used to define data types and
interfaces in a way that is independent of the programming language, operating
system, and processor platform.

This extension adds syntax highlighting for a subset of the OMG IDL syntax,
including most of the rules from the following building blocks:

* Core Data Types
* Value Types
* Modules
* Annotations

![Syntax Highlighting](https://raw.githubusercontent.com/rticommunity/vscode-omg-idl/master/images/hello_world_idl.png)

On top of highlighting, this fork adds code navigation: go to definition,
find all references, clickable `#include` paths, hover docs, document outline
and workspace symbol search. It works in VS Code and in editors built on it, such as Cursor.

- [Install](#install)
- [Use](#use)
- [Troubleshooting](#troubleshooting)
- [Build from source](#build-from-source)
- [Develop](#develop)
- [How it works](#how-it-works)

## Install

The extension is not on the Marketplace. You install it from a `.vsix` file,
which you either [build from source](#build-from-source) or get from a teammate.

It keeps the original extension ID, `rti.omg-idl`, so it **replaces** the
RTI "OMG IDL" extension if you have it installed.

### VS Code

```sh
code --install-extension omg-idl-1.2.0.vsix --force
```

Or in the UI: Extensions view → `···` menu → **Install from VSIX…** → pick the file.

### Cursor

Cursor keeps its own extensions, separate from VS Code. Use the `cursor` command,
not `code`:

```sh
cursor --install-extension omg-idl-1.2.0.vsix --force
```

Or in the UI: Extensions view → `···` menu → **Install from VSIX…**.

### After installing

Reload the window: Ctrl+Shift+P → **Developer: Reload Window**.

Check that the new version is active:

```sh
code --list-extensions --show-versions | grep omg-idl     # or: cursor --list-extensions ...
# rti.omg-idl@1.2.0
```

### Uninstall or go back to the RTI version

```sh
code --uninstall-extension rti.omg-idl      # or: cursor --uninstall-extension rti.omg-idl
```

Then install "OMG IDL" by RTI from the Extensions view if you want the original back.

## Use

Open a **folder** that contains your `.idl` files (File → Open Folder). The
extension indexes every `.idl` file in that folder in the background; about
1,500 files take under a second.

| What | How |
|---|---|
| Go to the definition of a type | F12 or Ctrl+click the type name |
| Peek the definition inline | Alt+F12 |
| See everything that uses a type | Shift+F12 (peek) or Alt+Shift+F12 (References view), or right-click → **Find All References** |
| Go to a module | Ctrl+click the module part: `geo` in `geo::Point` |
| Open an included file | Ctrl+click the path in `#include "geo/Point.idl"` |
| Read a type's documentation | Hover over the type name |
| Outline of the current file | Ctrl+Shift+O, the Outline view, or the breadcrumbs |
| Find any type in the workspace | Ctrl+T, then type part of its name |

Ctrl is Cmd on macOS.

### What it understands

* **Scoped names.** `geo::Point` and `::geo::Point` (absolute) both work. A short
  name such as `Point` is looked up from the enclosing module outwards, as the
  IDL specification does.
* **Declarations:** `module`, `struct`, `union`, `enum` and its values, `bitmask`,
  `bitset`, `typedef` (including several names in one typedef), `const`,
  `native`, `interface`, `exception`, `valuetype` and the other IDL type keywords.
  Struct members are not separate symbols.
* **Enum values** resolve both as `geo::RED` (as the specification scopes them) and
  as `geo::Color::RED`.
* **Documentation** for hover comes from `@doc("...")`, or else from the `//` or
  `/* */` comment directly above the declaration. A comment at the end of a line
  of code, or one separated by a blank line, is not used.
* **Includes** are looked up next to the including file first. Otherwise any file
  in the workspace whose path ends with the include path matches, so includes
  relative to a `src/` or `idl/` root work without any setup.
* **References** are every place a name resolves to the declaration: member
  types, typedefs, `sequence<...>` and `map<...>` parameters, base types, union
  discriminators and case labels, and constant values. Each part of a scoped name
  counts on its own, so `geo::Point` is a reference to both `geo` and `geo::Point`.
  Member names, declaration names and annotation arguments are not references.
* **Duplicate copies.** When the same file exists in several places (for example
  vendored copies under `third_party/`), go to definition picks the copy in the
  current file or in the files it includes. A real definition always wins over a
  forward declaration such as `struct Point;`.

### Limits

* It is a lightweight scanner, not an IDL compiler. It does not expand macros,
  evaluate `#ifdef`/`#if`, or report errors.
* There is no Rename or completion yet.
* Find All References lists uses in every copy of a duplicated file, not only
  the copy you are in.
* Only files inside the opened folder are indexed. A file opened from elsewhere
  sees its own declarations plus the folder's index.
* VS Code's `files.exclude` setting also hides files from the index.

## Troubleshooting

**Nothing happens on F12 or Ctrl+click.**

1. Check that the language mode in the bottom-right corner of the status bar
   says **OMG IDL**. If not, click it and pick OMG IDL. Another IDL extension may
   have claimed `.idl` files; disable it or set
   `"files.associations": { "*.idl": "omg.idl" }` in your settings.
2. Check that the installed version is 1.2.0 (see [After installing](#after-installing)).
   The original 1.0.x only highlights syntax.
3. In Cursor, make sure you installed with `cursor --install-extension`, not `code`.
4. Make sure the file is inside the folder you opened.
5. Reload the window.

**Ctrl+click goes to the wrong copy of a file.** The copy that the current file
reaches through its `#include` lines wins. If the file does not include the type's
file, the choice between copies is arbitrary. Add the missing `#include`, or hide
the extra copies with `files.exclude`.

**Something else.** Open the Output panel, choose **Extension Host** in its
dropdown, and look for lines that mention `omg-idl`.

## Build from source

You need [Node.js](https://nodejs.org) 18 or newer and npm.

```sh
git clone https://github.com/RoyiBenZeev/vscode-omg-idl.git
cd vscode-omg-idl
npm install
npm test             # compiles and runs the unit tests
npm run package      # writes omg-idl-<version>.vsix in this folder
```

Then [install](#install) the `.vsix`.

If your npm is set up to use a private registry, run
`npm install --registry=https://registry.npmjs.org/` so `package-lock.json`
keeps pointing at the public registry.

To release a new build, raise `version` in `package.json`, add a line under
[Release Notes](#release-notes), and run `npm run package` again.

## Develop

| Command | What it does |
|---|---|
| `npm run compile` | Compile `src/` to `out/` once |
| `npm run watch` | Recompile on every save |
| `npm test` | Compile, then run the unit tests in `src/test/` with Node's test runner |
| `npm run package` | Build the `.vsix` (runs `compile` first) |

To try changes without installing: open this folder in VS Code or Cursor and
press F5 (**Run Extension**). That compiles the extension and opens a second
window, the Extension Development Host, with your build loaded. Open a folder of
`.idl` files in that window. After changing code, run `npm run compile` (or keep
`npm run watch` running) and press Ctrl+R in that window to reload it.

### Test a build before sharing it

1. Build from a clean state, so the result matches what others will build:

   ```sh
   rm -rf out node_modules omg-idl-*.vsix
   npm ci
   npm test
   npm run package
   ```

2. Open a test window with this build on a folder of your own `.idl` files,
   without installing anything:

   ```sh
   cursor --new-window --extensionDevelopmentPath="$PWD" /path/to/your/idl/folder
   # VS Code: code --new-window --extensionDevelopmentPath="$PWD" /path/to/your/idl/folder
   ```

   The window title starts with **[Extension Development Host]**.

3. In that window, check that the status bar's language mode says **OMG IDL**, then
   go through these checks:

   | Check | Expected |
   |---|---|
   | F12 on a type used in a struct member, e.g. `geo::Point` in `geo::Point at;` | Jumps to `struct Point` |
   | Ctrl+click the module part, `geo` | Jumps to `module geo` |
   | Ctrl+click an `#include "..."` path | Opens that file |
   | Hover a type that has a comment or `@doc` above it | Shows kind, scoped name and the doc |
   | Shift+F12 on a struct's name in its declaration | Lists every member, typedef and sequence that uses it |
   | A use written as `@optional ::geo::Point p;` | Found by both F12 and Shift+F12 |
   | Ctrl+Shift+O | Outline lists modules, types and enum values |
   | Ctrl+T, type part of a type name | The type is listed |

4. If something fails, open the Output panel in the test window and choose
   **Extension Host** to see errors. Close the test window when done, then
   [install](#install) the `.vsix`.

### Project layout

| Path | What it is |
|---|---|
| `src/parser.ts` | Reads one IDL file and returns its declarations (name, scoped name, kind, ranges, docs), name uses, `#include` lines and scope ranges. No VS Code dependency. |
| `src/index.ts` | `IdlIndex`: all parsed files, scoped-name lookup, references, `#include` resolution and ranking of duplicate matches. No VS Code dependency. |
| `src/extension.ts` | Wires the index into VS Code: file watching and the definition, references, hover, document link, outline and workspace symbol providers. |
| `src/test/navigation.test.ts` | Unit tests for the parser and the index. |
| `syntaxes/omg.idl.tmLanguage.json` | The syntax highlighting grammar. |
| `.vscode/launch.json` | The F5 **Run Extension** configuration. |

`parser.ts` and `index.ts` do not import `vscode`, so they are tested with plain
Node. Add a test there for any change to parsing or lookup.

## How it works

1. On startup the extension reads every `**/*.idl` file in the workspace and
   parses it with a small scanner that tracks `{ }` nesting to know which module
   or type each declaration is in.
2. A file watcher re-parses files when they change on disk. Open editors are
   re-parsed on every edit, so unsaved changes are navigable.
3. For go to definition, the extension takes the scoped name under the cursor,
   finds the scope the cursor is in, and looks the name up from that scope
   outwards. Matches are ranked: real definitions before forward declarations,
   then the current file, then the files it includes, then everything else.
   Only the best-ranked group is shown.
4. For find all references, the extension resolves the name under the cursor the
   same way, then resolves every name use in the workspace from its own scope and
   keeps the ones that land on the same declaration.

## Release Notes

### 1.2.0

Find All References.

### 1.1.0

Go to definition, include links, hover, document outline and workspace symbol search.

### 1.0.1

Minor bug fixes.

### 1.0.0

First release.

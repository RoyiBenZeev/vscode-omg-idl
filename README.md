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

## Navigation

On top of highlighting, the extension indexes every `.idl` file in the workspace:

* **Go to Definition / Peek** (F12, Ctrl+click) on type names, including scoped
  names such as `geo::Point` and `::geo::Point`. Relative names are resolved from
  the enclosing module outwards, as the IDL specification does. Clicking `geo`
  in `geo::Point` goes to the module.
* **Ctrl+click on `#include "..."`** opens the included file. Includes are resolved
  next to the including file first, then against any workspace file whose path
  ends with the include path.
* **Hover** shows the declaration kind, its scoped name and its documentation
  (`@doc("...")` or the comment above it).
* **Outline, breadcrumbs and Go to Symbol in File** (Ctrl+Shift+O).
* **Go to Symbol in Workspace** (Ctrl+T).

When several copies of a file exist (for example vendored copies), definitions in
the current file and in the files it includes win over the others.

The index is a lightweight scanner, not a full IDL compiler: it does not expand
macros or evaluate `#ifdef`, and it reports no errors.

## Development

```sh
npm install
npm test            # compile and run the unit tests
npm run package     # build omg-idl-<version>.vsix
code --install-extension omg-idl-*.vsix
```

Press F5 in VS Code to start an Extension Development Host.

## Release Notes

### 1.1.0

Go to definition, include links, hover, document outline and workspace symbol search.

### 1.0.1

Minor bug fixes.

### 1.0.0

First release.

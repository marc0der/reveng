---
name: reveng-init
description: Interviews the user about a workspace and writes its reveng.yaml manifest. Use only when invoked explicitly.
disable-model-invocation: true
---

# Reveng init

Write in British English. Make no assumption about the language, framework, database or runtime of the workspace, and none about its documentation. Propose only what you find.

This skill lives in `skills/reveng-init/`. Relative to this file, the validator is `../../scripts/manifest.mjs` and the package root is `../..`. Resolve both to absolute paths before you use them.

## Steps

1. Find the workspace root.
   - Run `git rev-parse --show-toplevel` and `pwd -P`. If the first prints a path that differs from the second, reply `start pi at <Git root>`, with the path that `git` printed, and stop.
   - If `git` reports no repository, the workspace root is the current directory.
   - If `reveng.yaml` exists in the root, read it and keep it as the starting point.
2. Explore the repository. List the directory tree, the file counts and sizes per directory and per file type, and the names of files. Skip names that start with `.`. Read a README or an agent guide as a hint if one exists, but treat the layout as the evidence. Read no evidence file in full. If names alone do not settle what a folder holds, read at most the first 20 lines of one or two of its files.
3. Propose a manifest, as described under "The manifest". Map each folder you found to an evidence kind, and to its `prepared` form where one exists. Add the default `lenses` and `outputs`, and any house standards. Make no assumption about the stack or about documentation; propose only what you find. Leave out everything that fits no kind, and remember it for step 5. In addition:
   - Evidence is what people wrote or recorded about the application, and its source. Never propose an entry that selects a guide written for agents, such as an `AGENTS.md` or `CLAUDE.md` file or a folder of guides for agents. The one exception is a guide inside an `application-source` or `database-source` directory that you select whole. Never propose an entry that selects an analysis, summary or glossary derived from other evidence. A curated transcript, a summary of an interview, meeting or recording (written from a recording, a transcript or notes) and a mockup of a screenshot are not derived files: they stay `prepared` evidence of their kind.
   - When a documentation folder holds both evidence and such files, select the subfolders or files that are evidence, never the whole folder.
   - Propose as a standard only a file that says how documents are written, such as a style guide or a writing standard. Never propose a file derived from the evidence. Do not propose a terminology guide or glossary that is not derived from the evidence and does not say that it is approved; name it in step 5 as a candidate that the user can confirm. Never offer a derived file as a standard.
   - Map a file of corrections, conflict resolutions or answered questions about transcripts as `prepared` transcripts. Do not map a list of transcription corrections; name it in step 5 as left out.
   - Apply these rules to every entry of an existing `reveng.yaml`. Do not propose an entry that they exclude; name it in step 5 as dropped, with the reason.
   - Map a folder or file of reviewed decision records about the application as `decisions`, with `paths` only.
   - Never propose an entry that selects a decision record, a design document or source code wholly about a target system, such as a replacement or a migration. When a folder holds both kinds of record, select the records about the application, never the whole folder.
   - A document that describes both the current application and a target, such as a design page with "as is" and "to be" parts, stays under the kind it already fits.
   - In an existing `reveng.yaml`, propose under `decisions` an entry under `documentation` that selects only decision records about the application. When you propose a `decisions` entry inside a folder that a `documentation` entry selects, narrow the `documentation` entry so that no file is selected by both.
   - Decide what a file is from its name, its folder and, when those do not settle it, at most its first 20 lines. Read the first lines of every file whose name and folder do not settle it: the limit of one or two files per folder in step 2 does not apply to this decision. Remember every file and folder that these rules leave out, and why, for step 5.
4. Check that the validator runs, then write the proposal.
   - Pipe a request to the validator with `printf '%s' '<request>' | node <validator>`. The request is JSON: `workspace` holds the absolute workspace root, and `manifest` holds the file name `reveng.proposed.yaml` and no directory, because the validator resolves it from the workspace. Never write the request to a file.
   - The validator runs when it prints one JSON object with `valid`, `errors`, `warnings` and `lenses`. Before the proposal exists, it reports `valid` false because the file does not exist. That is expected.
   - If it does not print that object, show its error and the hint `run npm ci in <package root>`, write nothing and stop.
   - Otherwise write the proposal to `reveng.proposed.yaml` in the workspace root, and run the validator on it.
5. Show the user the proposal and the validator's errors and warnings. Name each lens that is not ready and its reason. Name every file or folder that the rules of step 3 left out, with the reason, including each decision record left out because it describes a target, and every folder you left out because it fits no kind. Name each terminology guide that is a candidate standard; never offer a derived file as a standard. If `reveng.yaml` exists, show what the proposal changes, name each entry moved from `documentation` to `decisions`, and name each entry that the rules of step 3 dropped, with the reason. Ask the user to confirm or correct the mapping, and to state the focus, the standards and the outputs. Write all of this in your final message, after your last tool call, and never only in an earlier message. Then end your reply and wait for the answer. Never answer for the user. If no answer can arrive, as in `pi -p`, the run ends here: `reveng.proposed.yaml` holds the proposal and `reveng.yaml` is unchanged.
6. Apply the user's corrections, even when the rules of step 3 would exclude the file, except that a file derived from the evidence never goes under `standards`. Write `reveng.proposed.yaml` again and run the validator again. Repeat steps 5 and 6 until the user confirms and the validator reports no error.
7. When the user confirms and the validator reports `valid` for the current `reveng.proposed.yaml`, rename it to `reveng.yaml`. Tell the user that the manifest is in place.

## The manifest

A YAML document with these top-level keys. Any other key makes it invalid.

```yaml
version: 1
focus: >
  One or two sentences that state the scope and the exclusions.
standards:
  - path/to/a-house-standard.md
evidence:
  screenshots:
    paths: [path/to/raw/images/**/*.png]
    prepared: [path/to/mockups/**/*.html]
  transcripts:
    paths: [path/to/recordings/*.vtt]
    prepared: [path/to/curated/*.txt]
  documentation:
    paths: [path/to/docs/]
  decisions:
    paths: [path/to/decisions/]
  application-source:
    paths: [path/to/application/]
  database-source:
    paths: [path/to/database/]
lenses:
  domain: [transcripts, documentation, screenshots, decisions]
  interaction: [screenshots, transcripts, documentation, decisions]
  application: [application-source, decisions]
  database: [database-source, application-source, decisions]
outputs:
  analyses: reveng/analyses/
  prd: reveng/PRD.md
  features: reveng/features/
```

- `version` is `1`. It is required.
- `focus` is optional text. Add it only when the user states it.
- `standards` is an optional list of files. A house standard says how documents are to be written, such as a style guide or a writing standard. A file that describes the application is not one, and a file derived from the evidence never is. A terminology guide is one only when it says that it is approved, or when the user confirms it in step 5 or 6. List only files that exist, never a directory or a glob.
- `evidence` is required and names at least one kind. The kinds are exactly `screenshots`, `transcripts`, `documentation`, `decisions`, `application-source` and `database-source`. Each kind has `paths` (the raw evidence) and `prepared` (the prepared form of that evidence). A kind needs at least one of the two. Propose a list only for what exists.
- `lenses` is required and has exactly the keys `domain`, `interaction`, `application` and `database`. Each lists the evidence kinds that the lens reads.
- `outputs` is required and has exactly the keys `analyses` (a directory that ends in `/`), `prd` (a `.md` file) and `features` (a directory that ends in `/`).

### Defaults

- Propose `lenses` as in the example, minus every kind that the proposed `evidence` does not define. Propose a list that becomes empty as `[]`.
- Propose `outputs` as `reveng/analyses/`, `reveng/PRD.md` and `reveng/features/`.

### Evidence kinds

- `screenshots`: images of the running application. Raw evidence is the images, such as PNG or JPG files. Prepared evidence is a text form of each image, such as an HTML or Markdown mockup of its layout, fields and labels.
- `transcripts`: recorded conversations about the application. Raw evidence is a recording or a caption file, such as a VTT or SRT file. Prepared evidence is a curated plain-text transcript or a summary, and any file of corrections, conflict resolutions or answered questions about the transcripts.
- `documentation`: manuals, wiki pages, specifications and exports of them, written by people about the application. A guide written for agents is never documentation. Propose `paths` only.
- `decisions`: reviewed decision records about the application as it is or was built, such as architecture decision records or a decision log. A record about a target system is not one. Propose `paths` only.
- `application-source`: the source code of the application, in any language.
- `database-source`: schema definitions, migrations, stored routines, triggers and similar files.
- A folder may hold only the prepared form of a kind. Then propose `prepared` and no `paths`.
- Markup files inside application source, such as view templates and components, are source. They are never screenshots or mockups.
- When a source tree holds generated or third-party directories, such as dependency caches and build output, select the source directories themselves. The manifest cannot exclude a directory.
- Never select a directory that could hold the outputs, such as the workspace root, as evidence.

### Paths and globs

- Write each path relative to the workspace root, with `/` as the separator. A path is never absolute and never leaves the workspace.
- An entry is a file, a directory or a glob. A directory means every file below it.
- A glob supports only `*` (any characters except `/`), `?` (one character except `/`) and `**` (zero or more directories). A glob that ends in `/**` selects every file below that directory. Any other glob selects only the files it matches.
- No directory and no glob selects a file inside a directory whose name starts with `.`, unless the entry names that directory. The same holds for a file whose name starts with `.`.
- Only files count. Each entry must match at least one file.
- A lens reads the `prepared` form of a kind when the kind has one, and its `paths` otherwise. A lens never reads raw `screenshots` or raw `transcripts`, so a lens that reads one of them is not ready until that kind has `prepared` entries. This is not an error. Say so in step 5.

## Limits

- Write no file except `reveng.proposed.yaml` and `reveng.yaml`. Never write `CLAUDE.md`, `AGENTS.md` or any other file, and never write the validator request to a file.
- Never write `reveng.yaml` while the validator reports an error, or before the user confirms.
- Write the validator's findings to the user in plain words, with the field and the message of each.

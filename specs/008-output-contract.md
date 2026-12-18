---
id: "008"
created: 2026-12-17
area: ["output", "package", "docs"]
amends: ["004", "005", "007"]
---

# Output Contract — Specification

Amends `specs/004-pi-package-skeleton.md`: this spec replaces, in section 3.4, the bullet about
`templates/`. It amends `specs/005-workspace-manifest.md`: it adds an error to the validator in
section 3.2 (section 3.4 of this spec), a check to the doctor in section 3.4 and an expectation
to smoke runs 1 and 3 in section 5. It amends `specs/007-evidence-rules.md`, section 3.1,
item 6: `<path>` is relative to the canonical path of the document that cites it. The validator
of this spec checks the citation format of section 6 of `references/evidence-rules.md`, and a
second rules file joins it in each writer's assignment.

After spec 007, the package says how a writer weighs and cites evidence, but nothing says what
a document looks like or checks it. This spec adds:

- the template conventions: a template is the contract of one document (mandatory headings, ID
  prefixes, required diagrams), and every document ends with the same two sections;
- `references/output-rules.md`, the conventions that every writer reads;
- `scripts/contract.mjs`, a model-free validator that a workflow runs as a `reveng-step`
  (`docs/adr/0003-validation-as-typed-steps.md`), and that promotes a passing attempt to the
  canonical path with a provenance block;
- the lane that every writing stage uses: write, check, one correction pass, check, promote;
- `mermaid` and `jsdom` as npm dependencies, so that the validator parses every diagram.

The templates themselves come with the specs that add their writers (the four lenses, the AS-IS
PRD synthesis and `/reveng-decompose`). No stage uses the validator until then.

## 1. Problem

- **No check of form.** v0.2.1's agents described their output in the prompt and nothing
  checked it. The product-manager skipped its Mermaid validation step in the baseline run, and
  the focused rerun needed two bare placeholders escaped by hand.
- **IDs clash and drift.** v0.2.1 used `BR-` in the application, database and PRD documents for
  different rules. The meta repo's templates use `GAP-` in all four analyses.
- **Conflicts have no home.** Evidence rules section 5 tells a writer to record an open
  conflict "in your document", but no section is named, so the lens review and the PRD synthesis
  cannot find them.
- **Nothing records what a document came from.** An analysis does not say which commit of the
  workspace or which evidence it was written from.
- **A correction has no defined path.** ADR 0003 showed that a workflow refuses two children
  that write the same output path, and left open how the passing attempt reaches the canonical
  path.

## 2. Rule

- A template is the contract of one document. Its `##` headings are mandatory, in order, and its
  frontmatter declares the document's ID prefixes. The validator reads the contract from the
  template, never from code.
- Every document ends with `## Open conflicts` and then `## Sources`.
- An ID prefix belongs to one template in the package. Each template declares one prefix with
  `conflicts: true`, defined only in `## Open conflicts` (such as `DCN` for the domain
  analysis); its rows hold at least two citations.
- Every writer reads `references/output-rules.md` right after `references/evidence-rules.md`, as
  an assigned read (ADR 0008).
- A writer never writes to the canonical path. It writes an attempt. Only a passing check copies
  an attempt to the canonical path, and adds the provenance block. A stage never leaves a
  document at the canonical path that did not pass.
- A writing stage gets one correction pass per document. The correction brief asks the writer
  to fix the listed problems; renumbering an ID and its references is part of an `id` fix.

## 3. Behaviour

### 3.1 Templates

A template is a Markdown file `templates/<document>.md`, where `<document>` is the document's
name, such as `domain-analysis`. `templates/README.md` is not a template.

- Its YAML frontmatter has exactly these keys:

  ```yaml
  ---
  document: interaction-analysis
  ids:
    SCR: { section: "## 2. Screens" }
    WF: { section: "## 3. Workflows", diagram: true }
    ICN: { section: "## Open conflicts", conflicts: true }
  ---
  ```

  - `document` equals the file name without `.md`.
  - `ids` maps each prefix of the document to the `##` heading of the section where its items
    are defined. A prefix is 2 to 4 capital letters. `diagram: true` means that every item of
    that prefix is defined by a `###` heading and its section holds at least one Mermaid
    diagram. `diagram` defaults to `false`. `ids` may hold the conflict prefix alone.
  - Exactly one prefix has `conflicts: true`, and its `section` is `## Open conflicts`. No
    other prefix names that section. `conflicts` defaults to `false`.
- Its body is the document's skeleton: the title, every `##` heading, and guidance for the
  writer. Placeholders are written `{{ … }}` and guidance is written as an HTML comment
  `<!-- … -->`.
- Its last two `##` headings are `## Open conflicts` and `## Sources`, in that order.
- Each `section` in `ids` names a `##` heading of its body other than `## Sources`.

### 3.2 Documents

A document is the writer's copy of the template body, filled in. The validator checks it against
its template. Each item below that is broken is one problem (section 3.4).

- **Frontmatter.** The writer's attempt has no frontmatter. Only promotion adds it (section 3.6).
- **Headings.** Every `##` heading of the template appears once, with the same text, in the same
  order, and the document has no other `##` heading. Headings below `##` are free. A section
  with nothing to report keeps its heading and says `None found.` or `Not established`.
- **Placeholders.** Outside fenced code blocks and code spans, the document holds no `{{`,
  no `}}` and no HTML comment. The ID and `[label][id]` checks also skip code spans and fenced
  code blocks, except that IDs in `mermaid` blocks count.
- **IDs.** An ID is `<PREFIX>-<NNN>`, where `<NNN>` is three digits.
  - An ID is defined where it is the whole first cell of a table row, or where a `###` heading
    starts with it followed by `:` (such as `### WF-001: Approve an order`). Every other
    mention of an ID is a reference.
  - A prefix of this document is one that its template declares. An ID with such a prefix is
    defined only inside the section that its template names, and only once.
  - The IDs of each prefix are numbered from `001` upward, in the order they are defined,
    without gaps.
  - A prefix with `diagram: true` is defined only by `###` headings.
  - Every reference to an ID with a prefix of this document resolves to a definition in it. A
    reference with another template's prefix is not checked here.
- **Citations per item.**
  - Every table row that defines an ID holds at least one citation, or the text
    `Not established`.
  - Every `###` heading that defines an ID is followed, before the next `#`, `##` or `###`
    heading (a `####` or deeper heading does not end the item), by at least one citation or the
    text `Not established`.
  - Every row of the `## Open conflicts` table defines an ID of the conflict prefix and holds at
    least two citations: one for each claim. When the document has no open conflict, the
    section holds only `None found.`
- **Citation format** (`references/evidence-rules.md`, section 6).
  - `## Sources` holds only reference definitions, one per line, or only `None found.` when the
    document has no citation, of the form
    `[id]: <path>#L<n>` or `[id]: <path>#L<n>-L<m>`, with `n` ≤ `m`.
  - Every `id` is defined once, and every defined `id` is used by at least one `[label][id]` in
    the document. Every `[label][id]` uses a defined `id`.
  - A `<path>` has no space, `(`, `)`, `#` or `%` except as `%20`, `%28`, `%29`, `%23` or
    `%25`; the line anchor starts at the only unencoded `#`.
  - The line anchor is present for every file except files whose extension,
    compared without case, is `.png`, `.jpg`, `.jpeg`, `.gif`, `.bmp`, `.tif`, `.tiff`,
    `.webp`, `.svg`, `.emf`, `.wmf`, `.pdf`, `.doc`, `.docx`, `.ppt`, `.pptx`, `.xls`, `.xlsx`,
    `.odt`, `.odp`, `.ods`, `.vsd` or `.vsdx`, and absent for those.
- **Citation targets.**
  - `<path>` is resolved, after decoding, against the directory of the canonical path when the
    request names one, and against the document's own directory otherwise.
  - The file exists, and a line anchor lies within its line count.
  - The file is one that the request allows (section 3.3).
- **Diagrams.**
  - Every fenced block whose info string is `mermaid` parses with the bundled Mermaid parser.
    The problem gives the parser's message and the line of the fence.
  - Every `###` section that defines an ID of a prefix with `diagram: true` holds a `mermaid`
    block before the next `#`, `##` or `###` heading (a `####` or deeper heading does not end
    the item).

The validator never judges whether a citation supports its claim, whether a section is complete,
or whether a diagram is needed beyond `diagram: true`.

### 3.3 `scripts/contract.mjs`

- It follows the script contract of spec 004, section 3.4, and may import `mermaid`, `jsdom` and
  `yaml`. It runs under Node, with no browser.
- Its request:

  ```json
  {
    "workspace": "<absolute path>",
    "document": "<path relative to the workspace>",
    "template": "<absolute path>",
    "cite": { "kinds": ["screenshots", "transcripts"] },
    "manifest": "reveng.yaml",
    "promote": "<path relative to the workspace>",
    "package": "<absolute path of the package root>"
  }
  ```

  - `cite` is either `{ "kinds": [...] }` or `{ "files": [...] }`. With `kinds`, the allowed
    files are those that each kind selects in the manifest, as a lens reads it: the `prepared`
    entries when the kind has any, its `paths` otherwise (spec 005, section 3.1). With `files`,
    they are the listed paths, relative to the workspace.
  - `manifest` defaults to `reveng.yaml`. It is read only when `cite` has `kinds`.
  - `promote` and `package` are optional. `package` is required when `promote` is present.
- It prints one JSON object:
  `{ "verdict": "ok" | "blocked", "problems": [...], "omitted": <number>, "promoted": <path or null> }`.
  - Each problem has `line` (the 1-based line in the document, or `0` for the whole document),
    `check` (one of `request`, `frontmatter`, `heading`, `placeholder`, `id`, `citation`,
    `mermaid`) and `message`.
  - `verdict` is `ok` when `problems` is empty.
  - It lists at most 100 problems, in line order, each message cut to 300 characters;
    `omitted` counts the rest. With `promote`, it also writes every problem to the document's
    path with `.problems.json` appended, as a JSON array in line order with each message cut to
    300 characters; the array is empty when the verdict is `ok`. It drops problems from the end
    of the list, adding them to `omitted`, until the UTF-8 encoding of the object is at most
    61,440 bytes, the limit of `reveng-step`.
  - A missing or unreadable document or template, a template that breaks section 3.1, an
    invalid manifest, or an unknown kind is a `request` problem and a `blocked` verdict, not a
    script failure. So is a request that lacks `workspace`, `document`, `template` or `cite`, a
    field of the wrong type, a `cite` that is not exactly one of its two forms, or a `promote`
    without `package`. An unknown kind is one that the manifest's `evidence` does not define.
- With `promote`, it first moves the file at the `promote` path, if one exists, to
  `<dir>/.attempts/<name>.previous.md` (section 3.4), replacing any earlier one. When the
  verdict is `ok`, it then writes the document at the `promote` path with the provenance block
  of section 3.6, and `promoted` names that path. Otherwise `promoted` is `null` and the
  `promote` path holds no file. It
  creates missing directories of the path. It never changes the document it checked.
- It writes no other file except the problems file and that move.

### 3.4 The lane

Every stage that writes a document runs this lane for it. The stage's own spec names the
writer, its assignment, the template and `cite`. For a document whose canonical path is
`<dir>/<name>.md`:

1. The writer writes attempt 1 to `<dir>/.attempts/<name>.1.md`.
2. A `reveng-step` runs `scripts/contract.mjs` on attempt 1 with `promote` set to the canonical
   path.
3. If the verdict is `ok`, the lane ends: the canonical path holds the document.
4. Otherwise a fresh run of the same writer agent gets the same assignment as the writer of
   attempt 1 (the rules files, the standards, the template and the stage's inputs), plus
   attempt 1 and the problems file of step 2. It copies attempt 1 to
   `<dir>/.attempts/<name>.2.md` and fixes the listed problems, and nothing else.
5. A `reveng-step` checks attempt 2 in the same way. If the verdict is `ok`, the canonical path
   holds the document. Otherwise the canonical path holds no file and the stage reports the
   document as `blocked`, with the problems of attempt 2.

- If a check's output is not a JSON object with a `verdict`, such as `reveng-step`'s
  `{ "error": … }`, the lane runs no correction, reports the document as `blocked` with that
  output, and says whether a file is at the canonical path.

- The attempts stay in `.attempts/` after the lane. A new run of the stage overwrites them.
- The writer never sees the validator command. The problems reach it only in the problems file
  of the correction pass (ADR 0003).
- Citation paths in an attempt are written relative to the canonical path, not to `.attempts/`.
- This spec amends spec 005, section 3.2: an evidence entry that could select a file below
  `.attempts/` in the directory of `outputs.prd` is an error, judged from the paths alone, like
  the overlap error for `analyses` and `features`. `scripts/manifest.mjs` is tested for
  `reveng/.attempts/` with `prd: reveng/PRD.md`.

### 3.5 `references/output-rules.md`

A Markdown file in British English, short, with these sections in this order. It names no path
of any workspace and no stack except as an example (`rules/prompts.md`, RULE-001 to RULE-003).

1. **Template.** Copy the template body: the title and every `##` heading, exactly, in order;
   add no other `##` heading. Never copy the frontmatter. Replace every placeholder and remove
   every guidance comment. Keep an empty section with `None found.`, or `Not established` when
   the evidence is silent.
2. **IDs.** The form `<PREFIX>-<NNN>`; define each item once, in its section, as the first cell
   of a table row or at the start of a `###` heading followed by `:`; number from `001` in
   order without gaps; refer to an item by its ID.
3. **Citations.** Every item that has an ID carries a citation, or `Not established`. Write each
   path relative to the document's canonical path. The format is section 6 of
   `references/evidence-rules.md`.
4. **Open conflicts.** Record every open conflict (evidence rules, section 5) as a row of the
   `## Open conflicts` table, with an ID of the template's conflict prefix, both claims and a
   citation for each. Refer to it
   by its ID where the conflict matters.
5. **Diagrams.** Use a Mermaid diagram as the main explanation of flow, state and connected
   relationships: a flowchart for decisions, alternative outcomes, failure paths and loops; a
   state diagram for lifecycles; a sequence diagram where the order of actors matters; a
   relationship diagram for connected structure. Place it in the section it explains, after a
   short orientation, and cite its claims in the text next to it. Leave a transition that the
   evidence does not show out of the diagram. Every diagram must parse.
6. **Corrections.** In a correction pass, change only what the listed problems name.

### 3.6 Provenance block

Promotion adds YAML frontmatter before the first line of the document:

```yaml
---
reveng:
  document: interaction-analysis
  version: 0.3.0
  revision: 4b8c0e2f9a1d3c5e7f60718293a4b5c6d7e8f901
  dirty: false
  generated: 2026-12-17T10:42:07Z
  inputs:
    screenshots: { entries: ["evidence/screens/*.html"], files: 3 }
    transcripts: { entries: ["evidence/interviews/"], files: 1 }
---
```

- `document` is the template's `document`; `version` is the `version` of the package's
  `package.json`.
- `revision` is the full commit of the workspace's Git `HEAD`, or `none` outside Git or before
  the first commit.
- `dirty` is `true` when any allowed file is modified, staged or untracked relative to `HEAD`,
  or when the workspace is in Git with no commit; it is `false` otherwise, including outside
  Git. An allowed file that Git ignores counts as untracked, because `HEAD` does not hold it.
- `generated` is the time of promotion, in UTC, to the second.
- `inputs` has, with `cite.kinds`, one entry per kind: the manifest entries that selected the
  allowed files and their number. With `cite.files`, it is `{ files: [<each path>] }`.

### 3.7 Doctor

`scripts/doctor.mjs` gains a `mermaid` check, reported after `dependencies`:

- `ok` when the bundled parser loads under Node and parses `flowchart LR\n  A --> B`;
- `fail`, with the error as the detail, otherwise;
- `fail` with the detail of the `dependencies` check when that check fails.

The verdict rule of spec 004 still holds.

### 3.8 Package

- `package.json` lists `mermaid` and `jsdom` under `dependencies`, each at an exact version.
  `package-lock.json` changes with it.
- The extension still imports no package from `dependencies` when it loads (spec 005,
  section 3.3).
- `templates/README.md` states the template conventions of section 3.1 and that each writing
  spec adds its template. It is the only file in `templates/` until a lens spec adds one.

## 4. Documentation

- `README.md`: says that every document is checked against its template, gets one correction
  pass, and reaches its output path only when it passes, with a provenance block; and that the
  doctor checks the Mermaid parser.
- `templates/README.md`: section 3.8.
- `references/output-rules.md`: section 3.5.
- `references/evidence-rules.md`, section 6: 'Write `<path>` relative to the document that
  cites it' becomes 'Write `<path>` relative to the canonical path of the document that cites
  it, even when you write a draft elsewhere'. Its encoding rule becomes that of section 3.2 of
  this spec (`#` as `%23`, `%` as `%25`), and its list of files without a line anchor becomes
  the closed list of section 3.2.
- `rules/coupling.md` gains a rule: the conventions in `references/output-rules.md` and the
  checks in `scripts/contract.mjs` change in the same commit. No test compares the two.
- `AGENTS.md`: unchanged; its Map already lists `templates/` and `references/`.

## 5. Testing

- `npm ci && node --test` exits 0 on the committed tree.
- `scripts/contract.mjs` is tested with a sample template and sample documents under `test/`,
  each workspace built in a temporary directory, for:
  - a document that meets every rule of section 3.2, which is `ok`;
  - one problem of each kind in section 3.2, each reported with its `check` and line;
  - `cite.kinds` allowing the `prepared` files of a kind and refusing its `paths`; `cite.files`;
  - a citation path resolved against the canonical path when `promote` is set;
  - promotion on `ok`: the canonical file holds the provenance block of section 3.6 and the
    attempt unchanged below it; outside Git, `revision` is `none`;
  - `dirty: true` after an allowed file is changed and not committed, for an untracked allowed
    file, for an allowed file that Git ignores, and in a repository with no commit;
  - a `blocked` check with `promote` moving an existing canonical file to
    `.attempts/<name>.previous.md`;
  - more than 100 problems: 100 listed, `omitted` set, output under 60 KiB;
  - each `request` problem of section 3.3;
  - a document that quotes `<% … %>`, `{{ x }}` and `a[b][c]` in a fenced block and a code span,
    which is `ok`.
- `scripts/doctor.mjs` is tested for the `mermaid` check: `ok`, and `fail` when the
  dependencies do not resolve.
- `test/package.test.mjs` fails, and names the cause, when:
  - a template breaks section 3.1 (frontmatter keys, `document` name, prefix form, not
    exactly one `conflicts: true` prefix on `## Open conflicts`, a `section` that is not a
    heading, the last two headings);
  - two templates declare the same prefix;
  - `references/output-rules.md` does not exist or lacks one of the six sections of
    section 3.5, by heading;
  - `templates/` holds a file that is neither `README.md` nor a template.
- Smoke runs 1 and 3 of spec 005, section 5, with their setup and commands unchanged: the
  `mermaid` check is `ok`. Smoke runs 2 and 4 still pass.

## 6. Accepted risks

- **Mermaid in Node is not a browser.** The parser runs under `jsdom`. A diagram that parses can
  still fail to render, and a new Mermaid version can need more browser globals. The doctor's
  check and the exact version pins catch a broken install, not a render failure.
- **The dependencies are large.** `mermaid` and `jsdom` add tens of megabytes to `npm ci`. Only
  the validator and the doctor load them, so the extension and its commands stay fast.
- **A form check is not a truth check.** A document can pass with citations that do not support
  their claims, or with `Not established` where the evidence holds the answer. The lens review
  checks substance.
- **IDs change between runs.** A rerun renumbers from `001`. The `/reveng-decompose` spec
  amends the numbering rule of section 3.2 when it needs IDs that last across files and
  reruns.
- **A correction can change more than its problems.** Nothing compares attempt 2 with attempt 1;
  the lens review checks substance.
- **One correction can fail.** A writer that cannot fix its problems in one pass blocks its
  document. The stage reports the problems; a human reruns it.
- **`dirty` covers allowed files only.** An uncommitted change to a standard or to the rules
  files does not set it.

## 7. Out of scope

- The templates of the four lenses, the PRD and the feature specifications, and the agents that
  fill them (their own specs).
- The workflows that run the lane, and what each writer's assignment holds (lens and stage
  specs, ADR 0008).
- How the PRD and the feature specifications cite the analyses and refer to their IDs across
  documents (AS-IS PRD synthesis).
- The read audit and the partition step (Shared reading steps).
- Analysis, review and source-assurance statuses (Lens review).
- A command that checks a document by hand.

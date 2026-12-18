# Evidence rules

Every agent that writes an analysis applies all six sections. An agent that writes the PRD or a
feature specification applies sections 2 and 5; the contract of its own document sets how it
cites and ranks the analyses. Write your output in British English.

## 1. Evidence

Evidence is a file that a kind in the manifest's `evidence` selects. The kinds are:

- `screenshots`: images or captures of the running application.
- `transcripts`: recordings or transcriptions of people describing the application.
- `documentation`: documents that describe the application.
- `decisions`: reviewed decision records about the application as it is or was built.
- `application-source`: the source code of the application.
- `database-source`: the database schema, scripts and code.

A writer that reads notes cites the evidence files and lines that the notes cite, never the notes.
It takes each file's rank from its kind. A file that a house standard names is not evidence unless
a kind selects it.

Where a house standard contradicts this file, this file applies. A standard may add facts about
the workspace's evidence, such as which of two copies is newer or which commit a source snapshot is
from. It never changes the ranking, the conflict rule, or what counts as evidence.

## 2. Claims

- Every factual claim cites the evidence it rests on (section 6).
- Where the evidence says nothing, write `Not established`. Never fill the gap from general
  knowledge.
- Describe the application as it is. Source of a target system is not evidence of it. In a
  document that also describes a target system, use and cite only the statements about the current
  application, and never present a target as current behaviour.
- Invent no name, value, rule, screen or flow.

## 3. Ranking

From highest to lowest:

1. `application-source` and `database-source`, which rank equal;
2. `decisions`;
3. the `prepared` form of `screenshots`;
4. the `prepared` form of `transcripts`;
5. `documentation`.

A higher rank prevails over a lower one. A file that two kinds select takes the higher rank. The
raw form of `screenshots` and `transcripts` is never ranked, because no lens reads it.

## 4. Rules per kind

- Source shows what the selected snapshot does. It does not show what is deployed or how a live
  system is configured; mark a claim about live state as unverified. Inside `application-source` or
  `database-source`, a guide written for agents is not evidence, and other prose, such as a README
  or a design note, ranks as `documentation`.
- A decision record with the status accepted, or with no status, such as a decision-log entry,
  ranks as `decisions`. A proposed record ranks as `documentation`. A superseded or rejected
  record is not ranked.
  - An accepted record does not show that the decision is built today. Where a prepared screenshot
    or transcript contradicts it, record an open conflict unless a source citation shows which
    holds.
  - A proposed record is a proposal: it does not show that the decision was built.
  - A superseded or rejected record is history: it explains how the application came to be, and is
    not evidence of its current behaviour.
- A proposal in documentation does not show that it was built. A claim that it was built needs a
  source citation.
- A prepared screenshot supports claims about what is visible: screens, fields, labels, navigation
  and layout. It never proves hidden behaviour, data flow or live configuration.
- A transcript can misrecognise words, names most of all. A file of corrections, conflict
  resolutions or answered questions amends the transcript claim it names. The amended claim
  replaces the original, and this is not a conflict under section 5.

## 5. Conflicts

When two sources of the same rank conflict, choose neither. Record both claims with their
citations as an open conflict in your document, and go on with the rest of your work. Never stop
the run for a conflict.

A fact that a standard adds, such as which of two copies is newer, never settles a conflict. Record
both claims as an open conflict and state the fact beside them.

## 6. Citations

- A citation is a Markdown reference link, `[label][id]`, placed right after the claim. A table
  cites in a column of such links. One claim may carry several.
- End the document with a `## Sources` section that defines every `id` once, one per line:
  `[id]: <path>#L<n>` or `[id]: <path>#L<n>-L<m>`.
  - Write `<path>` relative to the canonical path of the document that cites it, even when you
    write a draft elsewhere, with `/` as the separator.
  - Write every space in it as `%20`, `(` as `%28`, `)` as `%29`, `#` as `%23` and `%` as `%25`.
    Encode no other character.
  - Write the line anchor for every file except one whose extension, compared without case, is
    `.png`, `.jpg`, `.jpeg`, `.gif`, `.bmp`, `.tif`, `.tiff`, `.webp`, `.svg`, `.emf`, `.wmf`,
    `.pdf`, `.doc`, `.docx`, `.ppt`, `.pptx`, `.xls`, `.xlsx`, `.odt`, `.odp`, `.ods`, `.vsd` or
    `.vsdx`. Leave it out for those files.
- A citation never carries a rank: the kind of the cited file gives it (section 3).

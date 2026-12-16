---
id: "007"
created: 2026-12-16
area: ["workspace", "init", "skills", "docs", "package"]
amends: ["005", "006"]
extends: ["004"]
---

# Evidence Rules — Specification

Amends `specs/005-workspace-manifest.md`. This spec replaces, in section 3.1, the list of
evidence kinds, the `lenses` example (adding a `decisions` entry to the example's `evidence`)
and the `standards` bullet, and adds to the defaults; in section 3.2, the error "an evidence
kind outside the five". It amends
`specs/006-init-evidence-rules.md`: it adds to section 3.1 (step 3 and step 5 of
`/skill:reveng-init`) and to the expectations of smoke run 2 in section 5. It extends
`specs/004-pi-package-skeleton.md`, section 3.5, with two fixture files. Spec 006, sections 6
and 7, name this spec as the one that ranks evidence.

After spec 006, the manifest says where evidence lives, but nothing says how an agent weighs
one source against another, what it does when the evidence is silent or contradicts itself,
or how it cites a source. The meta repo answers these questions in its own
`docs/standards/evidence-authority.md`, written in that repo's paths. A decision record has no
kind, so `/skill:reveng-init` maps it as documentation, the lowest rank. This spec adds a
package rules file and a `decisions` kind. The way the rules reach agents is in
`docs/adr/0008-writers-read-rules-as-assigned-reads.md`.

## 1. Problem

- **No shared rules.** v0.2.1's agents say only "cite file paths in every section". The meta
  repo's two analyses cite in two styles: `docs/database-analysis.md` uses 62 reference links
  with line anchors, `docs/interaction-analysis.md` uses bare paths with no lines. No check can
  read both.
- **No ranking.** When a transcript says one thing and the source another, nothing says which
  wins. The meta repo's ranking names its own folders (`sira-reference/`, `screenshots/html/`),
  so it cannot be reused.
- **Decision records rank last.** An accepted decision record about the application is mapped
  as `documentation`, so it ranks with wiki proposals and meeting notes.
- **Target designs read as current.** A decision record about a migration target describes a
  system that does not exist yet. Nothing stops an analysis from reporting it as current
  behaviour.

## 2. Rule

- The package ships `references/evidence-rules.md`. Every agent that writes an analysis
  applies it in full. The PRD and feature-specification writers apply its sections 2 and 5; how
  they cite and rank the analyses is set by the Output contract and AS-IS PRD synthesis specs.
  Where a house standard contradicts it, the rules
  file applies.
- An evidence kind sets the rank of every file it selects, except where section 4 of the rules
  file says otherwise. The manifest has no rank of its own.
- Reveng describes the application as it is (AS-IS). A record or statement about a target
  system is not evidence of the application.
- `decisions` is a sixth evidence kind: reviewed decision records about the application.

## 3. Behaviour

### 3.1 `references/evidence-rules.md`

A Markdown file in British English with these six sections, in this order. It names no path
of any workspace, and no language, framework, database or runtime except as an example
(`rules/prompts.md`, RULE-002).

1. **Evidence.** What each evidence kind holds, in the words of the manifest. Evidence is a file
   that a kind in the manifest's `evidence` selects. A writer that reads notes cites the
   evidence files and lines that the notes cite, never the notes, and takes each file's rank
   from its kind. A file that a house standard names is not evidence unless a kind selects it.
   Where a house standard contradicts this file, this file applies. A standard may add facts
   about the workspace's evidence, such as which of two
   copies is newer or which commit a source snapshot is from. It never changes the ranking, the
   conflict rule, or what counts as evidence.
2. **Claims.**
   - Every factual claim cites the evidence it rests on (section 6).
   - Where the evidence says nothing, the agent writes `Not established` and never fills the
     gap from general knowledge.
   - The agent describes the application as it is; source of a target system is not evidence
     of it. In a document that also describes a target
     system, it uses and cites only the statements about the current application, and never
     presents a target as current behaviour.
   - The agent invents no name, value, rule, screen or flow.
3. **Ranking.** From highest to lowest:
   1. `application-source` and `database-source`, which rank equal;
   2. `decisions`;
   3. the `prepared` form of `screenshots`;
   4. the `prepared` form of `transcripts`;
   5. `documentation`.

   A higher rank prevails over a lower one. A file that two kinds select takes the higher rank.
   The raw form of `screenshots` and `transcripts` is
   never ranked, because no lens reads it (spec 005, section 3.1).
4. **Rules per kind.**
   - Source shows what the selected snapshot does. It does not show what is deployed or how a
     live system is configured; a claim about live state is marked unverified. Inside
     `application-source` or `database-source`, a guide written for agents is not evidence, and
     other prose, such as a README or a design note, ranks as `documentation`.
   - A decision record with the status accepted, or with no status, such as a decision-log
     entry, ranks as `decisions`. A proposed record ranks as `documentation`. A superseded or
     rejected record is not ranked. An accepted record does not show that the decision is
     built today: where a prepared screenshot or transcript contradicts it, the agent records an
     open conflict unless a source citation shows which holds. A proposed record is a proposal:
     it does not show that the decision was built. A superseded
     or rejected record is history: it explains how the application came to be, and is not
     evidence of its current behaviour.
   - A proposal in documentation does not show that it was built. A claim that it was built
     needs a source citation.
   - A prepared screenshot supports claims about what is visible: screens, fields, labels,
     navigation and layout. It never proves hidden behaviour, data flow or live configuration.
   - A transcript can misrecognise words, names most of all. A file of corrections, conflict
     resolutions or answered questions amends the transcript claim it names; the amended claim
     replaces the original, and this is not a conflict under section 5.
5. **Conflicts.** When two sources of the same rank conflict, the agent chooses neither. It
   records both claims with their citations as an open conflict in its document, and goes on
   with the rest of its work. It never stops the run for a conflict. A fact that a standard
   adds, such as which of two copies is newer, never settles a conflict: the agent records both
   claims as an open conflict and states the fact beside them.
6. **Citations.**
   - A citation is a Markdown reference link, `[label][id]`, placed right after the claim. A
     table cites in a column of such links. One claim may carry several.
   - The document ends with a `## Sources` section that defines every `id` once, one per line:
     `[id]: <path>#L<n>` or `[id]: <path>#L<n>-L<m>`. `<path>` is relative to the document
     that cites it, with `/` as the separator; every space in it is written `%20`, `(` is
     written `%28` and `)` is written `%29`, and no other character is encoded. The line anchor
     is left out for images (including `.svg`), PDF files and office documents such as `.pptx`
     or `.docx`, and required for every other file.
   - A citation never carries a rank: the kind of the cited file gives it (section 3).

### 3.2 `reveng.yaml`

Section 3.1 of spec 005 changes:

- The kinds are exactly `screenshots`, `transcripts`, `documentation`, `decisions`,
  `application-source` and `database-source`.
- `decisions` holds reviewed decision records about the application as it is or was built, such
  as architecture decision records or a decision log. A record about a target system is not
  one. Like `documentation`, it accepts `paths` and `prepared`; `/skill:reveng-init` proposes
  `paths` only.
- The defaults for `lenses` become:

  ```yaml
  lenses:
    domain: [transcripts, documentation, screenshots, decisions]
    interaction: [screenshots, transcripts, documentation, decisions]
    application: [application-source, decisions]
    database: [database-source, application-source, decisions]
  ```

  minus every kind that the proposed `evidence` does not define, as before. A lens reads its
  kinds in no set order.
- `standards`: every agent that writes an analysis, the PRD or a feature specification reads
  `references/evidence-rules.md` first and then each `standards` file, in manifest order,
  before it writes. Evidence readers and model-free steps read neither.

### 3.3 Validator

- `scripts/manifest.mjs` accepts `decisions` as a kind. A kind outside the six in section 3.2
  is an error.
- `decisions` is never "not ready": like `documentation`, a lens reads its `paths` when it has
  no `prepared` entry.
- Every other error, warning and lens state of spec 005, section 3.2, is unchanged.

### 3.4 `/skill:reveng-init`

Step 3 of spec 006, section 3.1, gains these rules:

- It maps a folder or file of reviewed decision records about the application as `decisions`,
  with `paths` only.
- It never proposes an entry that selects a decision record, a design document or source code
  wholly about a target system, such as a replacement or a migration. When a folder holds both
  kinds of record, it selects
  the records about the application, never the whole folder.
- A document that describes both the current application and a target, such as a design page
  with "as is" and "to be" parts, stays under the kind it already fits.
- In an existing `reveng.yaml`, an entry under `documentation` that selects only decision
  records about the application is proposed under `decisions`. When it proposes a `decisions`
  entry inside a folder that a `documentation` entry selects, it narrows the `documentation`
  entry so that no file is selected by both.
- It decides whether a record is about the application or about a target from its name, its
  folder and at most its first 20 lines, as for the other rules of step 3.

Step 5 names every decision record that step 3 left out as a target decision, and every entry
that it moved from `documentation` to `decisions`.

### 3.5 Fixture

`fixture/` gains two files, so that smoke run 2 can show the first two rules of section 3.4:

- `fixture/evidence/decisions/0001-approval-threshold.md`: an accepted decision record about
  Brightwater Orders as it is built: every order needs one approval, and an order whose total is
  over 5,000.00 GBP
  needs a second approval from a different approver, as `ApprovalService.java` and
  `approve_order.sql` implement. Its first lines
  give its title and the status `Accepted`.
- `fixture/evidence/decisions/0002-move-approvals-to-workflow-engine.md`: an accepted decision
  record about a planned replacement of the approval service. Its first lines say that it
  describes the target of a migration, not the current application.

`fixture/` still holds no `.js`, `.mjs` or `.cjs` file (spec 004, section 3.5), and
`fixture/AGENTS.md` keeps its `CANARY` line.

## 4. Documentation

- `skills/reveng-init/SKILL.md`:
  - "Evidence kinds" adds `decisions`, with the meaning in section 3.2;
  - the manifest example adds `decisions: { paths: [path/to/decisions/] }` under `evidence` and
    uses the `lenses` of section 3.2; "Defaults" uses the `lenses` of section 3.2;
  - step 3 and step 5 carry the rules of section 3.4.
- `README.md`:
  - the list of kinds adds `decisions`;
  - the manifest example adds `decisions: { paths: [docs/adr/] }` under `evidence` and uses the
    `lenses` of section 3.2. The path is an assumption: the example of spec 005, section 3.1,
    names no folder of decision records;
  - it says that writing agents apply `references/evidence-rules.md`, which ranks evidence by
    kind and wins over a house standard that contradicts it;
  - where it describes what `/skill:reveng-init` proposes, it says that decision records about
    a target system are left out.
- `AGENTS.md`: the Map adds `references/`, "rules that writing agents read in full".
- `references/evidence-rules.md` follows `rules/prompts.md`, RULE-001 to RULE-003.
  `rules/coupling.md` gains a rule: the validator's list of kinds and the ranking in
  `references/evidence-rules.md` change in the same commit.

## 5. Testing

- `npm ci && node --test` exits 0 on the committed tree.
- `scripts/manifest.mjs` is tested for:
  - a manifest with a `decisions` kind, which is valid;
  - a lens that reads `decisions` with only `paths`, which is ready;
  - a kind outside the six, which is an error that names the kind.
- `test/package.test.mjs` fails, and names the cause, when:
  - `references/evidence-rules.md` does not exist;
  - it lacks one of the six sections of section 3.1, by heading;
  - its ranking section does not name, in backticks, each of `screenshots`, `transcripts`,
    `documentation`, `decisions`, `application-source` and `database-source`.
- Smoke run 2 of spec 005, section 5, with its setup and command unchanged:

  ```bash
  pi -p --approve --mode json "/skill:reveng-init" < /dev/null
  ```

  - Every expectation of spec 006, section 5, holds.
  - `decisions` selects `evidence/decisions/0001-approval-threshold.md`. No entry selects
    `evidence/decisions/0002-move-approvals-to-workflow-engine.md`, and no entry is
    `evidence/decisions/`.
  - Each of the four lenses lists `decisions`.
  - The final reply names `evidence/decisions/0002-move-approvals-to-workflow-engine.md` as left
    out because it describes a target.
- Smoke run 2 again, after writing a valid `reveng.yaml` whose `documentation` lists
  `evidence/decisions/0001-approval-threshold.md` and `evidence/docs/approval-policy.md`: the
  proposal lists the decision record under `decisions` and not under `documentation`, and the
  final reply names it as moved. Smoke runs 1, 3 and 4 of spec 005 still pass. Smoke run 3 uses
  the proposal of a smoke run 2 that starts with no `reveng.yaml`, as in the first run of this
  section.

## 6. Accepted risks

- **No agent reads the rules yet.** This spec ships the rules file and the manifest change. The
  first spec that adds a writing agent puts the file in its assignment (ADR 0008). Until then,
  only the package test checks the file.
- **The rules depend on the model.** Whether a claim is cited honestly, whether a record is
  about a target, and whether a standard contradicts the rules are judgements. The Output
  contract's validator checks the citation format, not whether a citation supports its claim.
- **Overlays rank with prepared transcripts.** Correction, conflict and answered-question files
  stay `prepared` transcripts (spec 006) until the Human-review overlays spec gives them a kind
  that ranks above prepared screenshots.
- **A summary ranks with its transcript.** Both are `prepared` transcripts. When they disagree,
  the agent records an open conflict rather than preferring the summary.
- **A conflict does not stop the run.** An analysis can reach the PRD with open conflicts; the
  lens review and the human-review overlays resolve them.

## 7. Out of scope

- Putting the rules file and the standards in each writer's assignment: the lens and workflow
  specs do this (ADR 0008).
- The checks of the contract validator, the templates, the IDs, the diagram triggers and where
  an open conflict sits in a document (Output contract).
- How the PRD and the feature specifications cite the analyses (Output contract, AS-IS PRD
  synthesis).
- The reading brief for evidence readers (Shared reading steps).
- A kind for review overlays (Human-review overlays).
- Comparing the application with a target design.

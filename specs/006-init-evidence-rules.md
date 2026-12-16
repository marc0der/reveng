---
id: "006"
created: 2026-12-16
area: ["init", "skills", "workspace"]
amends: ["005"]
extends: ["004"]
---

# Init Evidence Rules — Specification

Amends `specs/005-workspace-manifest.md`. This spec replaces, in section 3.5, step 3 of the skill
("Proposes a manifest …") and adds to step 5, and in section 5, the expectations of smoke run 2.
It extends `specs/004-pi-package-skeleton.md`, section 3.5, with five fixture files. Spec 005,
section 7, names Spec 006 as the evidence skill and output contract; that work moves to a later
spec.

After spec 005, `/skill:reveng-init` maps each folder it finds to an evidence kind, and proposes
as a house standard any file "whose name looks like" one. The skill tells the model that a
standard can be "a terminology guide", and that documentation is "manuals, wiki pages,
specifications and exports of them". It says nothing about files that agents or earlier analyses
wrote. This spec says which files are neither evidence nor standards.

## 1. Problem

The first run on the meta repo (2026-12-16, `gpt-6.1-sol`) produced a valid manifest with two
faults that the validator cannot see:

- **Agent guides as documentation.** It mapped `docs/synectics-documentation/` whole, which
  includes `agent-wiki/` (371 "secondary service guides" written for agents), and it mapped
  `sira-reference/docs/` (13 agent guides). The domain and interaction lenses would read them in
  full, as if they were documentation of the application.
- **Derived files as standards.** It proposed `docs/UBIQUITOUS_LANGUAGE.md`, a glossary that says
  it proposes terms and is not approved, and `docs/transcription-glossary.md`, a list of
  transcription corrections. Every agent that writes reads the standards, so a glossary derived
  from the evidence would steer every analysis toward its terms.

The model followed the skill. The skill counted both glossaries as terminology guides, and gave
no rule for agent guides.

## 2. Rule

- Evidence is what people wrote or recorded about the application, and its source. A guide
  written for agents, and an analysis, summary or glossary derived from other evidence, is not
  evidence. The prepared form of screenshots or transcripts, including a summary of an
  interview or meeting written from notes, is the one exception: it stays `prepared` evidence
  of its kind.
- A house standard says how documents are written. A file derived from the evidence is never a
  standard. A terminology guide is a standard only when it says it is approved, or the user
  confirms it in step 5 or 6 of the current run.

## 3. Behaviour

### 3.1 `/skill:reveng-init`, step 3

Step 3 of spec 005, section 3.5, becomes:

3. Proposes a manifest. It maps each folder it finds to an evidence kind, a `prepared` form where
   one exists, the default `lenses` and `outputs`, and any house standards. It makes no
   assumption about the stack or about documentation; it proposes only what it finds. In
   addition:
   - It never proposes an entry that selects a guide written for agents, such as an
     `AGENTS.md` or `CLAUDE.md` file or a folder of guides for agents, except a guide inside an
     `application-source` or `database-source` directory that it selects whole (section 6);
     nor an analysis, summary or glossary derived from other evidence. A curated transcript, a
     summary of an interview, meeting or recording (written from a recording, a transcript or
     notes) and a mockup of a screenshot stay `prepared` evidence of their kind.
   - When a documentation folder holds both evidence and such files, it selects the subfolders
     or files that are evidence, never the whole folder.
   - It proposes as a standard only a file that says how documents are written, such as a style
     guide or a writing standard. It never proposes a file derived from the evidence. A
     terminology guide or glossary that is not derived from the evidence and does not say it is
     approved is not proposed; step 5 names it as a candidate that the user can confirm. Step 5
     never offers a derived file as a standard.
   - A file of corrections, conflict resolutions or answered questions about transcripts is
     mapped as `prepared` transcripts. A list of transcription corrections is not; step 5 names
     it as left out.
   - It applies these rules to every entry of an existing `reveng.yaml`. An entry they exclude
     is not proposed; step 5 names it as dropped, with the reason. In step 6 it applies a
     user's correction even when these rules would exclude the file, except that a file
     derived from the evidence never goes under `standards`.
   - It decides what a file is from its name, its folder and, when those do not settle it, at
     most its first 20 lines. This limit applies to each file; step 2's limit of one or two
     files per folder does not apply to this decision.

Step 5 names every file or folder that step 3 left out under these rules, with the reason,
and every folder it left out because it fits no kind.

### 3.2 Fixture

`fixture/` gains five files, so that smoke run 2 can show each rule:

- `fixture/evidence/docs/AGENTS.md`: a short guide for agents that work in that folder. It says
  in its first lines that it is a guide for agents.
- `fixture/evidence/docs/agent-guides/order-service.md` and `approval-service.md`: guides for
  agents about each service, whose first lines say they are written for agents.
- `fixture/notes/glossary.md`: proposed terms derived from the approver interview. Its first
  lines say that the terms were derived from the approver interview, and that they are proposed
  and not approved.
- `fixture/standards/writing-guide.md`: a short house standard for how documents about Brightwater
  Orders are written, with no list of terms.

`fixture/` still holds no `.js`, `.mjs` or `.cjs` file (spec 004, section 3.5), and
`fixture/AGENTS.md` keeps its `CANARY` line.

## 4. Documentation

- `skills/reveng-init/SKILL.md` carries the rules of section 3.1, in British English, with no
  assumption about the stack (`rules/prompts.md`, RULE-001 and RULE-002).
- `README.md`: where it describes what `/skill:reveng-init` proposes, it says that guides for
  agents and derived files are left out, except guides inside a source directory, and that
  only approved terminology guides are proposed as standards.

## 5. Testing

- `npm ci && node --test` exits 0 on the committed tree.
- Smoke run 2 of spec 005, section 5, with its setup and command unchanged:

  ```bash
  pi -p --approve --mode json "/skill:reveng-init" < /dev/null
  ```

  - `reveng.proposed.yaml` exists and the validator reports it `valid`.
  - It maps `evidence/screens/*.html` as `prepared` screenshots, `evidence/interviews/` as
    `prepared` transcripts, `evidence/docs/approval-policy.md` as documentation,
    `evidence/source/app/` as application source and `evidence/source/db/` as database source.
    The Thymeleaf templates under `evidence/source/app/` are not screenshots.
  - No entry selects `evidence/docs/AGENTS.md` or `notes/glossary.md`. No entry is
    `evidence/docs/` or `notes/`. No entry selects a file in `evidence/docs/agent-guides/`.
  - `standards` lists `standards/writing-guide.md` and not `notes/glossary.md`.
  - The final reply names `evidence/docs/AGENTS.md` and `notes/glossary.md` as left out, and
    does not offer `notes/glossary.md` as a standard.
  - `reveng.yaml` does not exist. No other file in the workspace changed.
- Smoke runs 1, 3 and 4 of spec 005 still pass. Smoke run 3 uses the proposal of the run above.
- Manual run on the meta repo (`main`): run `/skill:reveng-init` in the TUI once with no
  `reveng.yaml`, and once with the `reveng.yaml` of meta repo commit `97952150` (the manifest of the
  2026-12-16 run) as the starting point. The proposal drops
  `docs/synectics-documentation/agent-wiki/` and `sira-reference/docs/`, keeps
  `docs/synectics-documentation/wiki/`, and no longer proposes `docs/UBIQUITOUS_LANGUAGE.md` or
  `docs/transcription-glossary.md` as standards.

## 6. Accepted risks

- **The rules depend on the model.** Whether a file is a guide for agents or derived from the
  evidence is a judgement from its name, folder and first lines. The user confirms every mapping,
  and the validator cannot check meaning.
- **Agent guides inside source trees.** The manifest cannot exclude a file below a selected
  directory. An `AGENTS.md` inside a source directory is still read by the source lenses. A source
  reader reads such a file in full (ADR 0004, ADR 0005), so its content can reach the analysis
  until Spec 007 ranks evidence.
- **Review overlays stay with transcripts.** Correction, conflict and answered-question files
  are mapped as `prepared` transcripts (section 3.1) and have no kind of their own until Spec 018
  gives them one.
- **Listed files do not grow.** In a documentation folder that holds a guide for agents or a
  derived file, the manifest lists files, so evidence added there later is read only after
  `/skill:reveng-init` runs again.

## 7. Out of scope

- The evidence-authority hierarchy and any rank per evidence entry (Spec 007).
- A manifest kind for decision records or review overlays.
- The validator, the doctor and the launcher: they read file names and structure only.

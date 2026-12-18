# Reveng

Reverse-engineer legacy applications into analyses, a PRD and feature specifications.

## Purpose

Reveng helps engineers understand, document and modernise legacy systems, whatever their
language, framework or database. It reads the evidence of a legacy application: screenshots,
interview transcripts and source code. From this evidence, it writes four analyses (domain,
interaction, application and database), a Product Requirements Document (PRD) synthesised from
them, and feature specifications decomposed from the PRD.

## Lineage

Reveng is the successor to
[DEFRA/claude-legacy-reveng-plugin](https://github.com/DEFRA/claude-legacy-reveng-plugin), the
original exploration of this problem space. That project was a Claude Code plugin. Reveng
rebuilt its agents and skills to be stack-agnostic, and versions `v0.1.0` to `v0.2.1` shipped
them as a Bash CLI. The CLI ended at `v0.2.1`.

## Prerequisites

- [pi](https://github.com/earendil-works/pi) `1.7.0`
- [pi-subagents](https://www.npmjs.com/package/pi-subagents) `0.87.0`
- Node 22 or later on `PATH`

These are the versions in `reveng.testedWith` in `package.json`: the versions of the last smoke
run of the package.

## Install

Install pi-subagents, then install reveng into the workspace you want to analyse. pi does not
install the dependencies of a local package, so run `npm ci` in the reveng checkout first:

```bash
pi install npm:pi-subagents
cd <path to reveng> && npm ci
cd <your workspace>
pi install -l <path to reveng>
```

To install straight from GitHub instead, where pi installs the dependencies itself:

```bash
pi install -l git:github.com/marc0der/reveng
```

`pi list` then shows reveng under "Project packages".

Start pi at the workspace root: the root of its Git repository, or the directory itself outside
Git. Below the Git root, every reveng command reports `blocked`, and `/skill:reveng-init` stops,
with `start pi at <Git root>`.

## Doctor

`/reveng-doctor` checks the installation and the workspace manifest. It is a pi command, not a
skill, and runs no model. Run it in the workspace, in pi:

```text
/reveng-doctor
```

or headless:

```bash
pi -p --approve "/reveng-doctor" < /dev/null
```

The result is a verdict, `ok` or `blocked`, with one check each for:

- `package`: the version of the reveng package;
- `pi-subagents`: the installed pi-subagents version against the tested one;
- `node`: the Node version, 22 or later;
- `scripts`: the scripts directory;
- `workspace`: whether the workspace is a Git repository;
- `dependencies`: the npm packages that reveng depends on;
- `mermaid`: the bundled Mermaid parser, loaded and run on a sample diagram;
- `manifest`: the workspace's `reveng.yaml`.

The verdict is `blocked` when any check fails. In pi, the result appears in the session, outside
the model's context. A headless run writes it to stderr as one JSON line; stdout stays empty, or
holds only the event stream with `--mode json`. The doctor's only child runs one Node script and
no model.

## Workspace manifest

`reveng.yaml`, at the workspace root, says where the workspace keeps each kind of evidence, what
each analysis lens reads, which house standards apply, the focus, and where the outputs go.
Reveng reads the workspace layout from this file only.

`/skill:reveng-init` writes it. Run it in the workspace, in pi:

```text
/skill:reveng-init
```

The skill explores the layout of the repository and reads no evidence file in full. It proposes
as evidence only what people wrote or recorded about the application, and its source: it leaves
out guides written for agents, such as `AGENTS.md` files, except a guide inside a source
directory that it selects whole, and it leaves out analyses, summaries and glossaries derived
from other evidence. It proposes as standards only files that say how documents are written,
and a terminology guide only when the guide says it is approved; it names everything it leaves
out. It leaves out decision records, design documents and source code wholly about a target
system, such as a replacement or a migration, and names each one. It writes a proposal to
`reveng.proposed.yaml`, shows it with the validator's errors and warnings, and asks you to
confirm or correct the mapping and to state the focus, the standards and the outputs. When you
confirm and the validator reports the proposal valid, the skill renames `reveng.proposed.yaml`
to `reveng.yaml`. It writes no other file. Headless (`pi -p`), it stops after the proposal,
because nobody answers.

An example:

```yaml
version: 1
focus: >
  Rule administration in SIRA. Batch rules and the rule engine are out of scope.
standards:
  - docs/standards/simplified-technical-english.md
evidence:
  screenshots:
    paths: [screenshots/png/**/*.png]
    prepared: [screenshots/html/**/*.html]
  transcripts:
    paths: [transcripts/*.vtt]
    prepared: [transcripts/*_curated.txt]
  documentation:
    paths: [docs/synectics-documentation/wiki/**]
  decisions:
    paths: [docs/adr/]
  application-source:
    paths: [sira-reference/sirawebsite/**, sira-reference/ruleconfigurationservice/**]
  database-source:
    paths: [sira-reference/SiraDatabase/**]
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

- `version` is `1`.
- `focus` is optional text that states the scope and the exclusions.
- `standards` is an optional list of house standards files.
- `evidence` maps each kind of evidence (`screenshots`, `transcripts`, `documentation`,
  `decisions`, `application-source` and `database-source`) to its raw `paths`, its `prepared`
  form, or both. `decisions` holds reviewed decision records about the application as it is or
  was built, such as architecture decision records or a decision log.
  A prepared form is, for example, HTML mockups of screenshots or curated transcripts. Each entry
  is a file, a directory or a glob, relative to the workspace root. A glob supports `*`, `?` and
  `**`.
- `lenses` lists the evidence kinds that each of the four lenses (`domain`, `interaction`,
  `application` and `database`) reads. A lens reads the `prepared` form of a kind when the kind
  has one, and never reads raw screenshots or raw transcripts. An empty list skips the lens.
- `outputs` names the analyses directory, the PRD file and the features directory. A directory
  ends in `/`.

Every agent that writes an analysis applies `references/evidence-rules.md` in full: the rules
file ranks evidence by kind, and says how to state a claim, record a conflict and cite a source.
The agents that write the PRD and the feature specifications apply its rules for claims and
conflicts. Each writing agent reads the rules file before the `standards` files. Where a house
standard contradicts the rules file, the rules file applies.

The doctor's `manifest` check runs the validator. It warns when the workspace has no
`reveng.yaml`, when a lens is not ready, or when the validator warns. It fails when the manifest
is not valid or cannot be checked. No stage reads the evidence yet; see Status.

## Output contract

Each document that reveng writes has a template in `templates/`. The template is the contract of
that document: its headings, its ID prefixes and the sections that must hold a diagram. Every
writing agent applies `references/output-rules.md` right after the evidence rules.

A writing agent never writes to the output path. It writes an attempt, and a check that runs no
model, `scripts/contract.mjs`, compares the attempt with its template: headings, placeholders,
IDs, citations and Mermaid diagrams. Every document is checked against its template and gets one
correction pass: when the check fails, a fresh run of the writing agent fixes the listed
problems, and the check runs again.

A document reaches its output path only when it passes. The check then writes it there with a
provenance block above its first line: the package version, the Git revision of the workspace,
whether the evidence files differ from that revision, the time, and the evidence that the
document may cite. A document that fails both checks leaves no file at its output path. No stage
runs the check yet: each writing spec adds its template and its writer.

## Untrusted workspaces

Run pi in a container when the workspace holds material you do not trust. See
`packages/coding-agent/docs/containerization.md` in
[earendil-works/pi](https://github.com/earendil-works/pi).

## Status

Reveng is being rebuilt as a pi package.

`main` has no working pipeline yet, and no analysis trigger exists yet. Until the pi package can write an analysis, use the final
CLI release, tag `v0.2.1`.

To install `v0.2.1` as a new user:

```bash
git clone https://github.com/marc0der/reveng
cd reveng
git checkout v0.2.1
./install.sh
```

To upgrade an earlier install, check out the tag in your clone and add `--update`:

```bash
git fetch --tags
git checkout v0.2.1
./install.sh --update
```

The `v0.2.1` README describes the CLI commands and the workspace layout.

The design decisions for the pi package are in [`docs/adr/`](docs/adr/).

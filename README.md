<p align="center">
  <img src="assets/mascot.png" alt="Reveng mascot" width="600">
</p>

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

## Status

Reveng is being rebuilt as a pi package.

`main` has no working pipeline yet. Until the pi package can write an analysis, use the final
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

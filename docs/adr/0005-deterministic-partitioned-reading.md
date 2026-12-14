# Large evidence is read through deterministic partitions

Source-based lenses must read their evidence in full. The meta repo's application and
database source is too large for one context:

- the model has a 272K-token context;
- `sirawebsite` holds about 2.9 MB of source;
- `ruleconfigurationservice` holds about 5 MB;
- `SiraDatabase` holds about 16 MB, including SQL seed-data files over 1 MB each.

A source lens therefore runs as a fan-out:

1. **Partition.** A model-free step lists the evidence and groups files into partitions
   under a byte budget, largest first. It skips generated files and flags any file over a
   hard limit.
2. **Read.** One read-only reader per partition, in parallel, writes notes for its files.
3. **Audit.** The read audit (ADR 0004) checks every reader.
4. **Merge.** A lens child reads only the notes and writes the analysis.

The workflow script does the fan-out with `runs.all`, using the partition step's output. No
agent starts other agents, so nested subagents are not needed.

Spike S5 (2026-12-14, pi 1.7.0, pi-subagents 0.87.0, `gpt-6.1-sol`) read the meta repo's
`sirawebsite` `DataAccess` directory (12 files, 675 KB, 16,000 lines) both ways:

| | Four readers (≤160 KB each) | One reader |
|---|---|---|
| Line coverage (audited) | 100% | 100% |
| Peak reader context | 70K tokens | 135K tokens, no compaction |
| Reading wall time | 107 s (slowest reader) | 201 s |
| Reader cost | $0.52 | $0.53 |
| Method bullets for `RuleHelper.cs` (165 `public` lines) | 164 | 164 |

Partitions cost the same, halve the wall time and keep each context well under half full.
The single reader shows that about 675 KB fits in one context, but whole repositories do not.

These constraints shape the later specs:

- **Partition budget.** Keep a partition under about 300 KB (roughly a third of the context),
  so a reader has room for its notes. Tune this per model from the context size.
- **Oversized files.** One file can exceed a whole context (seed-data SQL). The partitioner
  must flag it. The lens then either reads it in line-range chunks across readers, or the
  manifest classifies it as data, not logic, and the report records that.
- **Merge size.** Notes were about 9% of the source here (58 KB for 675 KB). At repository
  scale the notes can outgrow one merge context, so the merge may need levels.
- **Long `read` pages.** Readers paged with `offset`/`limit` by themselves. The audit, not
  the prompt, proves that they reached the last line.

## Considered Options

- **One reader per lens.** Rejected for source lenses: it cannot hold a whole repository, and
  it is slower at the same cost. Still fine for small corpora such as mockups or summaries.
- **A lens agent that starts its own readers (`allowNestedSubagents`).** Not needed: the
  partition step is deterministic, so the workflow can fan out. Nesting adds a model decision
  where a script will do. Not tested.
- **Let a model choose the partitions.** Rejected: partitions must cover every file exactly
  once, which a script guarantees and a model does not.

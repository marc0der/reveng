# Output rules

Every agent that writes a document applies all six sections. Write your output in British English.

## 1. Template

- Copy the body of the template: the title and every `##` heading, with the same text, in the same
  order. Add no other `##` heading. Headings below `##` are free.
- Never copy the frontmatter of the template. Your document has none.
- Replace every `{{ … }}` placeholder. Remove every `<!-- … -->` guidance comment.
- Keep a section that has nothing to report. Write `None found.` in it, or `Not established` when
  the evidence is silent.

## 2. IDs

- Write an ID as `<PREFIX>-<NNN>`, where `<NNN>` has three digits, such as `WF-001`. The template
  declares the prefixes of the document.
- Define each item once, in the section that the template names for its prefix: as the first cell
  of a table row, or at the start of a `###` heading followed by `:`, such as
  `### WF-001: Approve an order`.
- Number the items of a prefix from `001`, in the order you define them, without gaps.
- Refer to an item by its ID.

## 3. Citations

- Give every item that has an ID a citation, or write `Not established`.
- Write each path relative to the canonical path of the document: the path where the finished
  document will be, not the path where you write your attempt.
- Follow the citation format of section 6 of the evidence rules.

## 4. Open conflicts

- Record every open conflict (evidence rules, section 5) as a row of the `## Open conflicts`
  table. Give the row an ID of the conflict prefix of the template, both claims, and a citation
  for each claim.
- Refer to the conflict by its ID where it matters in the document.
- When the document has no open conflict, write only `None found.` in the section.

## 5. Diagrams

- Use a Mermaid diagram as the main explanation of flow, state and connected relationships. Write
  it in a fenced block whose info string is `mermaid`.
- Choose the kind of diagram by what it explains:
  - a flowchart for decisions, alternative outcomes, failure paths and loops;
  - a state diagram for lifecycles;
  - a sequence diagram where the order of actors matters;
  - a relationship diagram for connected structure.
- Place the diagram in the section that it explains, after a short orientation, and cite its
  claims in the text next to it.
- Leave a transition that the evidence does not show out of the diagram.
- Every diagram must parse.

## 6. Corrections

- In a correction pass, change only what the listed problems name.
- Renumbering an ID and every reference to it is part of fixing an `id` problem.

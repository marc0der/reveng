# Templates

A template is the contract of one document. It lives in `templates/<document>.md`, where
`<document>` is the name of the document, such as `domain-analysis`. This file is not a template.
The validator reads the contract of a document from its template, never from code.

Each writing spec adds the template of its own document.

## Frontmatter

The YAML frontmatter has exactly two keys:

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
- `ids` maps each ID prefix of the document to the `##` heading of the section where its items are
  defined. A prefix is 2 to 4 capital letters, and belongs to one template in the package.
  `ids` may hold the conflict prefix alone. Each entry has these keys:
  - `section` is required. It names a `##` heading of the body other than `## Sources`.
  - `diagram` is optional and defaults to `false`. With `diagram: true`, every item of the prefix
    is defined by a `###` heading, and its section holds at least one Mermaid diagram.
  - `conflicts` is optional and defaults to `false`. Exactly one prefix of a template has
    `conflicts: true`. Its `section` is `## Open conflicts`, and no other prefix names that
    section.

## Body

The body is the skeleton of the document: the title, every `##` heading, and guidance for the
writer.

- Write a placeholder as `{{ … }}`. The writer replaces each one.
- Write guidance as an HTML comment `<!-- … -->`. The writer removes each one.
- The `##` headings are mandatory. A document repeats them with the same text, in the same order.
- The last two `##` headings are `## Open conflicts` and `## Sources`, in that order.

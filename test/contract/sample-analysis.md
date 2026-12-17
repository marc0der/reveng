---
document: sample-analysis
ids:
  ITM: { section: "## 2. Items" }
  FLW: { section: "## 3. Flows", diagram: true }
  SCN: { section: "## Open conflicts", conflicts: true }
---

# Sample analysis

<!-- A template for the tests of the contract script. Copy this body and fill it in. -->

## 1. Summary

{{ One paragraph that says what the application does. }}

## 2. Items

<!-- Define each item as the first cell of a table row, and cite it. -->

| ID | Item | Evidence |
|----|------|----------|
| ITM-001 | {{ name of the item }} | {{ citation or Not established }} |

## 3. Flows

<!-- Define each flow with a ### heading, a Mermaid diagram and a citation. -->

### FLW-001: {{ name of the flow }}

```mermaid
flowchart LR
  A[{{ start }}] --> B[{{ end }}]
```

## Open conflicts

<!-- One row per conflict, with a citation for each claim. Write None found. when there is none. -->

| ID | Claim A | Claim B |
|----|---------|---------|
| SCN-001 | {{ first claim and citation }} | {{ second claim and citation }} |

## Sources

<!-- One reference definition per line. Write None found. when the document cites nothing. -->

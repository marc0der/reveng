# Sample analysis

## 1. Summary

The sample application takes orders from customers and lets a clerk approve them ([notes][notes]).

## 2. Items

| ID | Item | Evidence |
|----|------|----------|
| ITM-001 | Order | [order notes][notes] |

## 3. Flows

### FLW-001: Approve an order

A clerk approves each submitted order ([approval notes][notes]).

```mermaid
flowchart LR
  A[Submitted order] --> B[Approved order]
```

## Open conflicts

| ID | Claim A | Claim B |
|----|---------|---------|
| SCN-001 | One clerk approves an order ([notes][notes]). | The screen shows two approval buttons ([screen][screen]). |

## Sources

[notes]: ../evidence/notes.md#L1-L3
[screen]: ../evidence/screen.png

# 0002. Move approvals to a workflow engine

Status: Accepted

This record describes the target of a migration, not the current application. Brightwater Orders does not work this way today.
The company and every name here are invented.

## Decision

Replace the approval service with a workflow engine. The engine will route each submitted order to its approvers.

## Consequence

The approval service and its stored procedure will be retired once the engine runs every approval.

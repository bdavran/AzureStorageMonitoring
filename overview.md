# StorageKeeper Monitor

Read-only disk and folder monitoring for Azure DevOps self-hosted agents.

- **Storage Monitor hub** under Pipelines shows every fixed disk of every monitored server.
- **StorageKeeperMonitor@1** measures disks and folders on the agent and attaches the result to the run.
- Unreadable disks are shown as unknown, never as healthy.

The extension cannot delete anything: it asks only for the `vso.build` and `vso.agentpools` read scopes.

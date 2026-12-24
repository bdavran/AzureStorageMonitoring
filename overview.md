# StorageKeeper Monitor

Shows the free disk space of all agent servers under **Pipelines → Storage Monitor**.

- A script on one management server finds the servers in your agent pools and reads their disks remotely. No pipeline runs.
- A server that cannot be reached is shown as "No recent data", never as healthy.
- The extension only reads its own data. It cannot delete or start anything.

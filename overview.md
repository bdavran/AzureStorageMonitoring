# StorageKeeper Monitor

Shows the free disk space of all agent servers under **Collection settings → Extensions → Storage Monitor**.

- A script on one management server finds the servers in your agent pools and reads their disks remotely: Windows over WinRM or WMI, Linux over SSH. No pipeline runs.
- A server that cannot be reached is shown as "No recent data", never as healthy.
- **Measure now** asks that script for a new measurement. The extension writes nothing but this request, into its own data, and cannot change anything on a server.

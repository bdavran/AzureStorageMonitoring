import { describe, expect, it } from 'vitest';
import { diskStatus, measureDisks, parseDf, parseDfErrors, parseWindowsDisks } from './disks';

const HEADER = 'Filesystem     Type     1024-blocks     Used Available Capacity Mounted on';

describe('parseWindowsDisks', () => {
  it('reads a single disk, which PowerShell does not wrap in an array', () => {
    expect(parseWindowsDisks('{"DeviceID":"C:","Size":1000,"FreeSpace":100}')).toEqual([
      { path: 'C:', totalBytes: 1000, freeBytes: 100, freePercent: 10 },
    ]);
  });

  it('keeps an unreadable disk as unknown instead of reporting it as empty', () => {
    expect(
      parseWindowsDisks(
        '[{"DeviceID":"C:","Size":1000,"FreeSpace":0},{"DeviceID":"D:","Size":null,"FreeSpace":null}]'
      )
    ).toEqual([
      { path: 'C:', totalBytes: 1000, freeBytes: 0, freePercent: 0 },
      { path: 'D:', totalBytes: null, freeBytes: null, freePercent: null },
    ]);
  });

  it('returns no disks for empty output', () => {
    expect(parseWindowsDisks('  \r\n')).toEqual([]);
  });
});

describe('parseDf', () => {
  it('keeps real file systems, skips virtual ones and allows spaces in the mount point', () => {
    const disks = parseDf(
      [
        HEADER,
        'tmpfs          tmpfs        1000     10       990       1% /run',
        'devtmpfs       devtmpfs     1000     10       990       1% /dev',
        'overlay        overlay      1000     10       990       1% /var/lib/docker/x',
        '/dev/loop0     squashfs     1000   1000         0     100% /snap/core',
        'efivarfs       efivarfs     1000     10       990       1% /sys/firmware/efi/efivars',
        '/dev/sr0       iso9660      1000   1000         0     100% /media/cdrom',
        '/dev/sda1      ext4         1000    700       250      74% /',
        '/dev/sdb1      xfs          2000    500      1500      25% /data disk',
      ].join('\n')
    );
    expect(disks).toEqual([
      { path: '/', totalBytes: 1024000, freeBytes: 256000, freePercent: 25 },
      { path: '/data disk', totalBytes: 2048000, freeBytes: 1536000, freePercent: 75 },
    ]);
  });

  it('lists a device mounted twice once, under its shortest path', () => {
    const disks = parseDf(
      [
        HEADER,
        '/dev/sda1 ext4 1000 700 250 74% /srv/bind/mount',
        '/dev/sda1 ext4 1000 700 250 74% /',
      ].join('\n')
    );
    expect(disks.map((d) => d.path)).toEqual(['/']);
  });

  it('uses the overlay root when a container has no other disk', () => {
    const disks = parseDf(
      [HEADER, 'overlay overlay 1000 700 250 74% /', 'tmpfs tmpfs 10 1 9 10% /dev/shm'].join('\n')
    );
    expect(disks.map((d) => d.path)).toEqual(['/']);
  });
});

describe('parseDfErrors', () => {
  it('reports a disk with I/O errors as unknown, because df omits it from its table', () => {
    const stderr = [
      'df: /data disk: Input/output error',
      'df: /run/docker/netns/x: Permission denied',
    ].join('\n');
    expect(parseDfErrors(stderr)).toEqual([
      { path: '/data disk', totalBytes: null, freeBytes: null, freePercent: null },
    ]);
  });
});

describe('diskStatus', () => {
  it('uses strict "below" thresholds and never treats an unread disk as healthy', () => {
    const thresholds = { warningFreePercent: 15, criticalFreePercent: 10 };
    const status = (freePercent: number | null) =>
      diskStatus({ path: 'C:', totalBytes: 100, freeBytes: freePercent, freePercent }, thresholds);
    expect([9.9, 10, 14.9, 15, null].map(status)).toEqual([
      'critical',
      'warning',
      'warning',
      'healthy',
      'unknown',
    ]);
  });
});

describe('measureDisks', () => {
  it('measures at least one disk on the machine running the tests', async () => {
    const disks = await measureDisks();
    expect(disks.length).toBeGreaterThan(0);
    expect(disks[0].totalBytes).toBeGreaterThan(0);
  });
});

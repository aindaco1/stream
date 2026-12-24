import test from 'node:test';
import { assertConsumerPin } from '@dustwave/test-core/consumer-pin';

test('sharing and field help use the reviewed Site Shell and Admin Shell', () => {
  assertConsumerPin({
    root: process.cwd(),
    expectedCommit: '9ff538c5c4067430036b713b6b414fda131a1822',
    packages: { 'site-shell': '0.11.0', 'admin-shell': '0.26.0' },
    lockfiles: [{ path: 'package-lock.json', packages: {
      'shared/dust-wave-platform/packages/site-shell': '0.11.0',
      'shared/dust-wave-platform/packages/admin-shell': '0.26.0'
    } }]
  });
});

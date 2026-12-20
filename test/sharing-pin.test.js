import test from 'node:test';
import { assertConsumerPin } from '@dustwave/test-core/consumer-pin';

test('sharing and field help use the reviewed Site Shell and Admin Shell', () => {
  assertConsumerPin({
    root: process.cwd(),
    expectedCommit: '55a2d2bf71ea91fd8ad23740ee3cd680d86d1153',
    packages: { 'site-shell': '0.11.0', 'admin-shell': '0.25.0' },
    lockfiles: [{ path: 'package-lock.json', packages: {
      'shared/dust-wave-platform/packages/site-shell': '0.11.0',
      'shared/dust-wave-platform/packages/admin-shell': '0.25.0'
    } }]
  });
});

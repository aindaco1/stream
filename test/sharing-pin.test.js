import test from 'node:test';
import { assertConsumerPin } from '@dustwave/test-core/consumer-pin';

test('sharing and field help use the reviewed Site Shell and Admin Shell', () => {
  assertConsumerPin({
    root: process.cwd(),
    expectedCommit: 'd8fdb413a260dc63e1158dffd100caad18ecc63a',
    packages: { 'site-shell': '0.11.0', 'admin-shell': '0.34.0' },
    lockfiles: [{ path: 'package-lock.json', packages: {
      'shared/dust-wave-platform/packages/site-shell': '0.11.0',
      'shared/dust-wave-platform/packages/admin-shell': '0.34.0'
    } }]
  });
});

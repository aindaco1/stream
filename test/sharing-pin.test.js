import test from 'node:test';
import { assertConsumerPin } from '@dustwave/test-core/consumer-pin';

test('public player sharing and cards use the reviewed Site Shell', () => {
  assertConsumerPin({
    root: process.cwd(),
    expectedCommit: '9896d00f06027e77a16f2a703115f39eef1c8916',
    packages: { 'site-shell': '0.9.0' },
    lockfiles: [{ path: 'package-lock.json', packages: { 'shared/dust-wave-platform/packages/site-shell': '0.9.0' } }]
  });
});

import test from 'node:test';
import { assertConsumerPin } from '@dustwave/test-core/consumer-pin';

test('public player sharing and cards use the reviewed Site Shell', () => {
  assertConsumerPin({
    root: process.cwd(),
    expectedCommit: '5009d9deea1d9d3a958d00e6ccbc2786f9fdd2e1',
    packages: { 'site-shell': '0.11.0' },
    lockfiles: [{ path: 'package-lock.json', packages: { 'shared/dust-wave-platform/packages/site-shell': '0.11.0' } }]
  });
});

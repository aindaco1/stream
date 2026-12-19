import test from 'node:test';
import { assertConsumerPin } from '@dustwave/test-core/consumer-pin';

test('public player sharing and cards use the reviewed Site Shell', () => {
  assertConsumerPin({
    root: process.cwd(),
    expectedCommit: 'abdff82bf5fea872cd8e249a5ca01e8e12b6cc56',
    packages: { 'site-shell': '0.10.1' },
    lockfiles: [{ path: 'package-lock.json', packages: { 'shared/dust-wave-platform/packages/site-shell': '0.10.1' } }]
  });
});

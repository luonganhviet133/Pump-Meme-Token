import './env.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DICH, lenhXa } from '../src/vps.ts';

test('địa chỉ VPS không thể chèn tùy chọn hay lệnh', () => {
  for (const x of ['root@203.0.113.5', 'vps.example.com', 'u_1@a-b.vn']) assert.ok(DICH.test(x), x);
  for (const x of ['-oProxyCommand=x', 'root@-x', 'root@a b', 'a;ls', 'root@$(id)', '', 'root@a\nb']) assert.ok(!DICH.test(x), x);
  assert.match(lenhXa('v26.13.1'), /cai-dat\.sh" "\$T" v26\.13\.1$/); assert.ok(!readFileSync(new URL('../vps/cai-dat.sh', import.meta.url), 'utf8').includes('\r'));
});

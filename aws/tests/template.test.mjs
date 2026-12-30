import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const tpl = readFileSync(path.join(here, '../template.yaml'), 'utf8');
const samconfig = readFileSync(path.join(here, '../samconfig.toml.example'), 'utf8');

test('template: DynamoDB 온디맨드 테이블 1개(PK/SK/ttl) + HTTP API 3경로', () => {
  assert.match(tpl, /Transform: AWS::Serverless-2016-10-31/);
  assert.equal((tpl.match(/Type: AWS::DynamoDB::Table/g) || []).length, 1);
  assert.match(tpl, /BillingMode: PAY_PER_REQUEST/);
  assert.match(tpl, /AttributeName: ttl/);
  assert.match(tpl, /TimeToLiveSpecification:/);
  assert.match(tpl, /Type: AWS::Serverless::HttpApi/);
  for (const p of ['/kidscafe', '/welfare', '/health']) {
    assert.ok(tpl.includes(`Path: ${p}`), `missing path ${p}`);
  }
  for (const m of ['GET', 'OPTIONS']) assert.ok(tpl.includes(`Method: ${m}`));
});

test('template: 수집 Lambda 2종 + EventBridge 스케줄 (KST→UTC 환산)', () => {
  assert.match(tpl, /Handler: collect-kidscafe\.handler/);
  assert.match(tpl, /Handler: collect-welfare\.handler/);
  assert.match(tpl, /Handler: api\.handler/);
  assert.match(tpl, /Runtime: nodejs24\.x/);
  // 키즈카페: 매일 08:30 KST = 23:30 UTC 전날
  assert.ok(tpl.includes('cron(30 23 * * ? *)'));
  // 화 11:05 KST = 02:05 UTC 화
  assert.ok(tpl.includes('cron(5 2 ? * TUE *)'));
  // 화 17:00 KST = 08:00 UTC 화
  assert.ok(tpl.includes('cron(0 8 ? * TUE *)'));
  // 복지관: 매일 09:30 KST = 00:30 UTC
  assert.ok(tpl.includes('cron(30 0 * * ? *)'));
  assert.equal((tpl.match(/Type: Schedule/g) || []).length, 4);
});

test('samconfig: 리전 ap-northeast-2 기본', () => {
  assert.match(samconfig, /region = "ap-northeast-2"/);
});

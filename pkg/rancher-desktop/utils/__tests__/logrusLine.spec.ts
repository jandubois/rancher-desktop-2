// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

import { formatLogrusLine } from '../logrusLine';

describe('formatLogrusLine', () => {
  it('formats a line without other fields', () => {
    expect(formatLogrusLine('{"level":"debug","msg":"Time sync: drift 35ms within threshold","time":"2026-12-02T17:53:33-07:00"}'))
      .toBe('2026-12-02T17:53:33-07:00 \x1b[2;36mDEBUG\x1b[0m Time sync: drift 35ms within threshold');
  });

  it('shows warning as WARN and quotes a value that needs it', () => {
    expect(formatLogrusLine('{"error":"listen tcp 0.0.0.0:5355: bind: address already in use","level":"warning","msg":"failed to listen tcp: 0.0.0.0:5355","time":"2026-11-27T15:54:12-07:00"}'))
      .toBe('2026-11-27T15:54:12-07:00 \x1b[33mWARN\x1b[0m  failed to listen tcp: 0.0.0.0:5355 error="listen tcp 0.0.0.0:5355: bind: address already in use"');
  });

  it('sorts the other fields by key and leaves an empty value bare', () => {
    expect(formatLogrusLine('{"component":"services-api","endpoint":"/services/dhcp/leases","level":"info","method":"GET","msg":"gvproxy API request","outcome":"success","source":"","time":"2026-11-27T15:53:56-07:00"}'))
      .toBe('2026-11-27T15:53:56-07:00 \x1b[36mINFO\x1b[0m  gvproxy API request component=services-api endpoint=/services/dhcp/leases method=GET outcome=success source=');
  });

  it('quotes a value with a character that logrus quotes', () => {
    expect(formatLogrusLine('{"hostAddress":"127.0.0.1:60448","level":"trace","msg":"m","time":"t","version":"^1.2"}'))
      .toBe('t \x1b[2;37mTRACE\x1b[0m m hostAddress="127.0.0.1:60448" version=^1.2');
  });

  it('writes a value that is not a string as JSON', () => {
    expect(formatLogrusLine('{"level":"error","msg":"exited","time":"t","code":1,"ok":false}'))
      .toBe('t \x1b[31mERROR\x1b[0m exited code=1 ok=false');
  });

  it.each([
    ['a plain-text line', 'time="2026-11-27T15:53:56-07:00" level=info msg="plain"'],
    ['a JSON line without msg', '{"level":"info","time":"2026-11-27T15:53:56-07:00"}'],
    ['a JSON value that is not an object', '"text"'],
  ])('returns %s unchanged', (_, line) => {
    expect(formatLogrusLine(line)).toBe(line);
  });
});

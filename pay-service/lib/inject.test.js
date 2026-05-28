'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { jsonForScript } = require('./inject');

test('escapes </script> so it cannot break out of the tag', () => {
  const out = jsonForScript({ desc: 'evil</script><img src=x onerror=alert(1)>' });
  assert.ok(!out.includes('</script>'), 'no raw </script>');
  assert.ok(out.includes('\\u003c/script\\u003e'));
});

test('escapes < > and &', () => {
  const out = jsonForScript({ a: '<', b: '>', c: '&' });
  assert.ok(!/[<>&]/.test(out), `still contains raw < > &: ${out}`);
  assert.ok(out.includes('\\u003c') && out.includes('\\u003e') && out.includes('\\u0026'));
});

test('escapes the U+2028 / U+2029 line separators', () => {
  const LS = String.fromCharCode(0x2028);
  const PS = String.fromCharCode(0x2029);
  const out = jsonForScript({ s: `a${LS}b${PS}c` });
  assert.ok(!out.includes(LS) && !out.includes(PS), 'no raw separators left');
  assert.ok(out.includes('\\u2028') && out.includes('\\u2029'));
});

test('output is still valid JSON that round-trips to the original value', () => {
  const value = {
    meta: { accountNumber: 'A&B</script>' },
    transactions: [{ id: 1, desc: '<x> & </y>', amount: 5 }],
  };
  assert.deepEqual(JSON.parse(jsonForScript(value)), value);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { luhn, cardIssuer, cardNumber, iban, ibanPrefix, tokenShape, secretKind, isSecret } from '../falcon-agent/engine-addon/detectors.js';

test('detectors: Luhn check digit', () => {
  assert.equal(luhn('4111111111111111'), true);
  assert.equal(luhn('4111111111111112'), false);
  assert.equal(luhn('79927398713'), true);
});

test('detectors: card numbers need a known issuer and a valid Luhn digit', () => {
  for (const good of [
    '4111 1111 1111 1111', // Visa
    '5500-0000-0000-0004', // Mastercard
    '2223000048400011', // Mastercard 2-series
    '378282246310005', // Amex
    '6011111111111117', // Discover
    '3530111333300000', // JCB
    '30569309025904', // Diners
    '8600123412341239', // Uzcard (Falcon's addition)
    '9860123412341232', // Humo (Falcon's addition)
    '2200123412341236', // Mir (Falcon's addition)
    '2204000000000000', // Mir top of range
  ]) assert.equal(cardNumber(good), true, good);
  for (const bad of [
    '4111111111111112', // Luhn fails
    '1234567812345670', // passes Luhn, no issuer
    '9999999999999995', // no issuer
    '2205000000000009', // just past the Mir range
    '4111 1111', // too short
    '41111111111111111111', // too long
    'not a number',
  ]) assert.equal(cardNumber(bad), false, bad);
  assert.equal(cardNumber(4111111111111111), false, 'only text is checked');
});

test('detectors: issuer prefixes include Uzcard, Humo and Mir', () => {
  assert.equal(cardIssuer('8600000000000000'), true);
  assert.equal(cardIssuer('9860000000000000'), true);
  for (const p of ['2200', '2201', '2202', '2203', '2204']) assert.equal(cardIssuer(`${p}000000000000`), true, p);
  assert.equal(cardIssuer('8601000000000000'), false);
  assert.equal(cardIssuer('9861000000000000'), false);
});

test('detectors: IBAN length per country and mod-97', () => {
  assert.equal(iban('GB82 WEST 1234 5698 7654 32'), true);
  assert.equal(iban('DE89370400440532013000'), true);
  assert.equal(iban('de89 3704 0044 0532 0130 00'), true, 'lower case and spaces');
  assert.equal(iban('GB82WEST12345698765433'), false, 'check digits fail');
  assert.equal(iban('DE8937040044053201300'), false, 'wrong length');
  assert.equal(iban('XX89370400440532013000'), false, 'unknown country');
  assert.equal(ibanPrefix('GB82 WEST 1234 5698 7654 32 please'), 'GB82 WEST 1234 5698 7654 32');
  assert.equal(ibanPrefix('GB82 WEST 1234 5698 7654 33 please'), '');
});

test('detectors: token shapes', () => {
  for (const t of [
    'sk-or-v1-0123456789abcdefABCDEF0123',
    'sk-proj-abcdefghijklmnop',
    'ghp_0123456789abcdefghij',
    'xoxb-0123456789-abcdefghijkl',
    'AKIAABCDEFGHIJKLMNOP',
    'AIzaSyA0123456789abcdefghijklmnopqrstu',
    '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcDEF123_-',
    '-----BEGIN RSA PRIVATE KEY-----',
    'Bearer abcdefghijklmnop0123',
  ]) assert.equal(tokenShape(t), true, t);
  for (const t of ['hello world', 'sk-short', 'my order 12345', 'Bearer of good news']) assert.equal(tokenShape(t), false, t);
});

test('detectors: secretKind names the secret inside a longer text', () => {
  assert.equal(secretKind('My card is 4111 1111 1111 1111, expiry 12/29'), 'card');
  assert.equal(secretKind('Uzcard: 8600 1234 1234 1239'), 'card');
  assert.equal(secretKind('Pay to GB82 WEST 1234 5698 7654 32 please'), 'iban');
  assert.equal(secretKind('key sk-or-v1-0123456789abcdefABCDEF0123'), 'token');
  assert.equal(secretKind('the password is hunter2-long', { knownSecrets: ['hunter2-long'] }), 'known');
  assert.equal(secretKind('short', { knownSecrets: ['short'] }), '', 'very short known values are ignored');
  assert.equal(secretKind('Hello Aziz, see you at 5pm. Order 1234567812345670.'), '');
  assert.equal(secretKind('Call me at +998 90 123 45 67'), '');
  assert.equal(secretKind(''), '');
  assert.equal(secretKind(null), '');
  assert.equal(isSecret('4111111111111111'), true);
  assert.equal(isSecret('nothing here'), false);
});

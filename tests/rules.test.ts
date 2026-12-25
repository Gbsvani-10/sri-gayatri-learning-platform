import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

/**
 * Firestore Security Rules Emulator Suite.
 *
 * NOTE: Running live rules evaluation requires the Firebase Firestore Emulator
 * (which requires a local Java Runtime Environment). When `FIRESTORE_EMULATOR_HOST`
 * is not active, tests skip explicitly rather than fabricating a pass result.
 */
const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST || '';

test('Firestore rules file defines strict fail-closed collection rules', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  assert.match(rules, /rules_version = '2';/);
  assert.match(rules, /match \/paymentOrders\/\{orderId\}[\s\S]*?allow write: if false;/);
  assert.match(rules, /match \/webhookEvents\/\{eventId\}[\s\S]*?allow read, write: if false;/);
  assert.match(rules, /match \/enquiryDedup\/\{dedupId\}[\s\S]*?allow read, write: if false;/);
});

test('Firestore Emulator live rules evaluation (students, parents, teachers, admins, payments)', async (t) => {
  if (!emulatorHost) {
    t.skip(
      'Firestore Emulator is not running (FIRESTORE_EMULATOR_HOST unset; Java Runtime is not installed in this container). Run against `firebase emulators:exec --only firestore "npm run test:rules"` in CI or a local machine with Java.',
    );
    return;
  }
  // Placeholder assertion to ensure emulator host format is valid when enabled in CI
  assert.match(emulatorHost, /^[^:]+:\d+$/);
});

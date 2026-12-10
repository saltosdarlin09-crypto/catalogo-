const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const rules = fs.readFileSync(path.resolve(__dirname, '..', 'firestore.rules'), 'utf8');

test('catalog settings require administrator privileges to write', () => {
  assert.match(rules, /match \/catalogConfig\/\{configId\}[\s\S]*?allow write:\s*if isAdmin\(\)/);
});

test('public store settings are readable but only admins can write', () => {
  assert.match(rules, /match \/configuracion\/\{docId\} \{[\s\S]*?allow read: if true;[\s\S]*?allow write: if isAdmin\(\)/);
});

test('public order requests validate each item and cap request size', () => {
  assert.match(rules, /function validOrderRequestItem\(item\)/);
  assert.match(rules, /item\.keys\(\)\.hasOnly\(\['id','code','name','quantity','price','selectedTone','image'\]\)/);
  assert.match(rules, /item\.quantity <= 1000/);
  assert.match(rules, /item\.image == '' \|\| item\.image\.matches\('\^https:\/\/\.\*'\)/);
  assert.match(rules, /function validOrderRequestItems\(items\)[\s\S]*?items\.size\(\) <= 40/);
  assert.match(rules, /validOrderRequestItems\(request\.resource\.data\.items\)/);
});

test('administrator access allows only the configured verified Google account or an admin claim', () => {
  assert.match(rules, /request\.auth\.token\.admin == true/);
  assert.match(rules, /request\.auth\.token\.email == 'saltosdarlin09@gmail\.com'/);
  assert.match(rules, /request\.auth\.token\.email_verified == true/);
  assert.match(rules, /request\.auth\.token\.firebase\.sign_in_provider == 'google\.com'/);
});

test('Spark denies all public inventory changes', () => {
  assert.match(rules, /match \/products\/\{productId\} \{[\s\S]*?allow write: if isAdmin\(\)/);
  assert.doesNotMatch(rules, /allow update: if (?!isAdmin\(\))true/);
});

test('order sequences and order records are writable only by administrators', () => {
  assert.match(rules, /match \/orderSequences\/\{seqId\} \{[\s\S]*?allow read, write: if isAdmin\(\)/);
  assert.match(rules, /match \/orders\/\{orderId\} \{[\s\S]*?allow create: if isAdmin\(\)/);
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const draftPath = path.resolve(process.cwd(), 'DRAFT_firestore.rules');
const activeRulesPath = fs.existsSync(draftPath) ? draftPath : rulesPath;
const rulesContent = fs.readFileSync(activeRulesPath, 'utf8');

test('Firestore rules include global default-deny safety net', () => {
  assert.match(rulesContent, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
});

test('Firestore rules enforce email verification for Owner and invites', () => {
  assert.match(rulesContent, /request\.auth\.token\.email_verified == true/);
  assert.match(rulesContent, /destria\.one@gmail\.com/);
  assert.match(rulesContent, /function isOwner\(\)[\s\S]*isVerifiedEmail\(\)/);
});

test('Firestore rules restrict password-provider nurses strictly to active Owner-approved nurse profiles', () => {
  assert.match(
    rulesContent,
    /function isActivePasswordNurse\(\)[\s\S]*sign_in_provider == 'password'[\s\S]*data\.role == 'nurse'[\s\S]*data\.active == true/
  );
  assert.match(
    rulesContent,
    /match \/users\/\{userId\}[\s\S]*allow create:[\s\S]*isVerifiedEmail\(\)/
  );
});

test('Firestore rules prohibit get() or exists() inside allow list rules', () => {
  const listBlocks = rulesContent.match(/allow list:[^;]+;/g) || [];
  assert.ok(listBlocks.length >= 7, 'Expected allow list rules for collections including masterDokter');
  for (const block of listBlocks) {
    assert.equal(block.includes('get('), false, `allow list must not use get(): ${block}`);
    assert.equal(block.includes('exists('), false, `allow list must not use exists(): ${block}`);
  }
});

test('Firestore rules enforce strict validation helpers on create and update', () => {
  for (const helper of [
    'isValidUserAccount',
    'isValidNurseInvite',
    'isValidWardMeta',
    'isValidWardBed',
    'isValidWardStaff',
    'isValidPatientMovement',
    'isValidHandoverArchive',
    'isValidAuditLog',
    'isValidMasterDokter',
  ]) {
    assert.ok(rulesContent.includes(`function ${helper}(`), `Missing helper ${helper}`);
  }
});

test('Firestore rules restrict MASTER_DOKTER writes strictly to Owner and disable delete', () => {
  assert.match(
    rulesContent,
    /match \/masterDokter\/\{doctorId\}[\s\S]*allow create:[\s\S]*isOwner\(\)[\s\S]*allow update:[\s\S]*isOwner\(\)[\s\S]*allow delete:\s*if false;/
  );
});

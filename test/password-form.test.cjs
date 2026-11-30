'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { isLikelyLoginForm } = require('../src/shared/login-form.cjs');

test('ordinary pages and hidden forms never trigger password prompts', () => {
  assert.equal(isLikelyLoginForm({visible:false,passwordInputs:[{autocomplete:'current-password'}],hasUserField:true}),false);
  assert.equal(isLikelyLoginForm({passwordInputs:[],hasUserField:false}),false);
  assert.equal(isLikelyLoginForm({passwordInputs:[{autocomplete:'current-password'}],hasUserField:false}),true);
});
test('standard username plus one current password is a login form', () => {
  assert.equal(isLikelyLoginForm({passwordInputs:[{autocomplete:'current-password'}],hasUserField:true}),true);
  assert.equal(isLikelyLoginForm({passwordInputs:[{name:'password'}],hasUserField:true}),true);
});
test('registration, password-change and confirmation forms are excluded', () => {
  assert.equal(isLikelyLoginForm({passwordInputs:[{autocomplete:'new-password'}],hasUserField:true}),false);
  assert.equal(isLikelyLoginForm({passwordInputs:[{name:'new_password'}],hasUserField:true}),false);
  assert.equal(isLikelyLoginForm({passwordInputs:[{autocomplete:'current-password'},{autocomplete:'new-password'}],hasUserField:true}),false);
  assert.equal(isLikelyLoginForm({passwordInputs:[{autocomplete:'current-password',disabled:true}],hasUserField:true}),false);
});

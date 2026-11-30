'use strict';

function isLikelyLoginForm({ visible = true, passwordInputs = [], hasUserField = false } = {}) {
  if (!visible || !Array.isArray(passwordInputs) || passwordInputs.length !== 1) return false;
  const pass = passwordInputs[0] || {};
  if (pass.disabled || pass.readOnly) return false;
  const metadata = `${pass.name || ''} ${pass.id || ''} ${pass.autocomplete || ''}`;
  if (pass.autocomplete === 'new-password' || /confirm|repeat|new.?password/i.test(metadata)) return false;
  return Boolean(hasUserField || pass.autocomplete === 'current-password');
}
module.exports = { isLikelyLoginForm };

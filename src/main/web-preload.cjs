'use strict';
const { ipcRenderer } = require('electron');
const sent = new WeakSet();
let autofillPrompted = false;

function visible(el) {
  if (!el || !el.isConnected) return false;
  const style = getComputedStyle(el);
  const rect = el.getBoundingClientRect();
  return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) !== 0 && rect.width > 0 && rect.height > 0;
}
function isLoginForm(form) {
  if (!(form instanceof HTMLFormElement) || !visible(form)) return false;
  const passwords = [...form.querySelectorAll('input[type="password"]')].filter(visible);
  const user = form.querySelector('input[autocomplete="username"],input[type="email"],input[autocomplete="email"],input[name*="user" i],input[name*="email" i],input[type="text"]');
  const hasUser = !!user && visible(user) && !user.disabled && !user.readOnly;
  if (passwords.length !== 1) return false;
  const pass = passwords[0];
  if (pass.disabled || pass.readOnly || pass.autocomplete === 'new-password' || /confirm|repeat|new.?password/i.test(`${pass.name} ${pass.id} ${pass.autocomplete}`)) return false;
  return hasUser || pass.autocomplete === 'current-password';
}
function scanLoginForms() {
  if (autofillPrompted) return;
  const forms = [...document.forms].filter(isLoginForm);
  if (forms.length) {
    autofillPrompted = true;
    ipcRenderer.send('clarune:login-form-detected');
  }
}
function watchForms() {
  document.addEventListener('submit', event => {
    const form = event.target;
    if (!isLoginForm(form) || sent.has(form)) return;
    const password = [...form.querySelectorAll('input[type="password"]')].find(visible);
    const user = form.querySelector('input[autocomplete="username"],input[type="email"],input[autocomplete="email"],input[name*="user" i],input[name*="email" i],input[type="text"]');
    if (!password?.value) return;
    sent.add(form);
    ipcRenderer.send('clarune:credential-submit', { username: user?.value || '', password: password.value });
  }, true);
  ipcRenderer.on('clarune:fill-credentials', (_event, items) => {
    if (!Array.isArray(items) || !items.length) return;
    const form = [...document.forms].find(isLoginForm);
    if (!form) return;
    const entry = items[0];
    const user = form.querySelector('input[autocomplete="username"],input[type="email"],input[autocomplete="email"],input[name*="user" i],input[name*="email" i],input[type="text"]');
    const pass = [...form.querySelectorAll('input[type="password"]')].find(visible);
    if (user && !user.value) { user.value=entry.username; user.dispatchEvent(new Event('input',{bubbles:true})); user.dispatchEvent(new Event('change',{bubbles:true})); }
    if (pass && !pass.value) { pass.value=entry.password; pass.dispatchEvent(new Event('input',{bubbles:true})); pass.dispatchEvent(new Event('change',{bubbles:true})); }
  });
  scanLoginForms();
  const observer = new MutationObserver(() => scanLoginForms());
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class','style','type','autocomplete'] });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watchForms, {once:true}); else watchForms();

(function () {
  'use strict';

  var form = document.getElementById('form');
  var setupForm = document.getElementById('setupForm');
  var err = document.getElementById('err');
  var setupErr = document.getElementById('setupErr');

  async function post(path, data) {
    var res = await fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-GP-Client': '1' },
      body: JSON.stringify(data)
    });
    var body = null;
    try { body = await res.json(); } catch (e) { body = null; }
    if (!res.ok) throw new Error((body && body.message) || 'فشلت العملية');
    return body;
  }

  fetch('/api/setup/status', { credentials: 'same-origin' })
    .then(function (r) { return r.json(); })
    .then(function (d) {
      if (d && d.needsSetup) {
        form.classList.add('hide');
        setupForm.classList.remove('hide');
      }
    })
    .catch(function () { /* ignore */ });

  form.addEventListener('submit', async function (ev) {
    ev.preventDefault();
    err.textContent = '';
    var btn = form.querySelector('button');
    btn.disabled = true;
    try {
      await post('/api/auth/login', {
        email: form.elements.email.value,
        password: form.elements.password.value
      });
      location.href = '/app';
    } catch (e) {
      err.textContent = e.message;
      btn.disabled = false;
    }
  });

  setupForm.addEventListener('submit', async function (ev) {
    ev.preventDefault();
    setupErr.textContent = '';
    var btn = setupForm.querySelector('button');
    btn.disabled = true;
    try {
      await post('/api/setup', {
        name: setupForm.elements.name.value,
        email: setupForm.elements.email.value,
        password: setupForm.elements.password.value
      });
      location.href = '/app';
    } catch (e) {
      setupErr.textContent = e.message;
      btn.disabled = false;
    }
  });
})();

(function () {
  var form = document.getElementById('form');
  var err = document.getElementById('err');
  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    err.textContent = '';
    var btn = form.querySelector('button');
    btn.disabled = true;
    try {
      var res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-GP-Client': '1' },
        body: JSON.stringify({ email: form.email.value, password: form.password.value })
      });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok) { err.textContent = data.message || 'تعذر تسجيل الدخول'; return; }
      location.href = '/app';
    } catch (ex) {
      err.textContent = 'تعذر الاتصال بالسيرفر';
    } finally {
      btn.disabled = false;
    }
  });
})();

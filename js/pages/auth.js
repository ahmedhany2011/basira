window.BasiraPage = { init: function () {
  UI.init('', false);
  var params = new URLSearchParams(location.search), tab = params.get('tab') === 'signup' ? 'signup' : 'signin';
  var next = params.get('next'); if (!/^[a-z]+\.html$/.test(next || '')) next = 'dashboard.html';
  if (Store.current()) { location.replace(next); return; }
  var root = document.querySelector('#app .wrap');
  var opts = Engine.data.concepts.map(function (c) { return '<option value="' + c.id + '">' + c.name + '</option>'; }).join('');
  root.innerHTML = '<div class="formcard card"><div class="tabs" role="tablist"><button id="t-in" role="tab">تسجيل الدخول</button><button id="t-up" role="tab">حساب جديد</button></div>' +
   '<form id="f" novalidate></form><div class="msg" id="msg" role="alert"></div>' +
   '<p class="mut" style="font-size:.85rem;margin-top:14px">الحسابات تُحفظ في متصفحك فقط (localStorage). لا يوجد خادم، ولا تُرسل أي بيانات.</p></div>';
  var f = document.getElementById('f'), msg = document.getElementById('msg');
  function show(t) {
    tab = t; msg.textContent = '';
    document.getElementById('t-in').className = t === 'signin' ? 'on' : '';
    document.getElementById('t-up').className = t === 'signup' ? 'on' : '';
    f.innerHTML = (t === 'signup' ? '<label for="name">الاسم</label><input id="name" autocomplete="name" required>' : '') +
      '<label for="email">البريد الإلكتروني</label><input id="email" type="email" dir="ltr" autocomplete="email" required>' +
      '<label for="pass">كلمة المرور</label><input id="pass" type="password" dir="ltr" autocomplete="' + (t === 'signup' ? 'new-password' : 'current-password') + '" required>' +
      (t === 'signup' ? '<label for="grade">الصف الدراسي</label><select id="grade">' +
        '<option value="p4">الرابع الابتدائي</option><option value="p5">الخامس الابتدائي</option><option value="p6">السادس الابتدائي</option>' +
        '<option value="e1">الأول الإعدادي</option><option value="e2">الثاني الإعدادي</option><option value="e3">الثالث الإعدادي</option>' +
        '<option value="s1">الأول الثانوي</option><option value="s2">الثاني الثانوي</option><option value="s3">الثالث الثانوي</option>' +
        '<option value="other">أخرى / لا أرغب في التحديد</option></select>' +
        '<label>المادة</label><input value="الرياضيات" disabled>' +
        '<label for="focus">الموضوع الذي تريد التدرب عليه</label><select id="focus">' + opts + '</select>' : '') +
      '<div style="margin-top:20px"><button class="btn" style="width:100%" type="submit">' + (t === 'signup' ? 'إنشاء الحساب' : 'دخول') + '</button></div>';
  }
  f.addEventListener('submit', function (e) {
    e.preventDefault();
    var v = function (id) { var x = document.getElementById(id); return x ? x.value : ''; };
    var r = tab === 'signup'
      ? Store.register({ name: v('name'), email: v('email'), password: v('pass'), grade: v('grade'), focus: v('focus') })
      : Store.login(v('email'), v('pass'));
    if (!r.ok) { msg.className = 'msg'; msg.textContent = r.msg; return; }
    msg.className = 'msg ok'; msg.textContent = 'تم. جارٍ التحويل...';
    location.href = tab === 'signup' ? 'quiz.html?mode=placement' : next;
  });
  document.getElementById('t-in').onclick = function () { show('signin'); };
  document.getElementById('t-up').onclick = function () { show('signup'); };
  show(tab);
  // a remembered address from a previous visit, so signing back in is one step
  var mem = Store.remembered ? Store.remembered() : null;
  if (mem && tab === 'signin') {
    var e = document.getElementById('email');
    if (e) { e.value = mem; var ps = document.getElementById('pass'); if (ps) ps.focus(); }
    msg.className = 'msg ok';
    msg.textContent = 'مرحبًا بعودتك. الحساب محفوظ في هذا المتصفح: اكتب كلمة المرور فقط.';
  }
}};

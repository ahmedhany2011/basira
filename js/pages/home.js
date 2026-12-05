window.BasiraPage = { init: function (act) {
  UI.init('home', false);
  var u = Store.current(), root = document.querySelector('#app .wrap');
  root.innerHTML =
  '<section class="hero"><span class="tag">FROM MISTAKES TO UNDERSTANDING</span>' +
  '<h1>بَصيرة</h1><div class="sub">من الخطأ إلى الفهم</div>' +
  '<p class="lead">منصة تعليمية ذكية لطلاب المرحلة الثانوية. لا تكتفي بتصحيح الإجابة، بل تسأل: <b>لماذا أخطأت؟</b> وما المفهوم الذي يجب أن تفهمه حتى لا تكرر الخطأ؟</p>' +
  '<div class="row" style="justify-content:center">' +
  (u ? '<a class="btn" href="dashboard.html">افتح لوحتي</a><a class="btn ghost" href="quiz.html">ابدأ اختبارًا</a>'
     : '<a class="btn" href="auth.html?tab=signup">ابدأ الآن مجانًا</a><a class="btn ghost" href="auth.html">لدي حساب</a>') +
  '</div></section>' +

  '<section class="stack"><div class="page-head"><h2>المشكلة</h2></div><div class="grid g3">' +
  '<div class="card"><h3>نفس الخطأ يتكرر</h3><p class="mut">الطالب يخطئ في نفس النقطة دون أن يعرف السبب.</p></div>' +
  '<div class="card"><h3>الدرجة لا تكفي</h3><p class="mut">رقم نهائي لا يقول أي مفهوم لم يُفهم، ولا ما الذي يُراجَع أولًا.</p></div>' +
  '<div class="card"><h3>المفاهيم مترابطة</h3><p class="mut">صعوبة في المعادلات قد تعود إلى ضعف في الكسور أو في ترتيب العمليات.</p></div></div></section>' +

  '<section style="margin-top:56px"><div class="page-head"><h2>رحلة الطالب في بصيرة</h2></div><div class="grid g3 steps">' +
  [['إنشاء حساب','بيانات بسيطة والمادة الأولى: الرياضيات.'],['اختبار تحديد المستوى','سؤال لكل مفهوم يقيس الأساسيات خطوة بخطوة.'],['تحليل الإجابات','كل خطأ يُصنَّف: حسابي، قانون، ترتيب عمليات، مفهوم أو خطوة حل.'],['اكتشاف الفجوات','خريطة تربط المفاهيم وتُظهر ما أُتقن وما يحتاج مراجعة.'],['مسار تعلم شخصي','مفاهيم أساسية أولًا ثم الأصعب، مع تدريبات مناسبة.'],['اختبار جديد','مقارنة النتائج بالمحاولات السابقة لقياس التحسن.']]
   .map(function (s) { return '<div class="card"><h3>' + s[0] + '</h3><p class="mut" style="margin:0">' + s[1] + '</p></div>'; }).join('') +
  '</div></section>' +

  '<section style="margin-top:56px"><div class="card" style="background:linear-gradient(135deg,#13214a,#0f2a4a)"><div class="grid g2" style="align-items:center">' +
  '<div><h2>الميزة الأساسية: خريطة الفهم</h2><p class="mut">بدلًا من اقتراح «راجع المعادلات» فقط، تفحص بصيرة المفاهيم السابقة المرتبطة بها. وهي لا تفترض أن السبب هو الكسور مثلًا؛ بل <b>تختبر هذا الاحتمال</b> بأسئلة مناسبة قبل أن تقرر التوصية.</p>' +
  '<a class="btn" href="map.html">شاهد الخريطة</a></div>' +
  '<div class="legend" style="flex-direction:column;font-size:1rem;gap:10px">' +
  '<span><i class="dot" style="background:#22c55e"></i>أخضر: مفهوم متقن</span><span><i class="dot" style="background:#f59e0b"></i>برتقالي: يحتاج مراجعة</span><span><i class="dot" style="background:#3b82f6"></i>أزرق: يحتاج اختبارًا إضافيًا (سبب محتمل)</span><span><i class="dot" style="background:#64748b"></i>رمادي: لم يُختبر بعد</span></div></div></div></section>' +

  '<section style="margin-top:56px"><div class="page-head"><h2>موضوعات النسخة الأولى</h2><p>رياضيات لكل المراحل: 8 مفاهيم مترابطة و38 سؤالًا، وأساسيات الجبر المدرسي.</p></div>' +
  '<div class="row">' + Engine.data.concepts.map(function (c) { return '<span class="badge st-probe">' + c.name + '</span>'; }).join('') + '</div></section>' +
  '<p class="notice" style="margin-top:40px">لا ندّعي تحسنًا فعليًا قبل تجربة حقيقية مع طلاب. المنصة تقيس التغير بين محاولات الطالب نفسه فقط، والتصنيف يعتمد على قواعد واضحة وليس نموذج ذكاء اصطناعي.</p>';
}};

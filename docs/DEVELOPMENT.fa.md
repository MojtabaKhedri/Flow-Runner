<div dir="rtl" align="right">

<h1 dir="rtl">راهنمای توسعه <span dir="ltr">Flow Runner</span></h1>

<h2 dir="rtl">ساخت از سورس</h2>

<p dir="rtl">برای ساخت پروژه به <span dir="ltr">Node.js</span> <strong>نسخه ۲۲ یا جدیدتر</strong> نیاز داری. فرمان‌های زیر را به‌ترتیب اجرا کن:</p>

</div>

<div dir="ltr" align="left">

```sh
git clone https://github.com/MojtabaKhedri/Flow-Runner.git
cd Flow-Runner
npm ci --ignore-scripts --no-fund --no-audit
npm run verify
```

</div>

<div dir="rtl" align="right">

<p dir="rtl">اگر در محیط <span dir="ltr">PowerShell</span> اجرای فرمان <code dir="ltr">npm</code> مسدود بود، از <code dir="ltr">npm.cmd</code> استفاده کن. فرمان <code dir="ltr">verify</code> ساخت، آزمون‌ها، بررسی مجوزها و فایل‌های بسته و سپس بسته‌بندی هر دو هدف کروم و فایرفاکس را انجام می‌دهد. نام پوشه پروژه محدودیتی ندارد.</p>

<h2 dir="rtl">فرمان‌های دوهدف (کروم و فایرفاکس)</h2>

<ul dir="rtl">
  <li dir="rtl">ساخت: <code dir="ltr">npm run build</code> (هر دو هدف)، <code dir="ltr">npm run build:chrome</code> (خروجی در <code dir="ltr">dist/</code>) و <code dir="ltr">npm run build:firefox</code> (خروجی در <code dir="ltr">dist-firefox/</code>).</li>
  <li dir="rtl">بررسی بسته: <code dir="ltr">npm run check</code> (هر دو هدف)، <code dir="ltr">npm run check:chrome</code> و <code dir="ltr">npm run check:firefox</code> برای بررسی ساختار <span dir="ltr">MV3</span>، مجوزها، <span dir="ltr">CSP</span> و فهرست فایل‌های مجاز.</li>
  <li dir="rtl">بسته‌بندی: <code dir="ltr">npm run package</code> (هر دو هدف)، <code dir="ltr">npm run package:chrome</code> (ساخت <code dir="ltr">release/flow-runner-1.0.2.zip</code>) و <code dir="ltr">npm run package:firefox</code> (ساخت <code dir="ltr">release/flow-runner-1.0.2-firefox.zip</code>).</li>
</ul>

<p dir="rtl">برای اعتبارسنجی بسته فایرفاکس پیش از ارسال به <span dir="ltr">AMO</span>، می‌توانی ابزار رسمی <code dir="ltr">addons-linter</code> را بدون افزودن وابستگی به پروژه اجرا کنی:</p>

</div>

<div dir="ltr" align="left">

```sh
npx --yes addons-linter release/flow-runner-1.0.2-firefox.zip
```

</div>

<div dir="rtl" align="right">

<p dir="rtl">پس از ساخت، پوشه <code dir="ltr">dist/</code> را در کروم (<code dir="ltr">chrome://extensions</code>) و پوشه <code dir="ltr">dist-firefox/</code> یا فایل <code dir="ltr">release/flow-runner-1.0.2-firefox.zip</code> را در فایرفاکس دسکتاپ ۱۴۰+ (<code dir="ltr">about:debugging</code>) بارگذاری کن. کد در پوشه <code dir="ltr">src</code>، رابط و فونت در <code dir="ltr">public</code> و آزمون‌ها در <code dir="ltr">tests</code> هستند. پوشه‌های خروجی <code dir="ltr">dist</code>، <code dir="ltr">dist-firefox</code> و <code dir="ltr">release</code> و وابستگی‌های <code dir="ltr">node_modules</code> در مخزن نگهداری نمی‌شوند.</p>

<p dir="rtl">در حال حاضر، تعداد ۷۷ آزمون خودکار با داده‌های ساختگی هر دو هدف کروم و فایرفاکس را پوشش می‌دهند. این آزمون‌ها جای تست با حساب واقعی، تضمین سلامت حساب یا تأیید فروشگاه را نمی‌گیرند.</p>

</div>

const assert = require('node:assert/strict');
const { loadPlaywright, openApp } = require('./harness.cjs');

(async () => {
  const browser = await loadPlaywright().chromium.launch();
  try {
    const { page, errors } = await openApp(browser);
    await page.click('#login-button');
    await page.fill('#admin-email', 'admin@example.com');
    await page.fill('#admin-password', 'x');
    await page.click('#login-form [type=submit]');
    await page.click('#new-announcement-button');
    await page.fill('#announcement-title', 'Thông báo thử');

    const visual = page.locator('#announcement-visual-editor');
    const source = page.locator('#announcement-content');
    const tab = view => page.click(`[data-editor-view="${view}"]`);
    await visual.focus();
    await page.keyboard.insertText('Đoạn thứ nhất');
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('Đoạn thứ hai');
    await tab('html');
    assert.match(await source.inputValue(), /Đoạn thứ nhất[^\n]*\n[^\n]*Đoạn thứ hai/);
    await tab('visual');

    const lines = [
      '<h3>Lịch tuần</h3>',
      '<p>Đọc <strong>kỹ</strong>, xem <em>lại</em>.<br>',
      'Mang theo vở.</p>',
      '<ul>',
      '  <li>Thứ hai</li>',
      '  <li>Thứ ba</li>',
      '</ul>',
      '<table>',
      '  <tbody>',
      '    <tr>',
      '      <td>Toán</td>',
      '    </tr>',
      '  </tbody>',
      '</table>',
      '<pre><code>a  b\n  c</code></pre>'
    ];
    const compact = lines.map(line => line.trimStart()).join('');
    await visual.evaluate((el, html) => {
      el.innerHTML = html;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, compact);
    await tab('html');
    const expected = lines.join('\n');
    assert.equal(await source.inputValue(), expected);
    const numbers = expected.split('\n').map((_, i) => i + 1).join('\n');
    assert.equal(await page.textContent('#announcement-html-lines'), numbers);

    await tab('visual');
    assert.equal(await visual.innerHTML(), compact);
    await tab('html');
    assert.equal(await source.inputValue(), expected);
    await source.fill(expected.replace('Thứ ba', 'Thứ tư'));
    await tab('visual');
    assert.equal(await visual.locator('li').last().textContent(), 'Thứ tư');
    assert.equal(await visual.locator('code').textContent(), 'a  b\n  c');
    await tab('html');
    assert.equal(await source.inputValue(), expected.replace('Thứ ba', 'Thứ tư'));
    await page.click('#announcement-submit-button');
    await page.waitForFunction(() => !document.querySelector('#announcement-dialog').open);
    const saved = await page.evaluate(() => window.__FAKE_WRITES.find(w =>
      w.table === 'announcements' && w.op === 'insert').payload.content);
    assert.ok(saved.includes('<li>Thứ tư</li>'));
    assert.deepEqual(errors, []);
    console.log('HTML source lines, numbering, round trip and save passed.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

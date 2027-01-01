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
    const key = shortcut => page.keyboard.press('Control+' + shortcut);
    await visual.focus();
    await page.keyboard.type('ABC');
    await visual.evaluate(el => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', ' XYZ');
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    });
    assert.equal(await visual.textContent(), 'ABC XYZ');
    await key('z');
    assert.equal(await visual.textContent(), 'ABC');
    await key('Shift+z');
    assert.equal(await visual.textContent(), 'ABC XYZ');
    const plain = await visual.innerHTML();
    await key('a');
    await key('b');
    const bold = await visual.innerHTML();
    assert.match(bold, /<(strong|b)>/);
    await key('z');
    assert.equal(await visual.innerHTML(), plain);
    await key('y');
    assert.equal(await visual.innerHTML(), bold);
    await key('z');
    await key('z');
    await key('z');
    assert.equal(await visual.textContent(), '');
    await page.keyboard.insertText('Lịch tuần');
    await key('y');
    assert.equal(await visual.textContent(), 'Lịch tuần');
    await tab('html');
    await source.focus();
    await key('End');
    const initial = await source.inputValue();
    await page.keyboard.press('Tab');
    await key('z');
    assert.equal(await source.inputValue(), initial);
    await tab('visual');
    await visual.focus();
    await key('z');
    assert.equal(await visual.textContent(), '');
    await page.keyboard.type('123');
    await key('a');
    await page.keyboard.type('456');
    await key('z');
    assert.equal(await visual.textContent(), '123');
    await page.click('#announcement-dialog .close-dialog');
    await page.click('#new-announcement-button');
    await visual.focus();
    await key('z');
    await key('y');
    assert.equal(await visual.textContent(), '');
    assert.deepEqual(errors, []);
    console.log('Undo/redo OK');
  } finally {
    await browser.close();
  }
})();

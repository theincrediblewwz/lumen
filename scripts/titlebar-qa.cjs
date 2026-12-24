// Shared steps for the collapsible titlebar in the WebKit fixtures.
async function showPath(page) {
  const toggle = page.getByRole('button', { name: '当前路径', exact: true });
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  const path = page.getByRole('navigation', { name: '项目路径' });
  await path.waitFor();
  return path;
}

async function followPath(page, name) {
  const path = await showPath(page);
  await path.getByRole('button', { name, exact: true }).click();
  await path.waitFor({ state: 'hidden' });
}

async function mainAction(page, name) {
  await page.getByRole('button', { name: '菜单', exact: true }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}

async function boardTool(page, name) {
  const toggle = page.getByRole('button', {name: '白板工具', exact: true});
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  const tools = page.getByRole('menu', {name: '白板工具', exact: true});
  await tools.getByRole('menuitem', {name, exact: true}).click();
  await tools.waitFor({state: 'hidden'});
}

module.exports = { showPath, followPath, mainAction, boardTool };

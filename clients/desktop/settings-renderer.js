const field = document.getElementById('url');
const message = document.getElementById('error');
window.siteSettings.get().then(data => {
  if (!data) return;
  field.value = data.manual || '';
  document.getElementById('automatic').textContent = '自动地址：' + data.automatic;
});
async function save(value) {
  try { if (!await window.siteSettings.save(value)) message.textContent = '请输入有效的 HTTPS 网址（不含用户名、密码、查询参数或片段）。'; }
  catch { message.textContent = '无法保存地址，请重试。'; }
}
document.getElementById('save').onclick = () => save(field.value.trim());
document.getElementById('reset').onclick = () => save('');

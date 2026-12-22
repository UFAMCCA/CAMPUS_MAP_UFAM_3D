/* AVAuth — estado de login do administrador. Em produção (AEROVIEW_ADMIN_PASSWORD definido) o visitante só lê e
 * envia pedidos de poda/corte; quem tem a senha edita dados, publica imagens/DEM/vetores e analisa pedidos.
 * Sem senha no servidor (uso local), todos são administradores, como antes. */
window.AVAuth = (() => {
  const st = { admin: true, protegido: false };
  const aplica = () => { document.body.classList.toggle('av-public', !st.admin); document.body.classList.toggle('av-admin', st.admin && st.protegido); };
  const ler = () => fetch('/api/me', { cache: 'no-store', credentials: 'same-origin' }).then((r) => r.json()).then((j) => { st.admin = !!j.admin; st.protegido = !!j.protegido; aplica(); }).catch(() => { /* servidor antigo: segue como local */ });
  const ready = ler();
  async function login(senha) {
    const r = await fetch('/api/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ senha }) });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.erro || 'falha no login');
    await ler(); return true;
  }
  async function logout() { await fetch('/api/logout', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' }); await ler(); }
  return { ready, login, logout, get admin() { return st.admin; }, get protegido() { return st.protegido; } };
})();

/* Aba ADMIN: login, envio em partes (retomável), versões das camadas, jobs de conversão e histórico dos vetores. */
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const MB = 1024 * 1024, CHUNK = 16 * MB;
  const tam = (b) => (b >= 1024 * MB ? (b / 1024 / MB).toFixed(2) + ' GB' : (b / MB).toFixed(1) + ' MB');
  let cat = { camadas: [] }, timer = null;
  const J = async (url, opt) => { const r = await fetch(url, Object.assign({ credentials: 'same-origin', cache: 'no-store' }, opt)); const j = await r.json().catch(() => ({})); if (!r.ok) { const e = new Error(j.erro || ('HTTP ' + r.status)); e.status = r.status; throw e; } return j; };
  const POST = (url, o) => J(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(o || {}) });
  const msg = (id, t, cls) => { const e = $(id); if (e) { e.textContent = t || ''; e.className = 'adm-msg ' + (cls || ''); } };

  function mostra() {
    const adm = window.AVAuth.admin, prot = window.AVAuth.protegido;
    $('tabAdm').style.display = prot || adm ? '' : 'none';   // modo local sem senha: aba disponível para quem roda o servidor
    $('admLoginBox').style.display = adm ? 'none' : '';
    $('admMain').style.display = adm ? '' : 'none';
    $('admSair').style.display = prot ? '' : 'none';
    clearInterval(timer);
    if (adm) { carrega(); timer = setInterval(() => { if ($('panel-adm').classList.contains('active')) atualizaJobs(); }, 3000); }
  }

  async function carrega() {
    try {
      const j = await J('/api/admin/catalogo'); cat = j;
      desenhaCamadas(); desenhaEntrada(j.entrada || []); desenhaJobs(j.jobs || []);
      const h = await J('/api/admin/historico'); desenhaHist(h.vetores || []);
    } catch (e) { if (e.status === 401) { await window.AVAuth.ready; mostra(); } }
  }
  async function atualizaJobs() { try { const j = await J('/api/admin/jobs'); const antes = JSON.stringify(cat._jobs || ''); desenhaJobs(j.jobs); if (j.jobs.some((x) => x.estado === 'pronto') && antes !== JSON.stringify(j.jobs)) { cat._jobs = j.jobs; const c = await J('/api/admin/catalogo'); cat = c; desenhaCamadas(); desenhaEntrada(c.entrada || []); } cat._jobs = j.jobs; } catch (e) { /* ignorar */ } }

  function opcoesCamada() {
    const sel = $('admCamada'), tipo = $('admTipo').value, v = sel.value;
    sel.innerHTML = '<option value="">➕ Nova camada</option>' + (cat.camadas || []).filter((c) => c.tipo === tipo).map((c) => `<option value="${esc(c.id)}">Nova versão de: ${esc(c.nome)}</option>`).join('');
    if ([...sel.options].some((o) => o.value === v)) sel.value = v;
    $('admNomeRow').style.display = sel.value ? 'none' : '';
  }
  function desenhaCamadas() {
    opcoesCamada();
    const el = $('admCamadas'); const cs = cat.camadas || [];
    if (!cs.length) { el.innerHTML = '<div class="adm-note">Nenhuma camada publicada ainda.</div>'; return; }
    el.innerHTML = cs.map((c) => `<div class="adm-card" data-id="${esc(c.id)}"><h4><span>${esc(c.nome)} <small>(${c.tipo === 'dem' ? 'DEM' : 'imagem'})</small></span>
      <span><button class="adm-mini" data-a="ren">Renomear</button> <button class="adm-mini" data-a="vis">${c.visivel === false ? 'Mostrar' : 'Ocultar'}</button> <button class="adm-mini red" data-a="del">Excluir</button></span></h4>
      ${(c.versoes || []).slice().reverse().map((v) => `<div class="adm-ver ${v.v === c.atual ? 'atual' : ''}" data-v="${esc(v.v)}"><span class="g" title="${esc(v.original || '')}">${v.v === c.atual ? '● ' : ''}${esc((v.data||'').replace('T',' ').slice(0,16) || v.v)} · ${v.tamanho ? tam(v.tamanho) : ''} ${v.nota ? '· ' + esc(v.nota) : ''}</span>
        ${v.v === c.atual ? '<em>em uso</em>' : '<button class="adm-mini" data-a="rest">Usar</button> <button class="adm-mini red" data-a="delv">Excluir</button>'}</div>`).join('')}</div>`).join('');
  }
  function desenhaJobs(js) {
    $('admJobs').innerHTML = js.length ? js.slice(0, 8).map((j) => `<div class="adm-card"><h4><span>${esc(j.arquivo)}</span><span>${esc(j.estado)}</span></h4>${j.mensagem ? `<div class="adm-note">${esc(j.mensagem)}</div>` : ''}</div>`).join('') : '<div class="adm-note">Nenhuma conversão recente.</div>';
  }
  function desenhaEntrada(es) {
    $('admEntrada').innerHTML = es.length ? es.map((f) => `<div class="adm-card"><h4><span>${esc(f.arquivo)}</span><span>${tam(f.bytes)}</span></h4><button class="adm-mini" data-arq="${esc(f.arquivo)}">Registrar com as opções acima</button></div>`).join('')
      : '<div class="adm-note">Envie por SFTP/scp para <code>aeroview/dados/entrada/</code> e atualize esta lista.</div>';
  }
  function desenhaHist(hs) {
    $('admHist').innerHTML = hs.length ? hs.slice(0, 12).map((h) => `<div class="adm-card"><h4><span>${esc(h.id)}</span><button class="adm-mini" data-h="${esc(h.id)}">Restaurar</button></h4><div class="adm-note">${esc(h.motivo || '')} · ${h.arvores != null ? h.arvores + ' árvores, ' + (h.infra || 0) + ' infra' : ''}</div></div>`).join('') : '<div class="adm-note">Ainda sem histórico.</div>';
  }

  /* envio em partes com retomada */
  async function enviar(file) {
    const nome = $('admNome').value.trim(), camada = $('admCamada').value;
    if (!camada && !nome) { msg('admUpMsg', 'Informe o nome da nova camada.', 'err'); return; }
    const chave = 'av.up.' + [file.name, file.size, file.lastModified].join('|');
    $('admBarBox').style.display = ''; const bar = (p) => { $('admBar').style.width = p + '%'; };
    try {
      let id = null, off = 0;
      try { id = localStorage.getItem(chave); } catch (e) { /* ignorar */ }
      if (id) { try { off = (await J('/api/admin/upload/status?id=' + encodeURIComponent(id))).recebido || 0; msg('admUpMsg', 'Retomando envio…'); } catch (e) { id = null; off = 0; } }
      if (!id) { id = (await POST('/api/admin/upload/init', { nome: file.name, tamanho: file.size, tipo: $('admTipo').value, camada_id: camada || null, nome_camada: nome, nota: $('admNota').value.trim() })).id; try { localStorage.setItem(chave, id); } catch (e) { /* ignorar */ } }
      while (off < file.size) {
        const fim = Math.min(off + CHUNK, file.size);
        let ok = false;
        for (let t = 0; t < 5 && !ok; t++) {
          try { const r = await J(`/api/admin/upload/chunk?id=${encodeURIComponent(id)}&offset=${off}`, { method: 'PUT', body: file.slice(off, fim) }); off = r.recebido != null ? r.recebido : fim; ok = true; }
          catch (e) { if (e.status === 409) { off = (await J('/api/admin/upload/status?id=' + encodeURIComponent(id))).recebido || 0; ok = true; } else if (e.status === 401 || e.status === 404) throw e; else await new Promise((r) => setTimeout(r, 1500 * (t + 1))); }
        }
        if (!ok) throw new Error('conexão instável; escolha o mesmo arquivo para retomar');
        bar(Math.round(off / file.size * 100)); msg('admUpMsg', `Enviando… ${tam(off)} de ${tam(file.size)}`);
      }
      await POST('/api/admin/upload/finish?id=' + encodeURIComponent(id));
      try { localStorage.removeItem(chave); } catch (e) { /* ignorar */ }
      msg('admUpMsg', 'Enviado. Convertendo em COG no servidor (veja "Conversões").', 'ok'); bar(100); $('admNome').value = ''; $('admNota').value = ''; atualizaJobs();
    } catch (e) { msg('admUpMsg', 'Falha: ' + e.message, 'err'); }
  }

  async function acao(fn, okmsg) { try { await fn(); await carrega(); } catch (e) { alert('Erro: ' + e.message); } }

  window.addEventListener('DOMContentLoaded', async () => {
    await window.AVAuth.ready; mostra();
    $('admEntrar').addEventListener('click', async () => { try { await window.AVAuth.login($('admSenha').value); $('admSenha').value = ''; msg('admLoginMsg', ''); mostra(); location.reload(); } catch (e) { msg('admLoginMsg', e.message, 'err'); } });
    $('admSenha').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('admEntrar').click(); });
    $('admSair').addEventListener('click', async () => { await window.AVAuth.logout(); location.reload(); });
    $('admTipo').addEventListener('change', opcoesCamada); $('admCamada').addEventListener('change', opcoesCamada);
    $('admEscolher').addEventListener('click', () => $('admArq').click());
    $('admArq').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) enviar(f); });
    $('admCamadas').addEventListener('click', (e) => {
      const b = e.target.closest('[data-a]'); if (!b) return; const card = b.closest('.adm-card'), id = card.dataset.id, v = b.closest('.adm-ver')?.dataset.v, c = cat.camadas.find((x) => x.id === id);
      if (b.dataset.a === 'ren') { const n = prompt('Novo nome da camada:', c.nome); if (n) acao(() => POST('/api/admin/camadas/editar', { id, nome: n })); }
      else if (b.dataset.a === 'vis') acao(() => POST('/api/admin/camadas/editar', { id, visivel: c.visivel === false }));
      else if (b.dataset.a === 'del') { if (confirm('Excluir a camada "' + c.nome + '" e TODAS as versões?')) acao(() => POST('/api/admin/camadas/excluir', { id })); }
      else if (b.dataset.a === 'rest') acao(() => POST('/api/admin/camadas/restaurar', { id, v }));
      else if (b.dataset.a === 'delv') { if (confirm('Excluir esta versão?')) acao(() => POST('/api/admin/camadas/excluir-versao', { id, v })); }
    });
    $('admEntrada').addEventListener('click', (e) => { const b = e.target.closest('[data-arq]'); if (!b) return; const camada = $('admCamada').value, nome = $('admNome').value.trim(); if (!camada && !nome) { alert('Informe o nome da nova camada (ou escolha uma existente) acima.'); return; } acao(() => POST('/api/admin/registrar', { arquivo: b.dataset.arq, tipo: $('admTipo').value, camada_id: camada || null, nome_camada: nome, nota: $('admNota').value.trim() })); });
    $('admHist').addEventListener('click', (e) => { const b = e.target.closest('[data-h]'); if (b && confirm('Restaurar os vetores para esta versão? O estado atual também fica guardado no histórico.')) acao(async () => { await POST('/api/admin/historico/restaurar', { id: b.dataset.h }); alert('Vetores restaurados. Recarregue a página.'); }); });
  });
})();

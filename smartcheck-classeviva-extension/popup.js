chrome.storage.sync.get({ scUrl: 'https://smart-check-registro.vercel.app', scClass: '5AEE' }, (cfg) => {
    document.getElementById('scUrl').value = cfg.scUrl;
    document.getElementById('scClass').value = cfg.scClass;
});

function saveCfg() {
    const scUrl = document.getElementById('scUrl').value.trim().replace(/\/+$/, '');
    const scClass = document.getElementById('scClass').value.trim().toUpperCase();
    chrome.storage.sync.set({ scUrl, scClass });
    return { scUrl, scClass };
}

function fetchData(cb) {
    const { scUrl, scClass } = saveCfg();
    const st = document.getElementById('status');
    const out = document.getElementById('out');
    st.style.display = 'none';
    out.textContent = 'Connessione a SmartCheck...';
    chrome.runtime.sendMessage({ type: 'SC_FETCH_EXCEPTIONS', baseUrl: scUrl, className: scClass }, (resp) => {
        if (!resp || !resp.ok) {
            st.style.color = '#FF3B30';
            st.textContent = resp?.error || 'Errore connessione';
            st.style.display = 'block';
            out.textContent = 'Suggerimento: apri SmartCheck in una scheda del browser, effettua il login come docente/admin e riprova.';
            return;
        }
        out.textContent = resp.data.copy_text;
        if (cb) cb(resp.data);
    });
}

document.getElementById('btnLoad').onclick = () => fetchData();
document.getElementById('btnApply').onclick = () => {
    fetchData((data) => {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            const tab = tabs && tabs[0];
            if (!tab || !/spaggiari\.eu/i.test(tab.url || '')) {
                document.getElementById('status').style.color = '#FF9F0A';
                document.getElementById('status').textContent = 'Apri la scheda Appello di ClasseViva (spaggiari.eu) per compilare automaticamente.';
                document.getElementById('status').style.display = 'block';
                return;
            }
            chrome.tabs.sendMessage(tab.id, { type: 'SC_APPLY_FROM_POPUP', data }, (r) => {
                if (r?.ok) {
                    document.getElementById('status').style.color = '#10E988';
                    document.getElementById('status').textContent = `✓ Evidenziate ${r.matched}/${r.totalExceptions} eccezioni (${r.clicked} spunte). Controlla e premi Salva su ClasseViva.`;
                    document.getElementById('status').style.display = 'block';
                }
            });
        });
    });
};

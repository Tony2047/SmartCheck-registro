chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'SC_FETCH_EXCEPTIONS') {
        chrome.storage.sync.get({ scUrl: 'https://smart-check-registro.vercel.app', scClass: '5AEE' }, async (cfg) => {
            const base = String(msg.baseUrl || cfg.scUrl || 'https://smart-check-registro.vercel.app').replace(/\/+$/, '');
            const cls = encodeURIComponent(msg.className || cfg.scClass || '5AEE');
            const dateParam = msg.date ? `?date=${encodeURIComponent(msg.date)}` : '';
            try {
                const resp = await fetch(`${base}/api/classeviva/exceptions/${cls}${dateParam}`, {
                    method: 'GET',
                    credentials: 'include',
                    headers: { 'Accept': 'application/json' }
                });
                const data = await resp.json().catch(() => ({}));
                if (!resp.ok) {
                    return sendResponse({ ok: false, status: resp.status, error: data.error || `HTTP ${resp.status} — Accedi prima a SmartCheck in un'altra scheda.` });
                }
                sendResponse({ ok: true, data });
            } catch (e) {
                sendResponse({ ok: false, error: 'Impossibile contattare SmartCheck: ' + e.message });
            }
        });
        return true;
    }
});

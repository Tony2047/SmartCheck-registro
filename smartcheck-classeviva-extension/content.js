(function () {
    if (document.getElementById('sc-cv-dock')) return;

    function normName(s) {
        return String(s || '')
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function namesMatch(rowText, studentFullName) {
        const rNorm = normName(rowText);
        const toks = normName(studentFullName).split(' ').filter(t => t.length >= 2);
        return toks.length > 0 && toks.every(t => rNorm.includes(t));
    }

    function detectClassFromPage() {
        const txt = (document.title + ' ' + (document.querySelector('h1, h2, .classe, .page_title, .intestazione')?.textContent || '')).toUpperCase();
        const m = txt.match(/\b([1-5]\s?(?:AEE|AMM|ACM|CMQ|MA\/R|MAUT|MROB))\b/);
        return m ? m[1].replace(/\s+/g, m[1].includes('M') && !m[1].includes('AMM') ? ' ' : '') : null;
    }

    function tryApplyToClasseVivaRows(data) {
        const rows = Array.from(document.querySelectorAll('tr, .riga_studente, .student-row, [data-studente]'));
        const exceptions = [
            ...(data.assenti || []).map(x => ({ ...x, cvKind: 'A' })),
            ...(data.ritardi_brevi || []).map(x => ({ ...x, cvKind: 'R' })),
            ...(data.ritardi || []).map(x => ({ ...x, cvKind: 'R' })),
            ...(data.seconde_ore || []).map(x => ({ ...x, cvKind: 'R' })),
            ...(data.uscite_anticipate || []).map(x => ({ ...x, cvKind: 'U' }))
        ];

        let matched = 0, clicked = 0;
        for (const ex of exceptions) {
            const row = rows.find(r => r.textContent && r.textContent.length < 400 && namesMatch(r.textContent, ex.full_name));
            if (!row) continue;
            matched++;
            row.style.outline = ex.cvKind === 'A' ? '2px solid #EF4444' : (ex.cvKind === 'U' ? '2px solid #EAB308' : '2px solid #FB923C');
            row.style.backgroundColor = ex.cvKind === 'A' ? 'rgba(239,68,68,0.12)' : 'rgba(251,146,60,0.12)';

            const candidates = Array.from(row.querySelectorAll('input[type="radio"], input[type="checkbox"], button, a, .btn_assenza, .btn_ritardo, .btn_uscita'));
            let targetBtn = null;
            if (ex.cvKind === 'A') {
                targetBtn = candidates.find(el => /\bA\b|assen/i.test((el.value || '') + ' ' + (el.title || '') + ' ' + (el.textContent || '') + ' ' + (el.className || '')));
            } else if (ex.cvKind === 'R') {
                targetBtn = candidates.find(el => /\bR\b|ritard|ingress/i.test((el.value || '') + ' ' + (el.title || '') + ' ' + (el.textContent || '') + ' ' + (el.className || '')));
            } else if (ex.cvKind === 'U') {
                targetBtn = candidates.find(el => /\bU\b|uscit/i.test((el.value || '') + ' ' + (el.title || '') + ' ' + (el.textContent || '') + ' ' + (el.className || '')));
            }

            if (targetBtn && !targetBtn.checked) {
                try { targetBtn.click(); clicked++; } catch (e) {}
            }
            if ((ex.cvKind === 'R' || ex.cvKind === 'U') && (ex.first_in || ex.exit_time)) {
                const timeInp = row.querySelector('input[type="time"], input[name*="ora"], input[placeholder*=":"]');
                if (timeInp) {
                    timeInp.value = ex.cvKind === 'U' ? (ex.exit_time || ex.first_in) : ex.first_in;
                    timeInp.dispatchEvent(new Event('input', { bubbles: true }));
                    timeInp.dispatchEvent(new Event('change', { bubbles: true }));
                }
            }
        }
        return { matched, clicked, totalExceptions: exceptions.length };
    }

    function showPanelModal(data, applyRes) {
        let box = document.getElementById('sc-cv-panel');
        if (!box) {
            box = document.createElement('div');
            box.id = 'sc-cv-panel';
            box.style.cssText = 'position:fixed;bottom:72px;right:18px;z-index:999999;width:360px;max-height:74vh;overflow:auto;background:#111318;color:#F4F6FA;border:2px solid #C8FF00;border-radius:16px;padding:14px;font-family:system-ui,monospace;font-size:12px;box-shadow:0 20px 50px rgba(0,0,0,.65);';
            document.body.appendChild(box);
        }
        box.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                <strong style="color:#C8FF00;">⚡ SMARTCHECK → CLASSEVIVA (${data.class_name})</strong>
                <button id="sc-cv-close" style="background:#232833;color:#fff;border:none;border-radius:6px;padding:3px 8px;cursor:pointer;">✕</button>
            </div>
            <div style="background:#0B0D11;padding:8px;border-radius:10px;margin-bottom:8px;font-size:11px;">
                Righe evidenziate in pagina: <strong style="color:#10E988;">${applyRes.matched}/${applyRes.totalExceptions}</strong> · Spunte auto: <strong>${applyRes.clicked}</strong><br>
                <span style="color:#9AA3B2;">Controlla le righe evidenziate e premi <b>Salva</b> su ClasseViva per confermare legalmente.</span>
            </div>
            <pre style="white-space:pre-wrap;background:#0B0D11;padding:10px;border-radius:10px;font-size:11px;line-height:1.45;color:#E2E8F0;margin:0 0 8px 0;">${data.copy_text}</pre>
            <button id="sc-cv-copy" style="width:100%;background:#C8FF00;color:#08090C;font-weight:800;border:none;border-radius:10px;padding:9px;cursor:pointer;">📋 COPIA RIEPILOGO ECCEZIONI</button>
        `;
        box.querySelector('#sc-cv-close').onclick = () => box.remove();
        box.querySelector('#sc-cv-copy').onclick = () => {
            navigator.clipboard.writeText(data.copy_text);
            box.querySelector('#sc-cv-copy').textContent = '✓ COPIATO NEGLI APPUNTI!';
        };
    }

    const dock = document.createElement('button');
    dock.id = 'sc-cv-dock';
    dock.type = 'button';
    dock.textContent = '⚡ Compila Appello da SmartCheck';
    dock.style.cssText = 'position:fixed;bottom:18px;right:18px;z-index:999998;background:#111318;color:#C8FF00;border:2px solid #C8FF00;border-radius:12px;padding:10px 14px;font-family:system-ui,sans-serif;font-weight:800;font-size:12px;cursor:pointer;box-shadow:0 12px 30px rgba(0,0,0,.45);';
    dock.onclick = () => {
        const autoCls = detectClassFromPage();
        dock.textContent = '⏳ Lettura SmartCheck...';
        chrome.runtime.sendMessage({ type: 'SC_FETCH_EXCEPTIONS', className: autoCls }, (resp) => {
            dock.textContent = '⚡ Compila Appello da SmartCheck';
            if (!resp || !resp.ok) {
                alert('SmartCheck ↔ ClasseViva:\n' + (resp?.error || 'Accedi prima a SmartCheck in una scheda di questo browser.'));
                return;
            }
            const res = tryApplyToClasseVivaRows(resp.data);
            showPanelModal(resp.data, res);
        });
    };
    document.body.appendChild(dock);

    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        if (msg.type === 'SC_APPLY_FROM_POPUP' && msg.data) {
            const res = tryApplyToClasseVivaRows(msg.data);
            showPanelModal(msg.data, res);
            sendResponse({ ok: true, ...res });
        }
    });
})();

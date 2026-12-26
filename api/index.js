const express = require('express');
const cookieParser = require('cookie-parser');
const crypto = require('crypto');
const https = require('https');
const http = require('http');
const zlib = require('zlib');
const { createClient } = require('@libsql/client');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '5.5mb' }));
app.use(cookieParser());
app.use((req, res, next) => {
    const origin = String(req.headers.origin || '');
    if (/^(chrome-extension|moz-extension):\/\//i.test(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-device-key');
        if (req.method === 'OPTIONS') return res.status(204).end();
    }
    next();
});

// Dati iniziali della configurazione (classi, materie, disposizione banchi): vengono copiati nel database
// al primo avvio e da quel momento si leggono/modificano solo da Turso (tabella app_config), mai dall'HTML.
const SEED_CONFIG = {
    'school_year': '2026/2027',
    'classes': [{"dept": "ELETTRONICA", "icon": "fa-microchip", "badge": "Tecnologico", "accent": "blue", "classes": ["1AEE", "2AEE", "3AEE", "4AEE", "5AEE"]}, {"dept": "MECCANICA", "icon": "fa-gears", "badge": "Meccatronica", "accent": "amber", "classes": ["1AMM", "2AMM", "3AMM", "4AMM", "5AMM"]}, {"dept": "AUTOMOTIVE & ROBOTICA", "icon": "fa-robot", "badge": "Automotive", "accent": "violet", "classes": ["1 MA/R", "2 MA/R", "3 MA/R", "4 MA/R", "5 MAUT", "1 MROB", "5 MROB"]}, {"dept": "CHIMICA", "icon": "fa-flask-vial", "badge": "Biotecnologie", "accent": "emerald", "classes": ["1CMQ", "2ACM", "3ACM", "4ACM", "5ACM"]}],
    'subjects': ["Chimica analitica","Chimica organica","Complementi di matematica","Diritto","DPOI","Elettrotecnica","Fisica","Geografia","Inglese","Italiano","Matematica","Religione","Scienze","Scienze motorie","Sistemi Automatici","Sistemi e automazione","STA","Storia","Supplenza","Tecnologie chimiche","Tecnologie informatiche","Tecnologie meccaniche","TPSEE","TTRG"],
    'layout:5AEE': {"wings": [{"name": "ALA SINISTRA", "rows": [[7], [15, 23], [10, 1], [12, 21]]}, {"name": "FILA CENTRALE", "rows": [[9, 8], [2, 14], [22, 4], [3, 18]]}, {"name": "ALA DESTRA", "rows": [[5, 6], [20, 11], [17, 13], [19, 16]]}]}
};

// Orario settimanale ufficiale estratto dal PDF di segreteria (dal 09/11/2026 — tutte le 22 classi)
const SEED_TIMETABLE = {"version_label": "Orario ITI Pratola Peligna dal 09/11/2026", "effective_date": "2026-11-09", "source": "pdf_segreteria_ufficiale", "slots": [{"hour": 1, "start": "08:25", "end": "09:45"}, {"hour": 2, "start": "09:45", "end": "10:45"}, {"hour": 3, "start": "10:45", "end": "11:45"}, {"hour": 4, "start": "11:45", "end": "12:45"}, {"hour": 5, "start": "12:45", "end": "13:35"}], "classes": {"1 MA/R": {"lun": ["MATEMATICA", "RELIGIONE", "SCIENZE", "FONDAMENTI MECC.", "CHIMICA"], "mar": ["INGLESE", "MATEMATICA", "TECNOLOGIE INFO.", "SCIENZE MOTORIE", "STORIA"], "mer": ["ITALIANO", "TECNOLOGIE MAT.", "GEOGRAFIA", "SCIENZE", "CHIMICA"], "gio": ["INGLESE", "TECNOLOGIE MAT.", "STORIA", "FISICA", "DIRITTO"], "ven": ["MATEMATICA", "TECNOLOGIE INFO.", "TECNOLOGIE INFO.", "FISICA", "SCIENZE MOT. IN AULA"], "sab": ["ITALIANO", "ITALIANO", "FONDAMENTI MECC.", "DIRITTO", ""]}, "2 MA/R": {"lun": ["ITALIANO STORIA", "MATEMATICA", "DIRITTO", "SCIENZE MOT. IN AULA", "RELIGIONE"], "mar": ["S.T.A. MECCANICA", "FISICA", "FISICA", "SCIENZE MOTORIE", "SCIENZE"], "mer": ["INGLESE", "ITALIANO STORIA", "MATEMATICA", "MATEMATICA", "DIRITTO"], "gio": ["ITALIANO STORIA", "ITALIANO STORIA", "MATEMATICA", "T.T.R.G.", "T.T.R.G."], "ven": ["S.T.A. MECCANICA", "FISICA", "SCIENZE", "CHIMICA", "ITALIANO STORIA"], "sab": ["INGLESE", "T.T.R.G.", "CHIMICA", "CHIMICA", ""]}, "3 MA/R": {"lun": ["ITALIANO STORIA", "INGLESE", "SISTEMI E AUTOM.", "RELIGIONE", "SCIENZE MOT. IN AULA"], "mar": ["D.P.O.I.", "SCIENZE MOTORIE", "SISTEMI E AUTOM.", "SISTEMI E AUTOM.", "ITALIANO STORIA"], "mer": ["MECCANICA", "ROBOTICA/DPPV", "MATEMATICA", "TECNOLOGIE MECC.", "TECNOLOGIE MECC."], "gio": ["ITALIANO STORIA", "ITALIANO STORIA", "TECNOLOGIE MECC.", "COMPLEMENTI MAT.", "INGLESE"], "ven": ["D.P.O.I.", "INGLESE", "ROBOTICA/DPPV", "ROBOTICA/DPPV", "MATEMATICA"], "sab": ["MECCANICA", "TECNOLOGIE MECC.", "MATEMATICA", "ITALIANO STORIA", ""]}, "4 MA/R": {"lun": ["SISTEMI E AUTOM.", "SCIENZE MOT. IN AULA", "ROBOTICA/DPPV", "TECNOLOGIE MECC.", "TECNOLOGIE MECC."], "mar": ["D.P.O.I.", "TECNOLOGIE MECC.", "TECNOLOGIE MECC.", "ITALIANO STORIA", "INGLESE"], "mer": ["MECCANICA", "INGLESE", "ROBOTICA/DPPV", "ROBOTICA/DPPV", "COMPLEMENTI MAT."], "gio": ["D.P.O.I.", "MATEMATICA", "INGLESE", "ITALIANO STORIA", "ITALIANO STORIA"], "ven": ["MECCANICA", "ITALIANO STORIA", "ITALIANO STORIA", "MATEMATICA", "RELIGIONE"], "sab": ["SISTEMI E AUTOM.", "SCIENZE MOTORIE", "ITALIANO STORIA", "MATEMATICA", ""]}, "5 MAUT": {"lun": ["MECCANICA", "MATEMATICA", "INGLESE", "SISTEMI E AUTOM.", "ITALIANO STORIA"], "mar": ["DPPV", "D.P.O.I.", "MATEMATICA", "INGLESE", "SISTEMI E AUTOM."], "mer": ["ITALIANO STORIA", "TECNOLOGIE MECC.", "TECNOLOGIE MECC.", "SCIENZE MOT. IN AULA", "TECNOLOGIE MECC."], "gio": ["MECCANICA", "SISTEMI E AUTOM.", "SCIENZE MOTORIE", "ITALIANO STORIA", "RELIGIONE"], "ven": ["DPPV", "TECNOLOGIE MECC.", "INGLESE", "MATEMATICA", "D.P.O.I."], "sab": ["ITALIANO STORIA", "ITALIANO STORIA", "D.P.O.I.", "D.P.O.I.", ""]}, "2ACM": {"lun": ["INGLESE", "FISICA", "FISICA", "MATEMATICA", "CHIMICA"], "mar": ["ITALIANO STORIA", "MATEMATICA", "SCIENZE", "T.T.R.G.", "T.T.R.G."], "mer": ["S.T.A. CHIMICA", "FISICA", "SCIENZE MOT. IN AULA", "DIRITTO", "RELIGIONE"], "gio": ["INGLESE", "ITALIANO STORIA", "ITALIANO STORIA", "T.T.R.G.", "CHIMICA"], "ven": ["S.T.A. CHIMICA", "ITALIANO STORIA", "MATEMATICA", "SCIENZE", "DIRITTO"], "sab": ["ITALIANO STORIA", "CHIMICA", "MATEMATICA", "SCIENZE MOTORIE", ""]}, "3ACM": {"lun": ["CHIMICA ANALIT", "CHIMICA ANALIT", "TECNOLOGIE CHIMICHE", "TECNOLOGIE CHIMICHE", "RELIGIONE"], "mar": ["MATEM E COMPL", "TECNOLOGIE CHIMICHE", "INGLESE", "CHIMICA ORGANICA", "CHIMICA ORGANICA"], "mer": ["CHIMICA ANALIT", "CHIMICA ANALIT", "ITALIANO STORIA", "ITALIANO STORIA", "SCIENZE MOT. IN AULA"], "gio": ["MATEM E COMPL", "ITALIANO STORIA", "CHIMICA ANALITICA", "INGLESE", "CHIMICA ANALITICA"], "ven": ["CHIMICA ORGANICA", "ITALIANO STORIA", "SCIENZE MOTORIE", "ITALIANO STORIA", "INGLESE"], "sab": ["CHIMICA ORGANICA", "ITALIANO STORIA", "TECNOLOGIE CHIMICHE", "MATEM E COMPL", ""]}, "4ACM": {"lun": ["CHIMICA ANALIT", "CHIMICA ANALIT", "CHIMICA ORGANICA", "CHIMICA ORGANICA", "CHIMICA ORGANICA"], "mar": ["TECNOLOGIE CHIMICHE", "SCIENZE MOTORIE", "MATEM E COMPL", "INGLESE", "ITALIANO STORIA"], "mer": ["ITALIANO STORIA", "ITALIANO STORIA", "CHIMICA ORGANICA", "RELIGIONE", "CHIMICA ANALITICA"], "gio": ["CHIMICA ANALIT", "ITALIANO STORIA", "TECNOLOGIE CH", "MATEM E COMPL", "MATEM E COMPL"], "ven": ["ITALIANO STORIA", "INGLESE", "SCIENZE MOT. IN AULA", "TECNOLOGIE CH", "CHIMICA ANALITICA"], "sab": ["TECNOLOGIE CHIMICHE", "CHIMICA ORGANICA", "MATEM E COMPL", "INGLESE", ""]}, "5ACM": {"lun": ["TECNOLOGIE CHIMICHE", "ITALIANO STORIA", "SCIENZE MOTORIE", "RELIGIONE", "ITALIANO STORIA"], "mar": ["CHIMICA ANALIT", "CHIMICA ANALIT", "CHIMICA ANALIT", "CHIMICA ORGANICA", "SCIENZE MOT. IN AULA"], "mer": ["CHIMICA ANALIT", "CHIMICA ANALIT", "CHIMICA ORGANICA", "CHIMICA ORGANICA", "CHIMICA ANALITICA"], "gio": ["TECNOLOGIE CHIMICHE", "TECNOLOGIE CH", "ITALIANO STORIA", "ITALIANO STORIA", "INGLESE"], "ven": ["MATEMATICA", "CHIMICA ANALITICA", "TECNOLOGIE CH", "ITALIANO STORIA", "INGLESE"], "sab": ["MATEMATICA", "INGLESE", "ITALIANO STORIA", "TECNOLOGIE CHIMICHE", ""]}, "1AEE": {"lun": ["FONDAMENTI ELETTR.", "FONDAMENTI", "MATEMATICA", "DIRITTO", "STORIA"], "mar": ["ITALIANO", "ITALIANO", "GEOGRAFIA", "FISICA", "MATEMATICA"], "mer": ["INGLESE", "TECNOLOGIE INFO.", "TECNOLOGIE INFO.", "SCIENZE MOT. IN AULA", "MATEMATICA"], "gio": ["FONDAMENTI ELETTR.", "RELIGIONE", "DIRITTO", "SCIENZE MOTORIE", "CHIMICA"], "ven": ["INGLESE", "STORIA", "SCIENZE", "TECNOLOGIE INFO.", "FISICA"], "sab": ["ITALIANO", "MATEMATICA", "CHIMICA", "SCIENZE", ""]}, "2AEE": {"lun": ["MATEMATICA", "T.T.R.G.", "T.T.R.G.", "FISICA", "DIRITTO"], "mar": ["MATEMATICA", "INGLESE", "ITALIANO STORIA", "CHIMICA", "CHIMICA"], "mer": ["ITALIANO STORIA", "SCIENZE", "CHIMICA", "MATEMATICA", "FISICA"], "gio": ["S.T.A. ELETTRONICA", "INGLESE", "T.T.R.G.", "FISICA", "SCIENZE MOTORIE"], "ven": ["ITALIANO STORIA", "SCIENZE", "RELIGIONE", "DIRITTO", "SCIENZE MOT. IN AULA"], "sab": ["S.T.A. ELETTRONICA", "INGLESE", "ITALIANO STORIA", "ITALIANO STORIA", ""]}, "3AEE": {"lun": ["TPSEE", "RELIGIONE", "INGLESE", "MATEM E COMPL", "MATEM E COMPL"], "mar": ["ITALIANO STORIA", "ITALIANO STORIA", "SISTEMI AUTOMATICI", "SISTEMI AUTOMATICI", "INGLESE"], "mer": ["TPSEE", "ITALIANO STORIA", "SISTEMI AUTOMATICI", "ELETTROTECNICA", "ELETTROTECNICA"], "gio": ["ITALIANO STORIA", "INGLESE", "TPSEE", "TPSEE", "SCIENZE MOTORIE"], "ven": ["ELETTROTECNICA", "ELETTROTECNICA", "SISTEMI AUTOMATICI", "SCIENZE MOT. IN AULA", "ITALIANO STORIA"], "sab": ["ELETTROTECNICA", "ELETTROTECNICA", "MATEM E COMPL", "MATEM E COMPL", ""]}, "4AEE": {"lun": ["MATEM E COMPL", "SISTEMI AUTOMATI", "SISTEMI AUTOMATI", "TPSEE", "TPSEE"], "mar": ["ELETTROTECNICA", "ELETTROTECNICA", "INGLESE", "TPSEE", "MATEM E COMPL"], "mer": ["ELETTROTECNICA", "ELETTROTECNICA", "SCIENZE MOT. IN AULA", "STORIA", "STORIA"], "gio": ["SISTEMI AUTOMATICI", "ITALIANO", "INGLESE", "SCIENZE MOTORIE", "TPSEE"], "ven": ["SISTEMI AUTOMATICI", "ITALIANO", "ITALIANO", "RELIGIONE", "ELETTROTECNICA"], "sab": ["MATEM E COMPL", "TPSEE", "INGLESE", "ITALIANO", ""]}, "5AEE": {"lun": ["ELETTROTECNICA", "SISTEMI AUTOMATICI", "ITALIANO STORIA", "TPSEE", "TPSEE"], "mar": ["ELETTROTECNICA", "ELETTROTECNICA", "SCIENZE MOTORIE", "INGLESE", "SISTEMI AUTOMATICI"], "mer": ["MATEMATICA", "SISTEMI AUTOMATICI", "TPSEE", "ITALIANO STORIA", "ITALIANO STORIA"], "gio": ["ITALIANO STORIA", "TPSEE", "INGLESE", "ELETTROTECNICA", "ELETTROTECNICA"], "ven": ["MATEMATICA", "SCIENZE MOT. IN AULA", "TPSEE", "TPSEE", "RELIGIONE"], "sab": ["ITALIANO STORIA", "INGLESE", "SISTEMI AUTOMATICI", "SISTEMI AUTOMATICI", ""]}, "1CMQ": {"lun": ["ITALIANO STORIA", "SCIENZE MOTORIE", "RELIGIONE", "S.T.A. CHIMICA", "FISICA"], "mar": ["MATEMATICA", "SCIENZE", "T.T.R.G.", "TECNOLOGIE INFO.", "TECNOLOGIE INFO."], "mer": ["INGLESE", "SCIENZE MOT. IN AULA", "FISICA", "FISICA", "GEOGRAFIA"], "gio": ["MATEMATICA", "CHIMICA", "CHIMICA", "DIRITTO", "T.T.R.G."], "ven": ["ITALIANO STORIA", "ITALIANO STORIA", "CHIMICA", "CHIMICA", "SCIENZE"], "sab": ["INGLESE", "DIRITTO", "ITALIANO STORIA", "ITALIANO STORIA", "MATEMATICA"]}, "1AMM": {"lun": ["ITALIANO STORIA", "ITALIANO STORIA", "RELIGIONE", "FISICA", "SCIENZE"], "mar": ["INGLESE", "GEOGRAFIA", "CHIMICA", "MATEMATICA", "ITALIANO STORIA"], "mer": ["MATEMATICA", "DIRITTO", "SCIENZE", "TECNOLOGIE INFO.", "TECNOLOGIE INFO."], "gio": ["INGLESE", "SCIENZE MOTORIE", "TECNOLOGIE INFO.", "CHIMICA", "FISICA"], "ven": ["ITALIANO STORIA", "TECNOLOGIE MAT.", "FONDAMENTI MECC.", "DIRITTO", "SCIENZE MOT. IN AULA"], "sab": ["MATEMATICA", "FONDAMENTI MECC.", "TECNOLOGIE MAT.", "ITALIANO STORIA", ""]}, "2AMM": {"lun": ["MATEMATICA", "FISICA", "FISICA", "ITALIANO STORIA", "ITALIANO STORIA"], "mar": ["INGLESE", "ITALIANO STORIA", "S.T.A. MECCANICA", "MATEMATICA", "FISICA"], "mer": ["INGLESE", "SCIENZE MOTORIE", "DIRITTO", "S.T.A. MECCANICA", "CHIMICA"], "gio": ["ITALIANO STORIA", "T.T.R.G.", "SCIENZE", "CHIMICA", "RELIGIONE"], "ven": ["ITALIANO STORIA", "SCIENZE MOT. IN AULA", "S.T.A. MECCANICA", "CHIMICA", "DIRITTO"], "sab": ["MATEMATICA", "SCIENZE", "T.T.R.G.", "T.T.R.G.", ""]}, "3AMM": {"lun": ["TECNOLOGIE MECC", "TECNOLOGIE MECC.", "ITALIANO STORIA", "ITALIANO STORIA", "SISTEMI E AUTOM."], "mar": ["MATEM E COMPL", "D.P.O.I.", "SCIENZE MOTORIE", "MECCANICA", "RELIGIONE"], "mer": ["SISTEMI E AUTOM", "MECCANICA", "ITALIANO STORIA", "INGLESE", "SCIENZE MOT. IN AULA"], "gio": ["MATEM E COMPL", "INGLESE", "ITALIANO STORIA", "TECNOLOGIE MECC.", "ITALIANO STORIA"], "ven": ["SISTEMI E AUTOM", "MATEM E COMPL", "ITALIANO STORIA", "INGLESE", "MECCANICA"], "sab": ["TECNOLOGIE MECC", "MECCANICA", "D.P.O.I.", "D.P.O.I.", ""]}, "4AMM": {"lun": ["D.P.O.I.", "MECCANICA", "MECCANICA", "MATEM E COMPL", "MATEM E COMPL"], "mar": ["SISTEMI E AUTOM.", "SCIENZE MOTORIE", "MATEM E COMPL", "INGLESE", "ITALIANO STORIA"], "mer": ["ITALIANO STORIA", "ITALIANO STORIA", "MECCANICA", "RELIGIONE", "D.P.O.I."], "gio": ["SISTEMI E AUTOM.", "ITALIANO STORIA", "MATEM E COMPL", "TECNOLOGIE MECC.", "TECNOLOGIE MECC."], "ven": ["ITALIANO STORIA", "INGLESE", "SCIENZE MOT. IN AULA", "TECNOLOGIE MECC.", "TECNOLOGIE MECC."], "sab": ["D.P.O.I.", "TECNOLOGIE MECC.", "MECCANICA", "INGLESE", ""]}, "5AMM": {"lun": ["MECCANICA", "ITALIANO STORIA", "MATEMATICA", "D.P.O.I.", "D.P.O.I."], "mar": ["TECNOLOGIE MECC", "D.P.O.I.", "INGLESE", "SISTEMI E AUTOM.", "SCIENZE MOT. IN AULA"], "mer": ["ITALIANO STORIA", "ITALIANO STORIA", "INGLESE", "MECCANICA", "SISTEMI E AUTOM."], "gio": ["TECNOLOGIE MECC", "TECNOLOGIE MECC", "INGLESE", "MATEMATICA", "MATEMATICA"], "ven": ["ITALIANO STORIA", "SISTEMI E AUTOM.", "RELIGIONE", "SCIENZE MOTORIE", "D.P.O.I."], "sab": ["MECCANICA", "D.P.O.I.", "ITALIANO STORIA", "TECNOLOGIE MECC.", ""]}, "1 MROB": {"lun": ["MATEMATICA", "ITALIANO STORIA", "SCIENZE MOT. IN AULA", "SCIENZE", "FISICA"], "mar": ["ITALIANO STORIA", "ITALIANO STORIA", "FONDAMENTI MECC.", "GEOGRAFIA", "TECNOLOGIE INFO."], "mer": ["MATEMATICA", "DIRITTO", "CHIMICA", "SCIENZE MOTORIE", "SCIENZE"], "gio": ["INGLESE", "FONDAMENTI MECC.", "RELIGIONE", "CHIMICA", "MATEMATICA"], "ven": ["INGLESE", "TECNOLOGIE MAT.", "FISICA", "TECNOLOGIE INFO.", "TECNOLOGIE INFO."], "sab": ["ITALIANO STORIA", "ITALIANO STORIA", "DIRITTO", "TECNOLOGIE MAT.", ""]}, "5 MROB": {"lun": ["ITALIANO STORIA", "ITALIANO STORIA", "MATEMATICA", "INGLESE", "SCIENZE MOT. IN AULA"], "mar": ["ROBOTICA", "SISTEMI E AUTOM.", "MATEMATICA", "ITALIANO STORIA", "TECNOLOGIE MECC."], "mer": ["TECNOLOGIE MECC", "INGLESE", "ITALIANO STORIA", "MECCANICA", "MECCANICA"], "gio": ["ITALIANO STORIA", "SISTEMI E AUTOM.", "MECCANICA", "D.P.O.I.", "INGLESE"], "ven": ["TECNOLOGIE MECC", "D.P.O.I.", "D.P.O.I.", "RELIGIONE", "MATEMATICA"], "sab": ["ROBOTICA", "SISTEMI E AUTOM.", "SCIENZE MOTORIE", "D.P.O.I.", ""]}}};

const DEFAULT_WATCHDOG_CONFIG = {
    wc_max_minutes: 12,
    wc_max_trips_day: 3,
    esp_max_temp_c: 68
};

// Orario settimanale reale dei docenti (dal 09/11/2026) incrociato con SEED_TIMETABLE
const SEED_TEACHER_SCHEDULES = {"cacciatore.eliana": {"full_name": "Prof. Eliana Cacciatore", "dept": "CHIMICA", "is_itp": false, "days": {"lun": [{"cls": "3ACM", "subject": "CHIMICA ANALIT"}, {"cls": "3ACM", "subject": "CHIMICA ANALIT"}, null, {"cls": "1CMQ", "subject": "S.T.A. CHIMICA"}, {"cls": "1 MA/R", "subject": "CHIMICA"}], "mar": [null, null, null, null, null], "mer": [{"cls": "3ACM", "subject": "CHIMICA ANALIT"}, {"cls": "3ACM", "subject": "CHIMICA ANALIT"}, {"cls": "1 MROB", "subject": "CHIMICA"}, null, {"cls": "1 MA/R", "subject": "CHIMICA"}], "gio": [null, null, {"cls": "3ACM", "subject": "CHIMICA ANALITICA"}, {"cls": "1 MROB", "subject": "CHIMICA"}, {"cls": "3ACM", "subject": "CHIMICA ANALITICA"}], "ven": [null, null, null, null, null], "sab": [null, null, null, null, null]}}, "caputo.tonino": {"full_name": "Prof. Tonino Caputo", "dept": "LETTERE", "is_itp": false, "days": {"lun": [{"cls": "1CMQ", "subject": "ITALIANO STORIA"}, null, {"cls": "3AMM", "subject": "ITALIANO STORIA"}, {"cls": "3AMM", "subject": "ITALIANO STORIA"}, {"cls": "5 MAUT", "subject": "ITALIANO STORIA"}], "mar": [null, null, null, null, null], "mer": [{"cls": "5 MAUT", "subject": "ITALIANO STORIA"}, null, {"cls": "3AMM", "subject": "ITALIANO STORIA"}, null, null], "gio": [null, null, {"cls": "3AMM", "subject": "ITALIANO STORIA"}, {"cls": "5 MAUT", "subject": "ITALIANO STORIA"}, {"cls": "3AMM", "subject": "ITALIANO STORIA"}], "ven": [{"cls": "1CMQ", "subject": "ITALIANO STORIA"}, {"cls": "1CMQ", "subject": "ITALIANO STORIA"}, {"cls": "3AMM", "subject": "ITALIANO STORIA"}, null, null], "sab": [{"cls": "5 MAUT", "subject": "ITALIANO STORIA"}, {"cls": "5 MAUT", "subject": "ITALIANO STORIA"}, {"cls": "1CMQ", "subject": "ITALIANO STORIA"}, {"cls": "1CMQ", "subject": "ITALIANO STORIA"}, null]}}, "cardilli.giuseppina": {"full_name": "Prof. Giuseppina Cardilli", "dept": "CHIMICA", "is_itp": false, "days": {"lun": [null, null, null, null, null], "mar": [null, null, null, {"cls": "2AEE", "subject": "CHIMICA"}, {"cls": "2AEE", "subject": "CHIMICA"}], "mer": [null, null, {"cls": "2AEE", "subject": "CHIMICA"}, null, null], "gio": [null, null, null, null, null], "ven": [null, null, null, {"cls": "2 MA/R", "subject": "CHIMICA"}, null], "sab": [null, null, {"cls": "2 MA/R", "subject": "CHIMICA"}, {"cls": "2 MA/R", "subject": "CHIMICA"}, null]}}, "centofanti.pietro": {"full_name": "Prof. Pietro Centofanti", "dept": "FISICA", "is_itp": false, "days": {"lun": [null, {"cls": "2ACM", "subject": "FISICA"}, {"cls": "2ACM", "subject": "FISICA"}, {"cls": "2AEE", "subject": "FISICA"}, {"cls": "1CMQ", "subject": "FISICA"}], "mar": [null, null, null, null, null], "mer": [null, {"cls": "2ACM", "subject": "FISICA"}, {"cls": "1CMQ", "subject": "FISICA"}, {"cls": "1CMQ", "subject": "FISICA"}, {"cls": "2AEE", "subject": "FISICA"}], "gio": [null, null, null, {"cls": "2AEE", "subject": "FISICA"}, null], "ven": [null, null, null, null, null], "sab": [null, null, null, null, null]}}, "chiarelli.sandra": {"full_name": "Prof. Sandra Chiarelli", "dept": "MATEMATICA", "is_itp": false, "days": {"lun": [{"cls": "2AEE", "subject": "MATEMATICA"}, {"cls": "5 MAUT", "subject": "MATEMATICA"}, {"cls": "1AEE", "subject": "MATEMATICA"}, null, null], "mar": [{"cls": "2AEE", "subject": "MATEMATICA"}, null, {"cls": "5 MAUT", "subject": "MATEMATICA"}, {"cls": "1AMM", "subject": "MATEMATICA"}, {"cls": "1AEE", "subject": "MATEMATICA"}], "mer": [{"cls": "1AMM", "subject": "MATEMATICA"}, null, {"cls": "3 MA/R", "subject": "MATEMATICA"}, {"cls": "2AEE", "subject": "MATEMATICA"}, {"cls": "1AEE", "subject": "MATEMATICA"}], "gio": [null, null, null, {"cls": "3 MA/R", "subject": "COMPLEMENTI MAT."}, null], "ven": [null, null, null, {"cls": "5 MAUT", "subject": "MATEMATICA"}, {"cls": "3 MA/R", "subject": "MATEMATICA"}], "sab": [{"cls": "1AMM", "subject": "MATEMATICA"}, {"cls": "1AEE", "subject": "MATEMATICA"}, {"cls": "3 MA/R", "subject": "MATEMATICA"}, null, null]}}, "consalvo.simone": {"full_name": "Prof. Simone Consalvo", "dept": "AUTOMOTIVE / ROBOTICA", "is_itp": false, "days": {"lun": [null, null, null, null, null], "mar": [{"cls": "4 MA/R", "subject": "D.P.O.I."}, {"cls": "5 MAUT", "subject": "D.P.O.I."}, {"cls": "1 MROB", "subject": "FONDAMENTI MECC."}, null, null], "mer": [{"cls": "4 MA/R", "subject": "MECCANICA"}, {"cls": "3 MA/R", "subject": "ROBOTICA/DPPV"}, null, {"cls": "5 MROB", "subject": "MECCANICA"}, {"cls": "5 MROB", "subject": "MECCANICA"}], "gio": [{"cls": "4 MA/R", "subject": "D.P.O.I."}, {"cls": "1 MROB", "subject": "FONDAMENTI MECC."}, {"cls": "5 MROB", "subject": "MECCANICA"}, null, null], "ven": [{"cls": "4 MA/R", "subject": "MECCANICA"}, null, {"cls": "3 MA/R", "subject": "ROBOTICA/DPPV"}, {"cls": "3 MA/R", "subject": "ROBOTICA/DPPV"}, {"cls": "5 MAUT", "subject": "D.P.O.I."}], "sab": [null, null, {"cls": "5 MAUT", "subject": "D.P.O.I."}, {"cls": "5 MAUT", "subject": "D.P.O.I."}, null]}}, "conti.donatella": {"full_name": "Prof. Donatella Conti", "dept": "MATEMATICA", "is_itp": false, "days": {"lun": [{"cls": "1 MA/R", "subject": "MATEMATICA"}, null, {"cls": "5AMM", "subject": "MATEMATICA"}, {"cls": "4AMM", "subject": "MATEM E COMPL"}, {"cls": "4AMM", "subject": "MATEM E COMPL"}], "mar": [{"cls": "3AMM", "subject": "MATEM E COMPL"}, {"cls": "1 MA/R", "subject": "MATEMATICA"}, {"cls": "4AMM", "subject": "MATEM E COMPL"}, null, null], "mer": [null, null, null, null, null], "gio": [{"cls": "3AMM", "subject": "MATEM E COMPL"}, null, {"cls": "4AMM", "subject": "MATEM E COMPL"}, {"cls": "5AMM", "subject": "MATEMATICA"}, {"cls": "5AMM", "subject": "MATEMATICA"}], "ven": [{"cls": "1 MA/R", "subject": "MATEMATICA"}, {"cls": "3AMM", "subject": "MATEM E COMPL"}, null, null, null], "sab": [null, null, null, null, null]}}, "demartinis.barbara": {"full_name": "Prof. Barbara De Martinis", "dept": "LETTERE", "is_itp": false, "days": {"lun": [{"cls": "5 MROB", "subject": "ITALIANO STORIA"}, {"cls": "5 MROB", "subject": "ITALIANO STORIA"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, null, {"cls": "1AEE", "subject": "STORIA"}], "mar": [{"cls": "1AEE", "subject": "ITALIANO"}, {"cls": "1AEE", "subject": "ITALIANO"}, null, {"cls": "5 MROB", "subject": "ITALIANO STORIA"}, {"cls": "4ACM / 4AMM", "subject": "ITALIANO STORIA"}], "mer": [{"cls": "4ACM / 4AMM", "subject": "ITALIANO STORIA"}, {"cls": "4ACM / 4AMM", "subject": "ITALIANO STORIA"}, {"cls": "5 MROB", "subject": "ITALIANO STORIA"}, null, null], "gio": [{"cls": "5 MROB", "subject": "ITALIANO STORIA"}, {"cls": "4ACM / 4AMM", "subject": "ITALIANO STORIA"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, null, null], "ven": [{"cls": "4ACM / 4AMM", "subject": "ITALIANO STORIA"}, {"cls": "1AEE", "subject": "STORIA"}, null, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}], "sab": [{"cls": "1AEE", "subject": "ITALIANO"}, null, null, null, null]}}, "delfattore.alice": {"full_name": "Prof. Alice Del Fattore", "dept": "MECCANICA", "is_itp": false, "days": {"lun": [{"cls": "5AMM", "subject": "MECCANICA"}, {"cls": "4AMM", "subject": "MECCANICA"}, {"cls": "4AMM", "subject": "MECCANICA"}, null, null], "mar": [null, null, null, {"cls": "3AMM", "subject": "MECCANICA"}, {"cls": "5 MROB", "subject": "TECNOLOGIE MECC."}], "mer": [{"cls": "5 MROB", "subject": "TECNOLOGIE MECC"}, {"cls": "3AMM", "subject": "MECCANICA"}, {"cls": "4AMM", "subject": "MECCANICA"}, {"cls": "5AMM", "subject": "MECCANICA"}, null], "gio": [null, null, null, null, null], "ven": [{"cls": "5 MROB", "subject": "TECNOLOGIE MECC"}, {"cls": "1 MROB", "subject": "TECNOLOGIE MAT."}, null, null, {"cls": "3AMM", "subject": "MECCANICA"}], "sab": [{"cls": "5AMM", "subject": "MECCANICA"}, {"cls": "3AMM", "subject": "MECCANICA"}, {"cls": "4AMM", "subject": "MECCANICA"}, {"cls": "1 MROB", "subject": "TECNOLOGIE MAT."}, null]}}, "diberardino.luigi": {"full_name": "Prof. Luigi Di Berardino", "dept": "FISICA", "is_itp": false, "days": {"lun": [null, {"cls": "2AMM", "subject": "FISICA"}, {"cls": "2AMM", "subject": "FISICA"}, {"cls": "1AMM", "subject": "FISICA"}, {"cls": "1 MROB", "subject": "FISICA"}], "mar": [null, {"cls": "2 MA/R", "subject": "FISICA"}, {"cls": "2 MA/R", "subject": "FISICA"}, {"cls": "1AEE", "subject": "FISICA"}, {"cls": "2AMM", "subject": "FISICA"}], "mer": [null, null, null, null, null], "gio": [null, null, null, {"cls": "1 MA/R", "subject": "FISICA"}, {"cls": "1AMM", "subject": "FISICA"}], "ven": [null, {"cls": "2 MA/R", "subject": "FISICA"}, {"cls": "1 MROB", "subject": "FISICA"}, {"cls": "1 MA/R", "subject": "FISICA"}, {"cls": "1AEE", "subject": "FISICA"}], "sab": [null, null, null, null, null]}}, "dicenso.sara": {"full_name": "Prof. Sara Di Censo", "dept": "MATEMATICA", "is_itp": false, "days": {"lun": [null, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, null], "mar": [{"cls": "3ACM", "subject": "MATEM E COMPL"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, {"cls": "4ACM", "subject": "MATEM E COMPL"}, null, null], "mer": [null, null, null, null, null], "gio": [{"cls": "3ACM", "subject": "MATEM E COMPL"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, null, {"cls": "4ACM", "subject": "MATEM E COMPL"}, {"cls": "4ACM", "subject": "MATEM E COMPL"}], "ven": [{"cls": "5ACM", "subject": "MATEMATICA"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, null, null], "sab": [{"cls": "5ACM", "subject": "MATEMATICA"}, null, {"cls": "4ACM", "subject": "MATEM E COMPL"}, {"cls": "3ACM", "subject": "MATEM E COMPL"}, null]}}, "dicioccio.felicia": {"full_name": "Prof. Felicia Di Cioccio", "dept": "SCIENZE MOTORIE", "is_itp": false, "days": {"lun": [null, {"cls": "4 MA/R", "subject": "SCIENZE MOT. IN AULA"}, {"cls": "1 MROB", "subject": "SCIENZE MOT. IN AULA"}, null, {"cls": "5 MROB", "subject": "SCIENZE MOT. IN AULA"}], "mar": [null, {"cls": "4ACM / 4AMM", "subject": "SCIENZE MOTORIE"}, {"cls": "3AMM", "subject": "SCIENZE MOTORIE"}, {"cls": "1 MA/R", "subject": "SCIENZE MOTORIE"}, {"cls": "5AMM", "subject": "SCIENZE MOT. IN AULA"}], "mer": [null, {"cls": "2AMM", "subject": "SCIENZE MOTORIE"}, {"cls": "2ACM", "subject": "SCIENZE MOT. IN AULA"}, {"cls": "1 MROB", "subject": "SCIENZE MOTORIE"}, {"cls": "3AMM", "subject": "SCIENZE MOT. IN AULA"}], "gio": [null, null, null, null, null], "ven": [null, {"cls": "2AMM", "subject": "SCIENZE MOT. IN AULA"}, {"cls": "4ACM / 4AMM", "subject": "SCIENZE MOT. IN AULA"}, {"cls": "5AMM", "subject": "SCIENZE MOTORIE"}, {"cls": "1 MA/R", "subject": "SCIENZE MOT. IN AULA"}], "sab": [null, {"cls": "4 MA/R", "subject": "SCIENZE MOTORIE"}, {"cls": "5 MROB", "subject": "SCIENZE MOTORIE"}, {"cls": "2ACM", "subject": "SCIENZE MOTORIE"}, null]}}, "digiacomo.pierluigi": {"full_name": "Prof. Pierluigi Di Giacomo", "dept": "INFORMATICA", "is_itp": false, "days": {"lun": [null, null, null, null, null], "mar": [null, null, {"cls": "1 MA/R", "subject": "TECNOLOGIE INFO."}, null, {"cls": "1 MROB", "subject": "TECNOLOGIE INFO."}], "mer": [null, null, null, null, null], "gio": [null, null, null, null, null], "ven": [null, {"cls": "1 MA/R", "subject": "TECNOLOGIE INFO."}, {"cls": "1 MA/R", "subject": "TECNOLOGIE INFO."}, {"cls": "1 MROB", "subject": "TECNOLOGIE INFO."}, {"cls": "1 MROB", "subject": "TECNOLOGIE INFO."}], "sab": [null, null, null, null, null]}}, "digiamberardino.sara": {"full_name": "Prof. Sara Di Giamberardino", "dept": "MATEMATICA", "is_itp": false, "days": {"lun": [{"cls": "4AEE", "subject": "MATEM E COMPL"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, null, {"cls": "3AEE", "subject": "MATEM E COMPL"}, {"cls": "3AEE", "subject": "MATEM E COMPL"}], "mar": [null, null, null, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, {"cls": "4AEE", "subject": "MATEM E COMPL"}], "mer": [{"cls": "5AEE", "subject": "MATEMATICA"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, null], "gio": [null, null, null, null, null], "ven": [{"cls": "5AEE", "subject": "MATEMATICA"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, null, null, null], "sab": [{"cls": "4AEE", "subject": "MATEM E COMPL"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, {"cls": "3AEE", "subject": "MATEM E COMPL"}, {"cls": "3AEE", "subject": "MATEM E COMPL"}, null]}}, "digiovine.giammarco": {"full_name": "Prof. Giammarco Di Giovine", "dept": "MECCANICA", "is_itp": false, "days": {"lun": [{"cls": "4AMM", "subject": "D.P.O.I."}, null, {"cls": "4 MA/R", "subject": "ROBOTICA/DPPV"}, {"cls": "5AMM", "subject": "D.P.O.I."}, {"cls": "5AMM", "subject": "D.P.O.I."}], "mar": [{"cls": "3 MA/R", "subject": "D.P.O.I."}, {"cls": "5AMM", "subject": "D.P.O.I."}, null, null, null], "mer": [null, null, {"cls": "4 MA/R", "subject": "ROBOTICA/DPPV"}, {"cls": "4 MA/R", "subject": "ROBOTICA/DPPV"}, {"cls": "4AMM", "subject": "D.P.O.I."}], "gio": [null, null, null, null, null], "ven": [{"cls": "3 MA/R", "subject": "D.P.O.I."}, null, {"cls": "3 MA/R", "subject": "ROBOTICA/DPPV"}, {"cls": "3 MA/R", "subject": "ROBOTICA/DPPV"}, {"cls": "5AMM", "subject": "D.P.O.I."}], "sab": [{"cls": "4AMM", "subject": "D.P.O.I."}, {"cls": "5AMM", "subject": "D.P.O.I."}, null, null, null]}}, "diiorio.luisa": {"full_name": "Prof. Luisa Di Iorio", "dept": "DIRITTO", "is_itp": false, "days": {"lun": [null, null, null, null, null], "mar": [null, null, null, null, null], "mer": [null, {"cls": "1AMM", "subject": "DIRITTO"}, {"cls": "2AMM", "subject": "DIRITTO"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}], "gio": [null, null, null, null, null], "ven": [null, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, {"cls": "1AMM", "subject": "DIRITTO"}, {"cls": "2AMM", "subject": "DIRITTO"}], "sab": [null, null, null, null, null]}}, "dimascio.stefano": {"full_name": "Prof. Stefano Di Mascio", "dept": "MECCANICA", "is_itp": false, "days": {"lun": [{"cls": "3AMM", "subject": "TECNOLOGIE MECC"}, {"cls": "3AMM", "subject": "TECNOLOGIE MECC."}, null, {"cls": "4 MA/R", "subject": "TECNOLOGIE MECC."}, {"cls": "4 MA/R", "subject": "TECNOLOGIE MECC."}], "mar": [{"cls": "5AMM", "subject": "TECNOLOGIE MECC"}, {"cls": "4 MA/R", "subject": "TECNOLOGIE MECC."}, {"cls": "4 MA/R", "subject": "TECNOLOGIE MECC."}, null, null], "mer": [null, null, null, {"cls": "3 MA/R", "subject": "TECNOLOGIE MECC."}, {"cls": "3 MA/R", "subject": "TECNOLOGIE MECC."}], "gio": [{"cls": "5AMM", "subject": "TECNOLOGIE MECC"}, {"cls": "5AMM", "subject": "TECNOLOGIE MECC"}, {"cls": "3 MA/R", "subject": "TECNOLOGIE MECC."}, {"cls": "3AMM", "subject": "TECNOLOGIE MECC."}, null], "ven": [null, null, null, null, null], "sab": [{"cls": "3AMM", "subject": "TECNOLOGIE MECC"}, {"cls": "3 MA/R", "subject": "TECNOLOGIE MECC."}, null, {"cls": "5AMM", "subject": "TECNOLOGIE MECC."}, null]}}, "diventura.ramona": {"full_name": "Prof. Ramona Di Ventura", "dept": "INGLESE", "is_itp": false, "days": {"lun": [null, null, null, null, null], "mar": [{"cls": "1AMM", "subject": "INGLESE"}, null, {"cls": "5AMM", "subject": "INGLESE"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}], "mer": [{"cls": "1CMQ", "subject": "INGLESE"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, {"cls": "5AMM", "subject": "INGLESE"}, {"cls": "3AMM", "subject": "INGLESE"}, null], "gio": [{"cls": "1AMM", "subject": "INGLESE"}, {"cls": "3AMM", "subject": "INGLESE"}, {"cls": "5AMM", "subject": "INGLESE"}, null, {"cls": "5ACM", "subject": "INGLESE"}], "ven": [null, null, null, {"cls": "3AMM", "subject": "INGLESE"}, {"cls": "5ACM", "subject": "INGLESE"}], "sab": [{"cls": "1CMQ", "subject": "INGLESE"}, {"cls": "5ACM", "subject": "INGLESE"}, null, null, null]}}, "evangelista.raffaele": {"full_name": "Prof. Raffaele Evangelista", "dept": "AUTOMOTIVE / ROBOTICA", "is_itp": false, "days": {"lun": [{"cls": "4 MA/R", "subject": "SISTEMI E AUTOM."}, null, {"cls": "3 MA/R", "subject": "SISTEMI E AUTOM."}, {"cls": "5 MAUT", "subject": "SISTEMI E AUTOM."}, null], "mar": [{"cls": "4AMM", "subject": "SISTEMI E AUTOM."}, null, {"cls": "3 MA/R", "subject": "SISTEMI E AUTOM."}, {"cls": "3 MA/R", "subject": "SISTEMI E AUTOM."}, {"cls": "5 MAUT", "subject": "SISTEMI E AUTOM."}], "mer": [null, null, null, null, null], "gio": [{"cls": "4AMM", "subject": "SISTEMI E AUTOM."}, {"cls": "5 MAUT", "subject": "SISTEMI E AUTOM."}, null, null, null], "ven": [null, {"cls": "1AMM", "subject": "TECNOLOGIE MAT."}, {"cls": "1AMM", "subject": "FONDAMENTI MECC."}, null, null], "sab": [{"cls": "4 MA/R", "subject": "SISTEMI E AUTOM."}, {"cls": "1AMM", "subject": "FONDAMENTI MECC."}, {"cls": "1AMM", "subject": "TECNOLOGIE MAT."}, null, null]}}, "fabrizi.paola": {"full_name": "Prof. Paola Fabrizi", "dept": "RELIGIONE", "is_itp": false, "days": {"lun": [null, {"cls": "1 MA/R", "subject": "RELIGIONE"}, {"cls": "1CMQ", "subject": "RELIGIONE"}, {"cls": "3 MA/R", "subject": "RELIGIONE"}, {"cls": "2 MA/R", "subject": "RELIGIONE"}], "mar": [null, null, null, null, {"cls": "3AMM", "subject": "RELIGIONE"}], "mer": [null, null, null, null, null], "gio": [null, {"cls": "1AEE", "subject": "RELIGIONE"}, {"cls": "1 MROB", "subject": "RELIGIONE"}, null, {"cls": "5 MAUT", "subject": "RELIGIONE"}], "ven": [null, null, {"cls": "5AMM", "subject": "RELIGIONE"}, {"cls": "4AEE", "subject": "RELIGIONE"}, {"cls": "4 MA/R", "subject": "RELIGIONE"}], "sab": [null, null, null, null, null]}}, "falcone.luca": {"full_name": "Prof. Luca Falcone", "dept": "LETTERE", "is_itp": false, "days": {"lun": [{"cls": "3 MA/R", "subject": "ITALIANO STORIA"}, {"cls": "1 MROB", "subject": "ITALIANO STORIA"}, null, null, null], "mar": [{"cls": "1 MROB", "subject": "ITALIANO STORIA"}, {"cls": "1 MROB", "subject": "ITALIANO STORIA"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, null, {"cls": "3 MA/R", "subject": "ITALIANO STORIA"}], "mer": [null, null, null, {"cls": "4AEE", "subject": "STORIA"}, {"cls": "4AEE", "subject": "STORIA"}], "gio": [{"cls": "3 MA/R", "subject": "ITALIANO STORIA"}, {"cls": "3 MA/R", "subject": "ITALIANO STORIA"}, {"cls": "1 MA/R", "subject": "STORIA"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, null], "ven": [null, {"cls": "4AEE", "subject": "ITALIANO"}, {"cls": "4AEE", "subject": "ITALIANO"}, null, null], "sab": [{"cls": "1 MROB", "subject": "ITALIANO STORIA"}, {"cls": "1 MROB", "subject": "ITALIANO STORIA"}, null, {"cls": "3 MA/R", "subject": "ITALIANO STORIA"}, null]}}, "federico.annalucia": {"full_name": "Prof. Anna Lucia Federico", "dept": "INGLESE", "is_itp": false, "days": {"lun": [null, null, {"cls": "3AEE", "subject": "INGLESE"}, {"cls": "5 MROB", "subject": "INGLESE"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}], "mar": [{"cls": "1 MA/R", "subject": "INGLESE"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, null, {"cls": "5AEE", "subject": "INGLESE"}, {"cls": "3AEE", "subject": "INGLESE"}], "mer": [{"cls": "2 MA/R", "subject": "INGLESE"}, {"cls": "5 MROB", "subject": "INGLESE"}, null, null, null], "gio": [{"cls": "1 MA/R", "subject": "INGLESE"}, {"cls": "3AEE", "subject": "INGLESE"}, {"cls": "5AEE", "subject": "INGLESE"}, null, {"cls": "5 MROB", "subject": "INGLESE"}], "ven": [null, null, null, null, null], "sab": [{"cls": "2 MA/R", "subject": "INGLESE"}, {"cls": "5AEE", "subject": "INGLESE"}, null, null, null]}}, "ferrauto.caterina": {"full_name": "Prof. Caterina Ferrauto", "dept": "DIRITTO", "is_itp": false, "days": {"lun": [{"cls": "OP", "subject": "Ora a Disposizione (OP)"}, null, {"cls": "2 MA/R", "subject": "DIRITTO"}, {"cls": "1AEE", "subject": "DIRITTO"}, {"cls": "2AEE", "subject": "DIRITTO"}], "mar": [null, null, null, null, null], "mer": [null, {"cls": "1 MROB", "subject": "DIRITTO"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, {"cls": "2ACM", "subject": "DIRITTO"}, {"cls": "2 MA/R", "subject": "DIRITTO"}], "gio": [null, null, {"cls": "1AEE", "subject": "DIRITTO"}, {"cls": "1CMQ", "subject": "DIRITTO"}, {"cls": "1 MA/R", "subject": "DIRITTO"}], "ven": [null, null, null, {"cls": "2AEE", "subject": "DIRITTO"}, {"cls": "2ACM", "subject": "DIRITTO"}], "sab": [{"cls": "OP", "subject": "Ora a Disposizione (OP)"}, {"cls": "1CMQ", "subject": "DIRITTO"}, {"cls": "1 MROB", "subject": "DIRITTO"}, {"cls": "1 MA/R", "subject": "DIRITTO"}, null]}}, "fischione.miranda": {"full_name": "Prof. Miranda Fischione", "dept": "MATEMATICA", "is_itp": false, "days": {"lun": [{"cls": "1 MROB", "subject": "MATEMATICA"}, {"cls": "2 MA/R", "subject": "MATEMATICA"}, null, null, null], "mar": [null, null, null, null, null], "mer": [{"cls": "1 MROB", "subject": "MATEMATICA"}, null, {"cls": "2 MA/R", "subject": "MATEMATICA"}, {"cls": "2 MA/R", "subject": "MATEMATICA"}, {"cls": "4 MA/R", "subject": "COMPLEMENTI MAT."}], "gio": [null, null, {"cls": "2 MA/R", "subject": "MATEMATICA"}, null, {"cls": "1 MROB", "subject": "MATEMATICA"}], "ven": [null, null, null, null, null], "sab": [null, null, null, null, null]}}, "guadagnoli.francesco": {"full_name": "Prof. Francesco Guadagnoli", "dept": "ELETTRONICA", "is_itp": false, "days": {"lun": [null, null, null, null, null], "mar": [null, null, null, null, null], "mer": [null, {"cls": "1AEE", "subject": "TECNOLOGIE INFO."}, {"cls": "1AEE", "subject": "TECNOLOGIE INFO."}, {"cls": "3AEE", "subject": "ELETTROTECNICA"}, {"cls": "3AEE", "subject": "ELETTROTECNICA"}], "gio": [null, null, null, null, null], "ven": [{"cls": "3AEE", "subject": "ELETTROTECNICA"}, {"cls": "3AEE", "subject": "ELETTROTECNICA"}, null, {"cls": "1AEE", "subject": "TECNOLOGIE INFO."}, null], "sab": [{"cls": "3AEE", "subject": "ELETTROTECNICA"}, {"cls": "3AEE", "subject": "ELETTROTECNICA"}, null, null, null]}}, "iezzi.iolanda": {"full_name": "Prof. Iolanda Iezzi", "dept": "SCIENZE MOTORIE", "is_itp": false, "days": {"lun": [null, {"cls": "1CMQ", "subject": "SCIENZE MOTORIE"}, {"cls": "5ACM", "subject": "SCIENZE MOTORIE"}, {"cls": "2 MA/R", "subject": "SCIENZE MOT. IN AULA"}, {"cls": "3 MA/R", "subject": "SCIENZE MOT. IN AULA"}], "mar": [null, {"cls": "3 MA/R", "subject": "SCIENZE MOTORIE"}, {"cls": "5AEE", "subject": "SCIENZE MOTORIE"}, {"cls": "2 MA/R", "subject": "SCIENZE MOTORIE"}, {"cls": "5ACM", "subject": "SCIENZE MOT. IN AULA"}], "mer": [null, {"cls": "1CMQ", "subject": "SCIENZE MOT. IN AULA"}, null, {"cls": "1AEE", "subject": "SCIENZE MOT. IN AULA"}, {"cls": "3ACM", "subject": "SCIENZE MOT. IN AULA"}], "gio": [null, null, null, {"cls": "1AEE", "subject": "SCIENZE MOTORIE"}, {"cls": "2AEE", "subject": "SCIENZE MOTORIE"}], "ven": [null, {"cls": "5AEE", "subject": "SCIENZE MOT. IN AULA"}, {"cls": "3ACM", "subject": "SCIENZE MOTORIE"}, null, {"cls": "2AEE", "subject": "SCIENZE MOT. IN AULA"}], "sab": [null, null, null, null, null]}}, "lattanzio.debora": {"full_name": "Prof. Debora Lattanzio", "dept": "INGLESE", "is_itp": false, "days": {"lun": [{"cls": "2ACM", "subject": "INGLESE"}, {"cls": "3 MA/R", "subject": "INGLESE"}, {"cls": "5 MAUT", "subject": "INGLESE"}, null, null], "mar": [null, null, {"cls": "3ACM", "subject": "INGLESE"}, {"cls": "5 MAUT", "subject": "INGLESE"}, {"cls": "4 MA/R", "subject": "INGLESE"}], "mer": [{"cls": "1AEE", "subject": "INGLESE"}, {"cls": "4 MA/R", "subject": "INGLESE"}, null, null, null], "gio": [{"cls": "2ACM", "subject": "INGLESE"}, null, {"cls": "4 MA/R", "subject": "INGLESE"}, {"cls": "3ACM", "subject": "INGLESE"}, {"cls": "3 MA/R", "subject": "INGLESE"}], "ven": [{"cls": "1AEE", "subject": "INGLESE"}, {"cls": "3 MA/R", "subject": "INGLESE"}, {"cls": "5 MAUT", "subject": "INGLESE"}, null, {"cls": "3ACM", "subject": "INGLESE"}], "sab": [null, null, null, null, null]}}, "liberatore.walter": {"full_name": "Prof. Walter Liberatore", "dept": "CHIMICA", "is_itp": false, "days": {"lun": [{"cls": "5ACM", "subject": "TECNOLOGIE CHIMICHE"}, null, {"cls": "3ACM", "subject": "TECNOLOGIE CHIMICHE"}, {"cls": "3ACM", "subject": "TECNOLOGIE CHIMICHE"}, {"cls": "2ACM", "subject": "CHIMICA"}], "mar": [{"cls": "4ACM", "subject": "TECNOLOGIE CHIMICHE"}, {"cls": "3ACM", "subject": "TECNOLOGIE CHIMICHE"}, null, null, null], "mer": [null, null, null, null, null], "gio": [{"cls": "5ACM", "subject": "TECNOLOGIE CHIMICHE"}, {"cls": "5ACM", "subject": "TECNOLOGIE CH"}, {"cls": "4ACM", "subject": "TECNOLOGIE CH"}, null, {"cls": "2ACM", "subject": "CHIMICA"}], "ven": [null, null, {"cls": "5ACM", "subject": "TECNOLOGIE CH"}, {"cls": "4ACM", "subject": "TECNOLOGIE CH"}, null], "sab": [{"cls": "4ACM", "subject": "TECNOLOGIE CHIMICHE"}, {"cls": "2ACM", "subject": "CHIMICA"}, {"cls": "3ACM", "subject": "TECNOLOGIE CHIMICHE"}, {"cls": "5ACM", "subject": "TECNOLOGIE CHIMICHE"}, null]}}, "manna.valeria": {"full_name": "Prof. Valeria Manna", "dept": "SCIENZE", "is_itp": false, "days": {"lun": [null, null, {"cls": "1 MA/R", "subject": "SCIENZE"}, {"cls": "1 MROB", "subject": "SCIENZE"}, {"cls": "1AMM", "subject": "SCIENZE"}], "mar": [null, {"cls": "1CMQ", "subject": "SCIENZE"}, {"cls": "2ACM", "subject": "SCIENZE"}, null, {"cls": "2 MA/R", "subject": "SCIENZE"}], "mer": [null, {"cls": "2AEE", "subject": "SCIENZE"}, {"cls": "1AMM", "subject": "SCIENZE"}, {"cls": "1 MA/R", "subject": "SCIENZE"}, {"cls": "1 MROB", "subject": "SCIENZE"}], "gio": [null, null, null, null, null], "ven": [null, {"cls": "2AEE", "subject": "SCIENZE"}, {"cls": "2 MA/R", "subject": "SCIENZE"}, {"cls": "2ACM", "subject": "SCIENZE"}, {"cls": "1CMQ", "subject": "SCIENZE"}], "sab": [null, null, null, null, null]}}, "mariani.monica": {"full_name": "Prof. Monica Mariani", "dept": "INGLESE", "is_itp": false, "days": {"lun": [null, null, null, null, null], "mar": [{"cls": "2AMM", "subject": "INGLESE"}, {"cls": "2AEE", "subject": "INGLESE"}, {"cls": "4AEE", "subject": "INGLESE"}, {"cls": "4ACM / 4AMM", "subject": "INGLESE"}, null], "mer": [{"cls": "2AMM", "subject": "INGLESE"}, null, null, null, null], "gio": [{"cls": "1 MROB", "subject": "INGLESE"}, {"cls": "2AEE", "subject": "INGLESE"}, {"cls": "4AEE", "subject": "INGLESE"}, null, null], "ven": [{"cls": "1 MROB", "subject": "INGLESE"}, {"cls": "4ACM / 4AMM", "subject": "INGLESE"}, null, null, null], "sab": [null, {"cls": "2AEE", "subject": "INGLESE"}, {"cls": "4AEE", "subject": "INGLESE"}, {"cls": "4ACM / 4AMM", "subject": "INGLESE"}, null]}}, "mascarucci.maria": {"full_name": "Prof. Maria Mascarucci", "dept": "DISEGNO / TTRG", "is_itp": false, "days": {"lun": [null, null, null, null, null], "mar": [null, null, {"cls": "1CMQ", "subject": "T.T.R.G."}, {"cls": "2ACM", "subject": "T.T.R.G."}, {"cls": "2ACM", "subject": "T.T.R.G."}], "mer": [null, null, null, null, null], "gio": [null, null, null, {"cls": "2ACM", "subject": "T.T.R.G."}, {"cls": "1CMQ", "subject": "T.T.R.G."}], "ven": [null, null, null, null, null], "sab": [null, null, null, null, null]}}, "mascio.fabio": {"full_name": "Prof. Fabio Mascio", "dept": "ELETTRONICA", "is_itp": false, "days": {"lun": [{"cls": "1AEE", "subject": "FONDAMENTI ELETTR."}, {"cls": "1AEE", "subject": "FONDAMENTI"}, null, {"cls": "5AEE", "subject": "TPSEE"}, {"cls": "5AEE", "subject": "TPSEE"}], "mar": [{"cls": "4AEE", "subject": "ELETTROTECNICA"}, {"cls": "4AEE", "subject": "ELETTROTECNICA"}, null, {"cls": "1CMQ", "subject": "TECNOLOGIE INFO."}, {"cls": "1CMQ", "subject": "TECNOLOGIE INFO."}], "mer": [{"cls": "4AEE", "subject": "ELETTROTECNICA"}, {"cls": "4AEE", "subject": "ELETTROTECNICA"}, {"cls": "5AEE", "subject": "TPSEE"}, null, null], "gio": [{"cls": "1AEE", "subject": "FONDAMENTI ELETTR."}, {"cls": "5AEE", "subject": "TPSEE"}, null, null, null], "ven": [null, null, {"cls": "5AEE", "subject": "TPSEE"}, {"cls": "5AEE", "subject": "TPSEE"}, {"cls": "4AEE", "subject": "ELETTROTECNICA"}], "sab": [null, null, null, null, null]}}, "mascitti.valentina": {"full_name": "Prof. Valentina Mascitti", "dept": "MECCANICA", "is_itp": false, "days": {"lun": [{"cls": "5 MAUT", "subject": "MECCANICA"}, null, null, {"cls": "1 MA/R", "subject": "FONDAMENTI MECC."}, {"cls": "3AMM", "subject": "SISTEMI E AUTOM."}], "mar": [null, null, null, {"cls": "5AMM", "subject": "SISTEMI E AUTOM."}, null], "mer": [{"cls": "3AMM", "subject": "SISTEMI E AUTOM"}, {"cls": "1 MA/R", "subject": "TECNOLOGIE MAT."}, null, null, {"cls": "5AMM", "subject": "SISTEMI E AUTOM."}], "gio": [{"cls": "5 MAUT", "subject": "MECCANICA"}, {"cls": "1 MA/R", "subject": "TECNOLOGIE MAT."}, null, {"cls": "5 MROB", "subject": "D.P.O.I."}, null], "ven": [{"cls": "3AMM", "subject": "SISTEMI E AUTOM"}, {"cls": "5 MROB", "subject": "D.P.O.I."}, {"cls": "5 MROB", "subject": "D.P.O.I."}, null, null], "sab": [null, null, {"cls": "1 MA/R", "subject": "FONDAMENTI MECC."}, {"cls": "5 MROB", "subject": "D.P.O.I."}, null]}}, "mazzara.lucia": {"full_name": "Prof. Lucia Mazzara", "dept": "LETTERE", "is_itp": false, "days": {"lun": [null, null, null, {"cls": "2AMM", "subject": "ITALIANO STORIA"}, {"cls": "2AMM", "subject": "ITALIANO STORIA"}], "mar": [{"cls": "2ACM", "subject": "ITALIANO STORIA"}, {"cls": "2AMM", "subject": "ITALIANO STORIA"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, null, null], "mer": [null, null, null, null, null], "gio": [{"cls": "2AMM", "subject": "ITALIANO STORIA"}, {"cls": "2ACM", "subject": "ITALIANO STORIA"}, {"cls": "2ACM", "subject": "ITALIANO STORIA"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, null], "ven": [{"cls": "2AMM", "subject": "ITALIANO STORIA"}, {"cls": "2ACM", "subject": "ITALIANO STORIA"}, null, null, null], "sab": [{"cls": "2ACM", "subject": "ITALIANO STORIA"}, null, null, null, null]}}, "monterisi.savino": {"full_name": "Prof. Savino Monterisi", "dept": "GEOGRAFIA", "is_itp": false, "days": {"lun": [null, null, null, null, null], "mar": [null, {"cls": "1AMM", "subject": "GEOGRAFIA"}, {"cls": "1AEE", "subject": "GEOGRAFIA"}, {"cls": "1 MROB", "subject": "GEOGRAFIA"}, null], "mer": [null, null, {"cls": "1 MA/R", "subject": "GEOGRAFIA"}, null, {"cls": "1CMQ", "subject": "GEOGRAFIA"}], "gio": [null, null, null, null, null], "ven": [null, null, null, null, null], "sab": [null, null, null, null, null]}}, "nardella.marco": {"full_name": "Prof. Marco Nardella", "dept": "CHIMICA", "is_itp": false, "days": {"lun": [{"cls": "4ACM", "subject": "CHIMICA ANALIT"}, {"cls": "4ACM", "subject": "CHIMICA ANALIT"}, null, null, null], "mar": [null, null, {"cls": "1AMM", "subject": "CHIMICA"}, {"cls": "5ACM", "subject": "CHIMICA ORGANICA"}, null], "mer": [{"cls": "2ACM", "subject": "S.T.A. CHIMICA"}, null, {"cls": "5ACM", "subject": "CHIMICA ORGANICA"}, {"cls": "5ACM", "subject": "CHIMICA ORGANICA"}, {"cls": "5ACM", "subject": "CHIMICA ANALITICA"}], "gio": [{"cls": "4ACM", "subject": "CHIMICA ANALIT"}, {"cls": "1CMQ", "subject": "CHIMICA"}, {"cls": "1CMQ", "subject": "CHIMICA"}, {"cls": "1AMM", "subject": "CHIMICA"}, null], "ven": [{"cls": "2ACM", "subject": "S.T.A. CHIMICA"}, null, {"cls": "1CMQ", "subject": "CHIMICA"}, {"cls": "1CMQ", "subject": "CHIMICA"}, {"cls": "4ACM", "subject": "CHIMICA ANALITICA"}], "sab": [null, null, null, null, null]}}, "paciocco.marco": {"full_name": "Prof. Marco Paciocco", "dept": "AUTOMOTIVE / ROBOTICA", "is_itp": false, "days": {"lun": [null, null, null, null, null], "mar": [{"cls": "5 MROB", "subject": "ROBOTICA"}, {"cls": "5 MROB", "subject": "SISTEMI E AUTOM."}, null, null, null], "mer": [null, null, null, null, null], "gio": [null, {"cls": "5 MROB", "subject": "SISTEMI E AUTOM."}, null, null, null], "ven": [null, {"cls": "5AMM", "subject": "SISTEMI E AUTOM."}, null, null, null], "sab": [{"cls": "5 MROB", "subject": "ROBOTICA"}, {"cls": "5 MROB", "subject": "SISTEMI E AUTOM."}, null, null, null]}}, "pasqua.franca": {"full_name": "Prof. Franca Pasqua", "dept": "RELIGIONE", "is_itp": false, "days": {"lun": [null, {"cls": "3AEE", "subject": "RELIGIONE"}, {"cls": "1AMM", "subject": "RELIGIONE"}, {"cls": "5ACM", "subject": "RELIGIONE"}, {"cls": "3ACM", "subject": "RELIGIONE"}], "mar": [null, null, null, null, null], "mer": [null, null, null, {"cls": "4ACM / 4AMM", "subject": "RELIGIONE"}, {"cls": "2ACM", "subject": "RELIGIONE"}], "gio": [null, null, null, null, {"cls": "2AMM", "subject": "RELIGIONE"}], "ven": [null, null, {"cls": "2AEE", "subject": "RELIGIONE"}, {"cls": "5 MROB", "subject": "RELIGIONE"}, {"cls": "5AEE", "subject": "RELIGIONE"}], "sab": [null, null, null, null, null]}}, "petrilli.antonio": {"full_name": "Prof. Antonio Petrilli", "dept": "ELETTRONICA", "is_itp": false, "days": {"lun": [{"cls": "5AEE", "subject": "ELETTROTECNICA"}, {"cls": "4AEE", "subject": "SISTEMI AUTOMATI"}, {"cls": "4AEE", "subject": "SISTEMI AUTOMATI"}, null, null], "mar": [{"cls": "5AEE", "subject": "ELETTROTECNICA"}, {"cls": "5AEE", "subject": "ELETTROTECNICA"}, {"cls": "3AEE", "subject": "SISTEMI AUTOMATICI"}, {"cls": "3AEE", "subject": "SISTEMI AUTOMATICI"}, null], "mer": [null, null, {"cls": "3AEE", "subject": "SISTEMI AUTOMATICI"}, {"cls": "1AMM", "subject": "TECNOLOGIE INFO."}, {"cls": "1AMM", "subject": "TECNOLOGIE INFO."}], "gio": [{"cls": "4AEE", "subject": "SISTEMI AUTOMATICI"}, null, {"cls": "1AMM", "subject": "TECNOLOGIE INFO."}, {"cls": "5AEE", "subject": "ELETTROTECNICA"}, {"cls": "5AEE", "subject": "ELETTROTECNICA"}], "ven": [{"cls": "4AEE", "subject": "SISTEMI AUTOMATICI"}, null, {"cls": "3AEE", "subject": "SISTEMI AUTOMATICI"}, null, null], "sab": [null, null, null, null, null]}}, "piccirilli.stefania": {"full_name": "Prof. Stefania Piccirilli", "dept": "LETTERE", "is_itp": false, "days": {"lun": [null, {"cls": "5AMM", "subject": "ITALIANO STORIA"}, {"cls": "5AEE", "subject": "ITALIANO STORIA"}, null, null], "mar": [null, null, null, null, null], "mer": [{"cls": "5AMM", "subject": "ITALIANO STORIA"}, {"cls": "5AMM", "subject": "ITALIANO STORIA"}, null, {"cls": "5AEE", "subject": "ITALIANO STORIA"}, {"cls": "5AEE", "subject": "ITALIANO STORIA"}], "gio": [{"cls": "5AEE", "subject": "ITALIANO STORIA"}, null, null, null, null], "ven": [{"cls": "5AMM", "subject": "ITALIANO STORIA"}, null, null, null, null], "sab": [{"cls": "5AEE", "subject": "ITALIANO STORIA"}, null, {"cls": "5AMM", "subject": "ITALIANO STORIA"}, null, null]}}, "roselli.michele": {"full_name": "Prof. Michele Roselli", "dept": "ELETTRONICA", "is_itp": false, "days": {"lun": [{"cls": "3AEE", "subject": "TPSEE"}, {"cls": "5AEE", "subject": "SISTEMI AUTOMATICI"}, null, {"cls": "4AEE", "subject": "TPSEE"}, {"cls": "4AEE", "subject": "TPSEE"}], "mar": [null, null, null, {"cls": "4AEE", "subject": "TPSEE"}, {"cls": "5AEE", "subject": "SISTEMI AUTOMATICI"}], "mer": [{"cls": "3AEE", "subject": "TPSEE"}, {"cls": "5AEE", "subject": "SISTEMI AUTOMATICI"}, null, null, null], "gio": [{"cls": "2AEE", "subject": "S.T.A. ELETTRONICA"}, null, {"cls": "3AEE", "subject": "TPSEE"}, {"cls": "3AEE", "subject": "TPSEE"}, {"cls": "4AEE", "subject": "TPSEE"}], "ven": [null, null, null, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, null], "sab": [{"cls": "2AEE", "subject": "S.T.A. ELETTRONICA"}, {"cls": "4AEE", "subject": "TPSEE"}, {"cls": "5AEE", "subject": "SISTEMI AUTOMATICI"}, {"cls": "5AEE", "subject": "SISTEMI AUTOMATICI"}, null]}}, "rucci.piero": {"full_name": "Prof. Piero Rucci", "dept": "MECCANICA", "is_itp": false, "days": {"lun": [null, null, null, null, null], "mar": [{"cls": "5 MAUT", "subject": "DPPV"}, {"cls": "3AMM", "subject": "D.P.O.I."}, null, null, null], "mer": [{"cls": "3 MA/R", "subject": "MECCANICA"}, {"cls": "5 MAUT", "subject": "TECNOLOGIE MECC."}, {"cls": "5 MAUT", "subject": "TECNOLOGIE MECC."}, null, {"cls": "5 MAUT", "subject": "TECNOLOGIE MECC."}], "gio": [null, null, null, {"cls": "4AMM", "subject": "TECNOLOGIE MECC."}, {"cls": "4AMM", "subject": "TECNOLOGIE MECC."}], "ven": [{"cls": "5 MAUT", "subject": "DPPV"}, {"cls": "5 MAUT", "subject": "TECNOLOGIE MECC."}, null, {"cls": "4AMM", "subject": "TECNOLOGIE MECC."}, {"cls": "4AMM", "subject": "TECNOLOGIE MECC."}], "sab": [{"cls": "3 MA/R", "subject": "MECCANICA"}, {"cls": "4AMM", "subject": "TECNOLOGIE MECC."}, {"cls": "3AMM", "subject": "D.P.O.I."}, {"cls": "3AMM", "subject": "D.P.O.I."}, null]}}, "sabatini.leonardo": {"full_name": "Prof. Leonardo Sabatini", "dept": "MATEMATICA", "is_itp": false, "days": {"lun": [{"cls": "2AMM", "subject": "MATEMATICA"}, null, {"cls": "5 MROB", "subject": "MATEMATICA"}, {"cls": "2ACM", "subject": "MATEMATICA"}, null], "mar": [{"cls": "1CMQ", "subject": "MATEMATICA"}, {"cls": "2ACM", "subject": "MATEMATICA"}, {"cls": "5 MROB", "subject": "MATEMATICA"}, {"cls": "2AMM", "subject": "MATEMATICA"}, null], "mer": [null, null, null, null, null], "gio": [{"cls": "1CMQ", "subject": "MATEMATICA"}, {"cls": "4 MA/R", "subject": "MATEMATICA"}, null, null, null], "ven": [null, null, {"cls": "2ACM", "subject": "MATEMATICA"}, {"cls": "4 MA/R", "subject": "MATEMATICA"}, {"cls": "5 MROB", "subject": "MATEMATICA"}], "sab": [{"cls": "2AMM", "subject": "MATEMATICA"}, null, {"cls": "2ACM", "subject": "MATEMATICA"}, {"cls": "4 MA/R", "subject": "MATEMATICA"}, {"cls": "1CMQ", "subject": "MATEMATICA"}]}}, "sambuco.nazzareno": {"full_name": "Prof. Nazzareno Sambuco", "dept": "CHIMICA", "is_itp": false, "days": {"lun": [null, null, {"cls": "4ACM", "subject": "CHIMICA ORGANICA"}, {"cls": "4ACM", "subject": "CHIMICA ORGANICA"}, {"cls": "4ACM", "subject": "CHIMICA ORGANICA"}], "mar": [{"cls": "5ACM", "subject": "CHIMICA ANALIT"}, {"cls": "5ACM", "subject": "CHIMICA ANALIT"}, {"cls": "5ACM", "subject": "CHIMICA ANALIT"}, {"cls": "3ACM", "subject": "CHIMICA ORGANICA"}, {"cls": "3ACM", "subject": "CHIMICA ORGANICA"}], "mer": [{"cls": "5ACM", "subject": "CHIMICA ANALIT"}, {"cls": "5ACM", "subject": "CHIMICA ANALIT"}, {"cls": "4ACM", "subject": "CHIMICA ORGANICA"}, null, {"cls": "4ACM", "subject": "CHIMICA ANALITICA"}], "gio": [null, null, null, null, null], "ven": [{"cls": "3ACM", "subject": "CHIMICA ORGANICA"}, {"cls": "5ACM", "subject": "CHIMICA ANALITICA"}, null, null, null], "sab": [{"cls": "3ACM", "subject": "CHIMICA ORGANICA"}, {"cls": "4ACM", "subject": "CHIMICA ORGANICA"}, null, null, null]}}, "santangelo.marco": {"full_name": "Prof. Marco Santangelo", "dept": "MECCANICA", "is_itp": false, "days": {"lun": [null, null, null, null, null], "mar": [{"cls": "2 MA/R", "subject": "S.T.A. MECCANICA"}, null, {"cls": "2AMM", "subject": "S.T.A. MECCANICA"}, null, null], "mer": [null, null, null, {"cls": "2AMM", "subject": "S.T.A. MECCANICA"}, null], "gio": [null, null, null, null, null], "ven": [{"cls": "2 MA/R", "subject": "S.T.A. MECCANICA"}, null, {"cls": "2AMM", "subject": "S.T.A. MECCANICA"}, null, null], "sab": [null, null, null, null, null]}}, "santarelli.fabrizio": {"full_name": "Prof. Fabrizio Santarelli", "dept": "CHIMICA / SCIENZE", "is_itp": false, "days": {"lun": [null, null, null, null, null], "mar": [null, null, null, null, null], "mer": [null, null, null, null, {"cls": "2AMM", "subject": "CHIMICA"}], "gio": [null, null, {"cls": "2AMM", "subject": "SCIENZE"}, {"cls": "2AMM", "subject": "CHIMICA"}, {"cls": "1AEE", "subject": "CHIMICA"}], "ven": [null, null, {"cls": "1AEE", "subject": "SCIENZE"}, {"cls": "2AMM", "subject": "CHIMICA"}, null], "sab": [null, {"cls": "2AMM", "subject": "SCIENZE"}, {"cls": "1AEE", "subject": "CHIMICA"}, {"cls": "1AEE", "subject": "SCIENZE"}, null]}}, "schiavo.marina": {"full_name": "Prof. Marina Schiavo", "dept": "SCIENZE MOTORIE", "is_itp": false, "days": {"lun": [null, null, null, null, null], "mar": [null, null, null, null, null], "mer": [null, null, {"cls": "4AEE", "subject": "SCIENZE MOT. IN AULA"}, {"cls": "5 MAUT", "subject": "SCIENZE MOT. IN AULA"}, null], "gio": [null, {"cls": "1AMM", "subject": "SCIENZE MOTORIE"}, {"cls": "5 MAUT", "subject": "SCIENZE MOTORIE"}, {"cls": "4AEE", "subject": "SCIENZE MOTORIE"}, {"cls": "3AEE", "subject": "SCIENZE MOTORIE"}], "ven": [null, null, null, {"cls": "3AEE", "subject": "SCIENZE MOT. IN AULA"}, {"cls": "1AMM", "subject": "SCIENZE MOT. IN AULA"}], "sab": [null, null, null, null, null]}}, "sciarra.santa": {"full_name": "Prof. Santa Sciarra", "dept": "LETTERE", "is_itp": false, "days": {"lun": [{"cls": "2 MA/R", "subject": "ITALIANO STORIA"}, {"cls": "5ACM", "subject": "ITALIANO STORIA"}, null, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, {"cls": "5ACM", "subject": "ITALIANO STORIA"}], "mar": [null, null, null, null, {"cls": "1 MA/R", "subject": "STORIA"}], "mer": [{"cls": "1 MA/R", "subject": "ITALIANO"}, {"cls": "2 MA/R", "subject": "ITALIANO STORIA"}, null, null, null], "gio": [{"cls": "2 MA/R", "subject": "ITALIANO STORIA"}, {"cls": "2 MA/R", "subject": "ITALIANO STORIA"}, {"cls": "5ACM", "subject": "ITALIANO STORIA"}, {"cls": "5ACM", "subject": "ITALIANO STORIA"}, null], "ven": [null, null, null, {"cls": "5ACM", "subject": "ITALIANO STORIA"}, {"cls": "2 MA/R", "subject": "ITALIANO STORIA"}], "sab": [{"cls": "1 MA/R", "subject": "ITALIANO"}, {"cls": "1 MA/R", "subject": "ITALIANO"}, {"cls": "5ACM", "subject": "ITALIANO STORIA"}, null, null]}}, "stampone.agata": {"full_name": "Prof. Agata Stampone", "dept": "LETTERE", "is_itp": false, "days": {"lun": [null, null, null, null, null], "mar": [{"cls": "3AEE", "subject": "ITALIANO STORIA"}, {"cls": "3AEE", "subject": "ITALIANO STORIA"}, {"cls": "2AEE", "subject": "ITALIANO STORIA"}, null, null], "mer": [{"cls": "2AEE", "subject": "ITALIANO STORIA"}, {"cls": "3AEE", "subject": "ITALIANO STORIA"}, {"cls": "3ACM", "subject": "ITALIANO STORIA"}, {"cls": "3ACM", "subject": "ITALIANO STORIA"}, null], "gio": [{"cls": "3AEE", "subject": "ITALIANO STORIA"}, {"cls": "3ACM", "subject": "ITALIANO STORIA"}, null, null, null], "ven": [{"cls": "2AEE", "subject": "ITALIANO STORIA"}, {"cls": "3ACM", "subject": "ITALIANO STORIA"}, null, {"cls": "3ACM", "subject": "ITALIANO STORIA"}, {"cls": "3AEE", "subject": "ITALIANO STORIA"}], "sab": [null, {"cls": "3ACM", "subject": "ITALIANO STORIA"}, {"cls": "2AEE", "subject": "ITALIANO STORIA"}, {"cls": "2AEE", "subject": "ITALIANO STORIA"}, null]}}, "vallera.alessandra": {"full_name": "Prof. Alessandra Vallera", "dept": "LETTERE", "is_itp": false, "days": {"lun": [{"cls": "1AMM", "subject": "ITALIANO STORIA"}, {"cls": "1AMM", "subject": "ITALIANO STORIA"}, null, null, null], "mar": [null, null, null, {"cls": "4 MA/R", "subject": "ITALIANO STORIA"}, {"cls": "1AMM", "subject": "ITALIANO STORIA"}], "mer": [null, null, null, null, null], "gio": [null, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, {"cls": "OP", "subject": "Ora a Disposizione (OP)"}, {"cls": "4 MA/R", "subject": "ITALIANO STORIA"}, {"cls": "4 MA/R", "subject": "ITALIANO STORIA"}], "ven": [{"cls": "1AMM", "subject": "ITALIANO STORIA"}, {"cls": "4 MA/R", "subject": "ITALIANO STORIA"}, {"cls": "4 MA/R", "subject": "ITALIANO STORIA"}, null, null], "sab": [null, null, {"cls": "4 MA/R", "subject": "ITALIANO STORIA"}, {"cls": "1AMM", "subject": "ITALIANO STORIA"}, null]}}, "buccilli.salvatore": {"full_name": "ITP Salvatore Buccilli", "dept": "ITP AUTOMOTIVE / ROBOTICA", "is_itp": true, "days": {"lun": [null, null, {"cls": "4 MA/R", "subject": "ROBOTICA/DPPV"}, {"cls": "5 MAUT", "subject": "SISTEMI E AUTOM."}, null], "mar": [{"cls": "5 MROB", "subject": "ROBOTICA"}, null, null, {"cls": "5AMM", "subject": "SISTEMI E AUTOM."}, {"cls": "5 MAUT", "subject": "SISTEMI E AUTOM."}], "mer": [{"cls": "3AMM", "subject": "SISTEMI E AUTOM"}, null, {"cls": "4 MA/R", "subject": "ROBOTICA/DPPV"}, {"cls": "4 MA/R", "subject": "ROBOTICA/DPPV"}, null], "gio": [null, {"cls": "5 MAUT", "subject": "SISTEMI E AUTOM."}, null, null, null], "ven": [{"cls": "3AMM", "subject": "SISTEMI E AUTOM"}, {"cls": "5AMM", "subject": "SISTEMI E AUTOM."}, {"cls": "3 MA/R", "subject": "ROBOTICA/DPPV"}, {"cls": "3 MA/R", "subject": "ROBOTICA/DPPV"}, null], "sab": [{"cls": "5 MROB", "subject": "ROBOTICA"}, {"cls": "2 MA/R", "subject": "T.T.R.G."}, null, null, null]}}, "dibacco.antonio": {"full_name": "ITP Antonio Di Bacco", "dept": "ITP MECCANICA", "is_itp": true, "days": {"lun": [{"cls": "4 MA/R", "subject": "SISTEMI E AUTOM."}, {"cls": "4AMM", "subject": "MECCANICA"}, {"cls": "4AMM", "subject": "MECCANICA"}, {"cls": "1 MA/R", "subject": "FONDAMENTI MECC."}, null], "mar": [{"cls": "5 MAUT", "subject": "DPPV"}, {"cls": "5 MAUT", "subject": "D.P.O.I."}, {"cls": "1 MROB", "subject": "FONDAMENTI MECC."}, {"cls": "3AMM", "subject": "MECCANICA"}, null], "mer": [null, null, null, null, null], "gio": [null, {"cls": "2AMM", "subject": "T.T.R.G."}, {"cls": "2AEE", "subject": "T.T.R.G."}, null, null], "ven": [{"cls": "5 MAUT", "subject": "DPPV"}, {"cls": "5 MROB", "subject": "D.P.O.I."}, null, null, null], "sab": [{"cls": "4 MA/R", "subject": "SISTEMI E AUTOM."}, {"cls": "3AMM", "subject": "MECCANICA"}, {"cls": "5 MAUT", "subject": "D.P.O.I."}, null, null]}}, "dicesare.pasqualino": {"full_name": "ITP Pasqualino Di Cesare", "dept": "ITP MECCANICA", "is_itp": true, "days": {"lun": [null, null, null, {"cls": "4 MA/R", "subject": "TECNOLOGIE MECC."}, {"cls": "4 MA/R", "subject": "TECNOLOGIE MECC."}], "mar": [{"cls": "5AMM", "subject": "TECNOLOGIE MECC"}, {"cls": "4 MA/R", "subject": "TECNOLOGIE MECC."}, null, null, null], "mer": [{"cls": "5 MROB", "subject": "TECNOLOGIE MECC"}, {"cls": "5 MAUT", "subject": "TECNOLOGIE MECC."}, {"cls": "5 MAUT", "subject": "TECNOLOGIE MECC."}, null, null], "gio": [{"cls": "5AMM", "subject": "TECNOLOGIE MECC"}, {"cls": "5AMM", "subject": "TECNOLOGIE MECC"}, null, {"cls": "4AMM", "subject": "TECNOLOGIE MECC."}, {"cls": "4AMM", "subject": "TECNOLOGIE MECC."}], "ven": [{"cls": "5 MROB", "subject": "TECNOLOGIE MECC"}, {"cls": "5 MAUT", "subject": "TECNOLOGIE MECC."}, {"cls": "1AMM", "subject": "FONDAMENTI MECC."}, {"cls": "4AMM", "subject": "TECNOLOGIE MECC."}, {"cls": "4AMM", "subject": "TECNOLOGIE MECC."}], "sab": [null, null, null, null, null]}}, "dinino.ivan": {"full_name": "ITP Ivan Di Nino", "dept": "ITP ELETTRONICA", "is_itp": true, "days": {"lun": [{"cls": "5AEE", "subject": "ELETTROTECNICA"}, {"cls": "4AEE", "subject": "SISTEMI AUTOMATI"}, {"cls": "4AEE", "subject": "SISTEMI AUTOMATI"}, {"cls": "5AEE", "subject": "TPSEE"}, {"cls": "5AEE", "subject": "TPSEE"}], "mar": [{"cls": "4AEE", "subject": "ELETTROTECNICA"}, {"cls": "4AEE", "subject": "ELETTROTECNICA"}, {"cls": "3AEE", "subject": "SISTEMI AUTOMATICI"}, {"cls": "3AEE", "subject": "SISTEMI AUTOMATICI"}, null], "mer": [null, null, null, {"cls": "3AEE", "subject": "ELETTROTECNICA"}, {"cls": "3AEE", "subject": "ELETTROTECNICA"}], "gio": [null, null, null, null, null], "ven": [{"cls": "3AEE", "subject": "ELETTROTECNICA"}, {"cls": "3AEE", "subject": "ELETTROTECNICA"}, {"cls": "5AEE", "subject": "TPSEE"}, {"cls": "5AEE", "subject": "TPSEE"}, null], "sab": [null, {"cls": "3AEE", "subject": "ELETTROTECNICA"}, {"cls": "5AEE", "subject": "SISTEMI AUTOMATICI"}, {"cls": "5AEE", "subject": "SISTEMI AUTOMATICI"}, null]}}, "febbo.katia": {"full_name": "ITP Katia Febbo", "dept": "ITP INFORMATICA", "is_itp": true, "days": {"lun": [null, null, null, null, null], "mar": [null, null, null, {"cls": "1CMQ", "subject": "TECNOLOGIE INFO."}, {"cls": "1CMQ", "subject": "TECNOLOGIE INFO."}], "mer": [null, {"cls": "1AEE", "subject": "TECNOLOGIE INFO."}, {"cls": "1AEE", "subject": "TECNOLOGIE INFO."}, {"cls": "1AMM", "subject": "TECNOLOGIE INFO."}, {"cls": "1AMM", "subject": "TECNOLOGIE INFO."}], "gio": [null, null, {"cls": "1AMM", "subject": "TECNOLOGIE INFO."}, null, null], "ven": [null, {"cls": "1 MA/R", "subject": "TECNOLOGIE INFO."}, {"cls": "1 MA/R", "subject": "TECNOLOGIE INFO."}, {"cls": "1 MROB", "subject": "TECNOLOGIE INFO."}, {"cls": "1 MROB", "subject": "TECNOLOGIE INFO."}], "sab": [null, null, null, null, null]}}, "grande.giovanni": {"full_name": "ITP Giovanni Grande", "dept": "ITP ELETTRONICA", "is_itp": true, "days": {"lun": [{"cls": "3AEE", "subject": "TPSEE"}, {"cls": "1AEE", "subject": "FONDAMENTI"}, null, {"cls": "4AEE", "subject": "TPSEE"}, {"cls": "4AEE", "subject": "TPSEE"}], "mar": [{"cls": "5AEE", "subject": "ELETTROTECNICA"}, {"cls": "5AEE", "subject": "ELETTROTECNICA"}, null, null, null], "mer": [null, null, null, null, null], "gio": [null, null, {"cls": "3AEE", "subject": "TPSEE"}, {"cls": "3AEE", "subject": "TPSEE"}, {"cls": "4AEE", "subject": "TPSEE"}], "ven": [null, null, null, null, null], "sab": [null, null, null, null, null]}}, "liberatore.piergiuseppe": {"full_name": "ITP Piergiuseppe Liberatore", "dept": "ITP CHIMICA", "is_itp": true, "days": {"lun": [{"cls": "4ACM", "subject": "CHIMICA ANALIT"}, {"cls": "4ACM", "subject": "CHIMICA ANALIT"}, null, null, {"cls": "1 MA/R", "subject": "CHIMICA"}], "mar": [{"cls": "5ACM", "subject": "CHIMICA ANALIT"}, {"cls": "5ACM", "subject": "CHIMICA ANALIT"}, {"cls": "5ACM", "subject": "CHIMICA ANALIT"}, {"cls": "2AEE", "subject": "CHIMICA"}, null], "mer": [{"cls": "5ACM", "subject": "CHIMICA ANALIT"}, {"cls": "5ACM", "subject": "CHIMICA ANALIT"}, {"cls": "1 MROB", "subject": "CHIMICA"}, null, null], "gio": [{"cls": "4ACM", "subject": "CHIMICA ANALIT"}, {"cls": "1CMQ", "subject": "CHIMICA"}, null, {"cls": "2AMM", "subject": "CHIMICA"}, {"cls": "1AEE", "subject": "CHIMICA"}], "ven": [null, null, null, null, null], "sab": [null, null, null, null, null]}}, "pace.dino": {"full_name": "ITP Dino Pace", "dept": "ITP MECCANICA", "is_itp": true, "days": {"lun": [{"cls": "3AMM", "subject": "TECNOLOGIE MECC"}, null, {"cls": "3 MA/R", "subject": "SISTEMI E AUTOM."}, {"cls": "5AMM", "subject": "D.P.O.I."}, {"cls": "5AMM", "subject": "D.P.O.I."}], "mar": [{"cls": "4AMM", "subject": "SISTEMI E AUTOM."}, {"cls": "5 MROB", "subject": "SISTEMI E AUTOM."}, {"cls": "3 MA/R", "subject": "SISTEMI E AUTOM."}, {"cls": "3 MA/R", "subject": "SISTEMI E AUTOM."}, null], "mer": [null, null, null, {"cls": "3 MA/R", "subject": "TECNOLOGIE MECC."}, {"cls": "3 MA/R", "subject": "TECNOLOGIE MECC."}], "gio": [{"cls": "4AMM", "subject": "SISTEMI E AUTOM."}, {"cls": "1CMQ", "subject": "CHIMICA"}, {"cls": "5 MROB", "subject": "MECCANICA"}, {"cls": "2AMM", "subject": "CHIMICA"}, null], "ven": [null, null, null, null, null], "sab": [null, null, null, null, null]}}, "tedeschi.diletta": {"full_name": "ITP Diletta Tedeschi", "dept": "ITP FISICA / CHIMICA", "is_itp": true, "days": {"lun": [null, {"cls": "2AMM", "subject": "FISICA"}, {"cls": "2ACM", "subject": "FISICA"}, {"cls": "1AMM", "subject": "FISICA"}, {"cls": "1 MROB", "subject": "FISICA"}], "mar": [null, null, {"cls": "2 MA/R", "subject": "FISICA"}, {"cls": "1AEE", "subject": "FISICA"}, null], "mer": [null, null, {"cls": "1CMQ", "subject": "FISICA"}, {"cls": "1CMQ", "subject": "FISICA"}, {"cls": "2AEE", "subject": "FISICA"}], "gio": [null, null, null, {"cls": "2ACM", "subject": "T.T.R.G."}, {"cls": "1CMQ", "subject": "T.T.R.G."}], "ven": [null, null, null, null, null], "sab": [null, null, null, null, null]}}, "vallera.villiam": {"full_name": "ITP Villiam Vallera", "dept": "ITP CHIMICA", "is_itp": true, "days": {"lun": [{"cls": "3ACM", "subject": "CHIMICA ANALIT"}, {"cls": "3ACM", "subject": "CHIMICA ANALIT"}, {"cls": "4ACM", "subject": "CHIMICA ORGANICA"}, {"cls": "4ACM", "subject": "CHIMICA ORGANICA"}, {"cls": "4ACM", "subject": "CHIMICA ORGANICA"}], "mar": [null, {"cls": "3ACM", "subject": "TECNOLOGIE CHIMICHE"}, {"cls": "1AMM", "subject": "CHIMICA"}, {"cls": "3ACM", "subject": "CHIMICA ORGANICA"}, {"cls": "3ACM", "subject": "CHIMICA ORGANICA"}], "mer": [{"cls": "3ACM", "subject": "CHIMICA ANALIT"}, {"cls": "3ACM", "subject": "CHIMICA ANALIT"}, {"cls": "5ACM", "subject": "CHIMICA ORGANICA"}, {"cls": "5ACM", "subject": "CHIMICA ORGANICA"}, null], "gio": [null, {"cls": "5ACM", "subject": "TECNOLOGIE CH"}, {"cls": "4ACM", "subject": "TECNOLOGIE CH"}, null, null], "ven": [null, null, {"cls": "5ACM", "subject": "TECNOLOGIE CH"}, {"cls": "4ACM", "subject": "TECNOLOGIE CH"}, null], "sab": [null, null, null, null, null]}}};

// Tutti i 60 account Docenti (50) e ITP (10) dall'orario ufficiale 09/11/2026 — password iniziale = Nome Cognome
const SEED_TEACHER_ACCOUNTS = [["cacciatore.eliana", "Prof. Eliana Cacciatore", "3ACM", "Eliana Cacciatore", false], ["caputo.tonino", "Prof. Tonino Caputo", "3AMM", "Tonino Caputo", false], ["cardilli.giuseppina", "Prof. Giuseppina Cardilli", "2AEE", "Giuseppina Cardilli", false], ["centofanti.pietro", "Prof. Pietro Centofanti", "2ACM", "Pietro Centofanti", false], ["chiarelli.sandra", "Prof. Sandra Chiarelli", "1AEE", "Sandra Chiarelli", false], ["consalvo.simone", "Prof. Simone Consalvo", "4 MA/R", "Simone Consalvo", false], ["conti.donatella", "Prof. Donatella Conti", "4AMM", "Donatella Conti", false], ["demartinis.barbara", "Prof. Barbara De Martinis", "5 MROB", "Barbara De Martinis", false], ["delfattore.alice", "Prof. Alice Del Fattore", "4AMM", "Alice Del Fattore", false], ["diberardino.luigi", "Prof. Luigi Di Berardino", "2AMM", "Luigi Di Berardino", false], ["dicenso.sara", "Prof. Sara Di Censo", "4ACM", "Sara Di Censo", false], ["dicioccio.felicia", "Prof. Felicia Di Cioccio", "4 MA/R", "Felicia Di Cioccio", false], ["digiacomo.pierluigi", "Prof. Pierluigi Di Giacomo", "1 MA/R", "Pierluigi Di Giacomo", false], ["digiamberardino.sara", "Prof. Sara Di Giamberardino", "3AEE", "Sara Di Giamberardino", false], ["digiovine.giammarco", "Prof. Giammarco Di Giovine", "5AMM", "Giammarco Di Giovine", false], ["diiorio.luisa", "Prof. Luisa Di Iorio", "1AMM", "Luisa Di Iorio", false], ["dimascio.stefano", "Prof. Stefano Di Mascio", "3AMM", "Stefano Di Mascio", false], ["diventura.ramona", "Prof. Ramona Di Ventura", "5AMM", "Ramona Di Ventura", false], ["evangelista.raffaele", "Prof. Raffaele Evangelista", "1AMM", "Raffaele Evangelista", false], ["fabrizi.paola", "Prof. Paola Fabrizi", "1 MA/R", "Paola Fabrizi", false], ["falcone.luca", "Prof. Luca Falcone", "3 MA/R", "Luca Falcone", false], ["federico.annalucia", "Prof. Anna Lucia Federico", "3AEE", "Anna Lucia Federico", false], ["ferrauto.caterina", "Prof. Caterina Ferrauto", "2 MA/R", "Caterina Ferrauto", false], ["fischione.miranda", "Prof. Miranda Fischione", "2 MA/R", "Miranda Fischione", false], ["guadagnoli.francesco", "Prof. Francesco Guadagnoli", "3AEE", "Francesco Guadagnoli", false], ["iezzi.iolanda", "Prof. Iolanda Iezzi", "1CMQ", "Iolanda Iezzi", false], ["lattanzio.debora", "Prof. Debora Lattanzio", "3 MA/R", "Debora Lattanzio", false], ["liberatore.walter", "Prof. Walter Liberatore", "5ACM", "Walter Liberatore", false], ["manna.valeria", "Prof. Valeria Manna", "1 MA/R", "Valeria Manna", false], ["mariani.monica", "Prof. Monica Mariani", "2AEE", "Monica Mariani", false], ["mascarucci.maria", "Prof. Maria Mascarucci", "2ACM", "Maria Mascarucci", false], ["mascio.fabio", "Prof. Fabio Mascio", "5AEE", "Fabio Mascio", false], ["mascitti.valentina", "Prof. Valentina Mascitti", "1 MA/R", "Valentina Mascitti", false], ["mazzara.lucia", "Prof. Lucia Mazzara", "2AMM", "Lucia Mazzara", false], ["monterisi.savino", "Prof. Savino Monterisi", "1AMM", "Savino Monterisi", false], ["nardella.marco", "Prof. Marco Nardella", "4ACM", "Marco Nardella", false], ["paciocco.marco", "Prof. Marco Paciocco", "5 MROB", "Marco Paciocco", false], ["pasqua.franca", "Prof. Franca Pasqua", "3AEE", "Franca Pasqua", false], ["petrilli.antonio", "Prof. Antonio Petrilli", "5AEE", "Antonio Petrilli", false], ["piccirilli.stefania", "Prof. Stefania Piccirilli", "5AMM", "Stefania Piccirilli", false], ["roselli.michele", "Prof. Michele Roselli", "5AEE", "Michele Roselli", false], ["rucci.piero", "Prof. Piero Rucci", "5 MAUT", "Piero Rucci", false], ["sabatini.leonardo", "Prof. Leonardo Sabatini", "2ACM", "Leonardo Sabatini", false], ["sambuco.nazzareno", "Prof. Nazzareno Sambuco", "4ACM", "Nazzareno Sambuco", false], ["santangelo.marco", "Prof. Marco Santangelo", "2AMM", "Marco Santangelo", false], ["santarelli.fabrizio", "Prof. Fabrizio Santarelli", "2AMM", "Fabrizio Santarelli", false], ["schiavo.marina", "Prof. Marina Schiavo", "4AEE", "Marina Schiavo", false], ["sciarra.santa", "Prof. Santa Sciarra", "5ACM", "Santa Sciarra", false], ["stampone.agata", "Prof. Agata Stampone", "3ACM", "Agata Stampone", false], ["vallera.alessandra", "Prof. Alessandra Vallera", "4 MA/R", "Alessandra Vallera", false], ["buccilli.salvatore", "ITP Salvatore Buccilli", "4 MA/R", "Salvatore Buccilli", true], ["dibacco.antonio", "ITP Antonio Di Bacco", "5 MAUT", "Antonio Di Bacco", true], ["dicesare.pasqualino", "ITP Pasqualino Di Cesare", "4AMM", "Pasqualino Di Cesare", true], ["dinino.ivan", "ITP Ivan Di Nino", "5AEE", "Ivan Di Nino", true], ["febbo.katia", "ITP Katia Febbo", "1AMM", "Katia Febbo", true], ["grande.giovanni", "ITP Giovanni Grande", "3AEE", "Giovanni Grande", true], ["liberatore.piergiuseppe", "ITP Piergiuseppe Liberatore", "5ACM", "Piergiuseppe Liberatore", true], ["pace.dino", "ITP Dino Pace", "3 MA/R", "Dino Pace", true], ["tedeschi.diletta", "ITP Diletta Tedeschi", "1CMQ", "Diletta Tedeschi", true], ["vallera.villiam", "ITP Villiam Vallera", "3ACM", "Villiam Vallera", true]];

function evaluateTeacherDuty(user, schedulesMap) {
    if (!user) return { has_schedule: false, on_duty_now: false, dept: null, day_key: 'lun', current_hour: null, current_slot: null, next_hour: null, next_slot: null, today_slots: [] };
    if (user.role === 'admin' || user.role === 'dirigente') {
        return { has_schedule: false, on_duty_now: true, always_on: true, dept: 'ALL', day_key: 'lun', current_hour: null, current_slot: null, next_hour: null, next_slot: null, today_slots: [] };
    }
    const uname = String(user.username || '').trim().toLowerCase();
    const sched = (schedulesMap && schedulesMap[uname]) || SEED_TEACHER_SCHEDULES[uname] || null;
    const clock = getRomeClockInfo();
    const dayMap = { Mon: 'lun', Tue: 'mar', Wed: 'mer', Thu: 'gio', Fri: 'ven', Sat: 'sab', Sun: 'dom' };
    const dayKey = dayMap[clock.weekday] || 'lun';
    const ranges = [[505, 585], [585, 645], [645, 705], [705, 765], [765, 815]];
    let curIdx = -1;
    for (let i = 0; i < ranges.length; i++) {
        if (clock.totalMin >= ranges[i][0] && clock.totalMin < ranges[i][1]) { curIdx = i; break; }
    }
    if (!sched) {
        // Docente senza orario caricato: considerato in servizio durante l'orario scolastico (08:25-13:35 Lun-Sab)
        const inSchool = dayKey !== 'dom' && curIdx >= 0;
        return { has_schedule: false, on_duty_now: inSchool, dept: null, day_key: dayKey, current_hour: curIdx >= 0 ? curIdx + 1 : null, current_slot: null, next_hour: null, next_slot: null, today_slots: [] };
    }
    const rawToday = (sched.days && Array.isArray(sched.days[dayKey])) ? sched.days[dayKey] : [null, null, null, null, null];
    const todaySlots = SEED_TIMETABLE.slots.map((sl, idx) => ({
        hour: sl.hour,
        start: sl.start,
        end: sl.end,
        cls: rawToday[idx]?.cls || null,
        subject: rawToday[idx]?.subject || null
    }));
    const currentSlot = (curIdx >= 0 && rawToday[curIdx]) ? todaySlots[curIdx] : null;
    let nextSlot = null;
    const searchFrom = curIdx >= 0 ? curIdx + 1 : (clock.totalMin < 505 ? 0 : 5);
    for (let i = searchFrom; i < 5; i++) {
        if (rawToday[i]) { nextSlot = todaySlots[i]; break; }
    }
    return {
        has_schedule: true,
        on_duty_now: Boolean(currentSlot),
        dept: sched.dept || 'ELETTRONICA',
        day_key: dayKey,
        current_hour: curIdx >= 0 ? curIdx + 1 : null,
        current_slot: currentSlot,
        next_hour: nextSlot ? nextSlot.hour : null,
        next_slot: nextSlot,
        today_slots: todaySlots,
        weekly: sched.days || {}
    };
}

function normalizeClassKeyForTimetable(cls) {
    return String(cls || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function resolveClassTimetableEntry(ttObj, cls) {
    const classesMap = ttObj?.classes || {};
    if (classesMap[cls]) return { key: cls, schedule: classesMap[cls] };
    const norm = normalizeClassKeyForTimetable(cls);
    for (const [k, v] of Object.entries(classesMap)) {
        if (normalizeClassKeyForTimetable(k) === norm) return { key: k, schedule: v };
    }
    // Alias utili (es. 5 MA/R -> 5 MAUT, 4 MAUT/4 MROB -> 4 MA/R, 1ACM -> 1CMQ)
    const aliases = {
        '5MAR': '5 MAUT',
        '4MAUT': '4 MA/R',
        '4MROB': '4 MA/R',
        '1ACM': '1CMQ'
    };
    const mapped = aliases[norm];
    if (mapped && classesMap[mapped]) return { key: mapped, schedule: classesMap[mapped] };
    return { key: cls, schedule: null };
}

function getCurrentTimetableStatus(ttObj, cls) {
    const { key, schedule } = resolveClassTimetableEntry(ttObj, cls);
    const clock = getRomeClockInfo();
    const dayMap = { Mon: 'lun', Tue: 'mar', Wed: 'mer', Thu: 'gio', Fri: 'ven', Sat: 'sab', Sun: 'dom' };
    const dayKey = dayMap[clock.weekday] || 'lun';
    const slots = Array.isArray(ttObj?.slots) && ttObj.slots.length === 5 ? ttObj.slots : SEED_TIMETABLE.slots;
    const todayList = (schedule && Array.isArray(schedule[dayKey])) ? schedule[dayKey] : [];

    // Finestre orarie ufficiali dal PDF: 08:25-09:45, 09:45-10:45, 10:45-11:45, 11:45-12:45, 12:45-13:35
    const ranges = [[505, 585], [585, 645], [645, 705], [705, 765], [765, 815]];
    let curIdx = -1;
    for (let i = 0; i < ranges.length; i++) {
        if (clock.totalMin >= ranges[i][0] && clock.totalMin < ranges[i][1]) { curIdx = i; break; }
    }
    const nextIdx = (curIdx >= 0 && curIdx < 4) ? (curIdx + 1) : (clock.totalMin < 505 ? 0 : -1);
    const currentSubject = (curIdx >= 0 && todayList[curIdx]) ? todayList[curIdx] : null;
    const nextSubject = (nextIdx >= 0 && todayList[nextIdx]) ? todayList[nextIdx] : null;
    return {
        matched_class: key,
        effective_date: ttObj?.effective_date || '2026-11-09',
        version_label: ttObj?.version_label || 'Orario Ufficiale',
        day_key: dayKey,
        slots,
        today_schedule: todayList,
        schedule: schedule || null,
        current_hour: curIdx >= 0 ? (curIdx + 1) : null,
        current_subject: currentSubject,
        next_hour: nextIdx >= 0 ? (nextIdx + 1) : null,
        next_subject: nextSubject
    };
}

// Catalogo laboratori d'istituto e postazioni reali del Laboratorio di Misure
const LAB_CATALOG = [
    { id: 'misure',  name: 'Lab. Misure',  short_name: 'Misure',  subtitle: 'Misure Elettriche, Oscilloscopi & Postazioni PC', icon: 'fa-wave-square', accent: 'cyan',   has_map: true  },
    { id: 'sistemi', name: 'Lab. Sistemi', short_name: 'Sistemi', subtitle: 'Sistemi Automatici, PLC & 18 Postazioni PC',       icon: 'fa-microchip',   accent: 'amber',  has_map: true  },
    { id: 'tpsee',   name: 'Lab. TPSEE',   short_name: 'TPSEE',   subtitle: 'Tecnologie e Progettazione Elettrica/Elettronica', icon: 'fa-bolt',        accent: 'violet', has_map: false }
];

const MISURE_STATIONS = [
    ['lab_banco_01',  'Banco Misure #01', 'Lab. Misure', 'misure', 'bench'],
    ['lab_banco_02',  'Banco Misure #02', 'Lab. Misure', 'misure', 'bench'],
    ['lab_banco_03',  'Banco Misure #03', 'Lab. Misure', 'misure', 'bench'],
    ['lab_banco_04',  'Banco Misure #04', 'Lab. Misure', 'misure', 'bench'],
    ['lab_banco_05',  'Banco Misure #05', 'Lab. Misure', 'misure', 'bench'],
    ['mis_tavolo_sup', 'Tavolo Superiore', 'Lab. Misure', 'misure', 'table'],
    ['mis_tavolo_01',  'Tavolo #01',       'Lab. Misure', 'misure', 'table'],
    ['mis_tavolo_02',  'Tavolo #02',       'Lab. Misure', 'misure', 'table'],
    ['mis_tavolo_03',  'Tavolo #03',       'Lab. Misure', 'misure', 'table'],
    ['mis_tavolo_04',  'Tavolo #04',       'Lab. Misure', 'misure', 'table'],
    ['mis_pc_01',     'PC #01',           'Lab. Misure', 'misure', 'pc'],
    ['mis_pc_02',     'PC #02',           'Lab. Misure', 'misure', 'pc'],
    ['mis_pc_03',     'PC #03',           'Lab. Misure', 'misure', 'pc'],
    ['mis_pc_04',     'PC #04',           'Lab. Misure', 'misure', 'pc'],
    ['mis_pc_05',     'PC #05',           'Lab. Misure', 'misure', 'pc'],
    ['mis_pc_06',     'PC #06',           'Lab. Misure', 'misure', 'pc']
];

const SISTEMI_STATIONS = [
    ['sis_tavolo_01', 'Tavolo Sistemi', 'Lab. Sistemi', 'sistemi', 'table'],
    ...Array.from({ length: 18 }, (_, i) => {
        const n = String(i + 1).padStart(2, '0');
        return [`sis_pc_${n}`, `PC Sistemi #${n}`, 'Lab. Sistemi', 'sistemi', 'pc'];
    })
];

const ALL_LAB_STATIONS = [...MISURE_STATIONS, ...SISTEMI_STATIONS];

function buildDefaultLayout(deskCount = 24) {
    const n = Math.max(6, Math.min(36, Number(deskCount) || 24));
    const pairs = [];
    for (let i = 1; i <= n; i += 2) {
        pairs.push(i + 1 <= n ? [i, i + 1] : [i]);
    }
    const per = Math.max(1, Math.ceil(pairs.length / 3));
    return {
        wings: [
            { name: 'ALA SINISTRA', rows: pairs.slice(0, per) },
            { name: 'FILA CENTRALE', rows: pairs.slice(per, per * 2) },
            { name: 'ALA DESTRA', rows: pairs.slice(per * 2) }
        ]
    };
}

function getOrderedDeskIdsFromLayout(layoutObj, fallbackCount = 24) {
    const wings = layoutObj?.wings || buildDefaultLayout(fallbackCount).wings;
    const nums = [];
    for (const w of wings) {
        for (const r of (w.rows || [])) {
            for (const c of r) {
                if (typeof c === 'number') nums.push(c);
            }
        }
    }
    const unique = [...new Set(nums)].sort((a, b) => a - b);
    return unique.map(n => 'banco_' + String(n).padStart(2, '0'));
}

function computeNextClassName(cls) {
    const m = String(cls || '').trim().match(/^([1-5])(.*)$/);
    if (!m) return { next: cls, graduated: false };
    const yr = Number(m[1]);
    if (yr >= 5) return { next: null, graduated: true };
    return { next: `${yr + 1}${m[2]}`, graduated: false };
}

function slugUsername(fullName) {
    const cleaned = String(fullName || '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]+/g, ' ')
        .trim();
    const parts = cleaned.split(/\s+/).filter(Boolean);
    if (parts.length === 0) return 'studente';
    if (parts.length === 1) return parts[0].slice(0, 30);
    return `${parts[0]}.${parts.slice(1).join('')}`.slice(0, 36);
}

function getAutoEntryStatus(hhmm) {
    const [h = 8, m = 0] = String(hhmm || '08:00').split(':').map(Number);
    const total = h * 60 + m;
    if (total >= 585) return 'seconda_ora';    // >= 09:45
    if (total >= 515) return 'ritardo_breve';  // 08:35 - 09:44 (Ritardo Breve automatico)
    return 'presente';
}

function getAesKey() {
    return crypto.createHash('sha256').update(String(SECRET)).digest();
}

function encryptSecret(plainText) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', getAesKey(), iv);
    const enc = Buffer.concat([cipher.update(String(plainText || ''), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

function decryptSecret(payload) {
    if (!payload || typeof payload !== 'string') return '';
    const parts = payload.split(':');
    if (parts.length !== 3) return '';
    try {
        const iv = Buffer.from(parts[0], 'hex');
        const tag = Buffer.from(parts[1], 'hex');
        const enc = Buffer.from(parts[2], 'hex');
        const decipher = crypto.createDecipheriv('aes-256-gcm', getAesKey(), iv);
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
    } catch (e) {
        return '';
    }
}

// ================= CLIENT CLASSEVIVA (HTTP/1.1 NATIVO CON HEADER ESATTI + PROXY OPZIONALE) =================
function getCvBaseUrl() {
    const custom = String(process.env.CV_PROXY_URL || '').trim().replace(/\/+$/, '');
    return custom || 'https://web.spaggiari.eu/rest/v1';
}

const CV_HEADER_PROFILES = [
    {
        name: 'CVVS_4.1.7',
        headers: {
            'User-Agent': 'CVVS/std/4.1.7 Android/10',
            'Z-Dev-ApiKey': 'Tg1NWEwNGIgIC0K',
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'Accept-Encoding': 'gzip, deflate',
            'Connection': 'close'
        }
    },
    {
        name: 'CVVS_4.2.3',
        headers: {
            'User-Agent': 'CVVS/std/4.2.3 Android/12',
            'Z-Dev-ApiKey': 'Tg1NWEwNGIgIC0K',
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'Accept-Encoding': 'gzip, deflate',
            'Connection': 'close'
        }
    },
    {
        name: 'CVVS_4.1.7_LC',
        headers: {
            'User-Agent': 'CVVS/std/4.1.7 Android/10',
            'Z-Dev-Apikey': 'Tg1NWEwNGIgIC0K',
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'Connection': 'close'
        }
    }
];

// Usa node:https (HTTP/1.1) invece di fetch/undici: preserva il casing esatto degli header (Z-Dev-ApiKey)
// e non aggiunge header sec-fetch-* che spesso fanno scattare il WAF Akamai.
function cvHttpRequest(urlStr, method = 'GET', headers = {}, bodyObj = null, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
        let parsed;
        try { parsed = new URL(urlStr); } catch (e) { return reject(e); }
        const lib = parsed.protocol === 'http:' ? http : https;
        const payload = bodyObj !== null ? Buffer.from(JSON.stringify(bodyObj), 'utf8') : null;
        const reqHeaders = { ...headers };
        if (payload !== null) {
            reqHeaders['Content-Length'] = String(payload.length);
        }

        const req = lib.request({
            protocol: parsed.protocol,
            hostname: parsed.hostname,
            port: parsed.port || (parsed.protocol === 'http:' ? 80 : 443),
            path: parsed.pathname + parsed.search,
            method,
            headers: reqHeaders,
            timeout: timeoutMs
        }, (res) => {
            const chunks = [];
            res.on('data', c => chunks.push(c));
            res.on('end', () => {
                const rawBuf = Buffer.concat(chunks);
                const enc = String(res.headers['content-encoding'] || '').toLowerCase();
                const finish = (buf) => {
                    const text = buf.toString('utf8');
                    let data = {};
                    try { data = JSON.parse(text); } catch (e) {}
                    resolve({ status: res.statusCode || 0, ok: res.statusCode >= 200 && res.statusCode < 300, text, data });
                };
                if (enc === 'gzip') zlib.gunzip(rawBuf, (err, out) => finish(err ? rawBuf : out));
                else if (enc === 'deflate') zlib.inflate(rawBuf, (err, out) => finish(err ? rawBuf : out));
                else finish(rawBuf);
            });
        });

        req.on('timeout', () => { req.destroy(new Error('Timeout connessione ClasseViva')); });
        req.on('error', reject);
        if (payload !== null) req.write(payload);
        req.end();
    });
}

async function cvLogin(uid, pass) {
    const region = process.env.VERCEL_REGION || 'local';
    const base = getCvBaseUrl();
    let lastErr = null;
    let sawWafBlock = false;

    for (const prof of CV_HEADER_PROFILES) {
        try {
            const resp = await cvHttpRequest(`${base}/auth/login`, 'POST', prof.headers, {
                ident: null,
                pass: String(pass),
                uid: String(uid).trim()
            });
            let data = resp.data || {};
            const rawText = resp.text || '';

            // Gestione account genitore con più figli (choices)
            if (resp.ok && Array.isArray(data.choices) && data.choices.length > 0 && !data.token) {
                const chosen = data.choices[0];
                const resp2 = await cvHttpRequest(`${base}/auth/login`, 'POST', prof.headers, {
                    ident: chosen.ident,
                    pass: String(pass),
                    uid: String(uid).trim()
                });
                data = resp2.data || {};
                if (resp2.ok && data.token && data.ident) {
                    return {
                        token: data.token,
                        ident: data.ident,
                        studentId: String(data.ident).replace(/[^0-9]/g, ''),
                        firstName: data.firstName || chosen.name || '',
                        lastName: data.lastName || '',
                        profile: prof.name,
                        headers: prof.headers
                    };
                }
            }

            if (resp.ok && data.token && data.ident) {
                return {
                    token: data.token,
                    ident: data.ident,
                    studentId: String(data.ident).replace(/[^0-9]/g, ''),
                    firstName: data.firstName || '',
                    lastName: data.lastName || '',
                    profile: prof.name,
                    headers: prof.headers
                };
            }

            const isHtml = /<html|<!doctype|cloudflare|access denied|forbidden/i.test(rawText);
            if (resp.status === 403 && (isHtml || !data.error)) {
                sawWafBlock = true;
            }

            const apiMsg = data.error || data.message || '';
            if (resp.status === 422 || /password|credenzial|wrong|invalid/i.test(apiMsg)) {
                throw new Error(`Credenziali ClasseViva errate (${apiMsg || 'HTTP 422'}). Verifica Codice Utente (es. S10358139I) e password.`);
            }

            lastErr = `HTTP ${resp.status}${apiMsg ? ' — ' + apiMsg : (isHtml ? ' (WAF Akamai Access Denied)' : '')}`;
        } catch (err) {
            if (String(err.message || '').startsWith('Credenziali ClasseViva')) throw err;
            lastErr = err.message || 'Errore di rete';
        }
    }

    if (sawWafBlock) {
        const wafErr = new Error(
            `HTTP 403 (Akamai WAF) — Spaggiari blocca l'IP AWS di Vercel (${region}). ` +
            `Soluzione 100% cloud senza PC: attiva il workflow GitHub Actions (.github/workflows/classeviva-autosync.yml) direttamente nella tua repo GitHub!`
        );
        wafErr.wafBlocked = true;
        throw wafErr;
    }

    throw new Error(`Autenticazione ClasseViva rifiutata: ${lastErr || 'HTTP 403'} (regione server: ${region})`);
}

async function cvFetchAgenda(token, studentId, beginYmd, endYmd, hdrs) {
    const base = getCvBaseUrl();
    const resp = await cvHttpRequest(`${base}/students/${studentId}/agenda/all/${beginYmd}/${endYmd}`, 'GET', {
        ...(hdrs || CV_HEADER_PROFILES[0].headers),
        'Z-Auth-Token': token
    });
    if (!resp.ok) throw new Error(`Errore lettura Agenda ClasseViva (HTTP ${resp.status})`);
    return Array.isArray(resp.data?.agenda) ? resp.data.agenda : [];
}

async function cvFetchNoticeboard(token, studentId, hdrs) {
    const base = getCvBaseUrl();
    const resp = await cvHttpRequest(`${base}/students/${studentId}/noticeboard`, 'GET', {
        ...(hdrs || CV_HEADER_PROFILES[0].headers),
        'Z-Auth-Token': token
    });
    if (!resp.ok) throw new Error(`Errore lettura Bacheca ClasseViva (HTTP ${resp.status})`);
    return Array.isArray(resp.data?.items) ? resp.data.items : [];
}

async function cvFetchNoticeDetail(token, studentId, evtCode, pubId, hdrs) {
    try {
        const base = getCvBaseUrl();
        const resp = await cvHttpRequest(
            `${base}/students/${studentId}/noticeboard/read/${encodeURIComponent(evtCode || 'CF')}/${encodeURIComponent(pubId)}/101`,
            'POST',
            { ...(hdrs || CV_HEADER_PROFILES[0].headers), 'Z-Auth-Token': token },
            {},
            9000
        );
        if (!resp.ok) return null;
        return resp.data?.item || resp.data || null;
    } catch (e) {
        return null;
    }
}

function cvHttpBinaryGet(urlStr, headers = {}, timeoutMs = 18000, redirectsLeft = 5) {
    return new Promise((resolve, reject) => {
        let parsed;
        try { parsed = new URL(urlStr); } catch (e) { return reject(e); }
        const lib = parsed.protocol === 'http:' ? http : https;
        const reqHeaders = { ...headers, Accept: '*/*' };
        delete reqHeaders['Content-Type'];
        delete reqHeaders['Content-Length'];
        const req = lib.request({
            protocol: parsed.protocol,
            hostname: parsed.hostname,
            port: parsed.port || (parsed.protocol === 'http:' ? 80 : 443),
            path: parsed.pathname + parsed.search,
            method: 'GET',
            headers: reqHeaders,
            timeout: timeoutMs
        }, (res) => {
            const status = res.statusCode || 0;
            if ([301, 302, 303, 307, 308].includes(status) && res.headers.location && redirectsLeft > 0) {
                res.resume();
                let nextUrl = res.headers.location;
                try { nextUrl = new URL(nextUrl, urlStr).toString(); } catch (e) {}
                const nextParsed = (() => { try { return new URL(nextUrl); } catch (e) { return null; } })();
                const nextHeaders = { ...reqHeaders };
                if (nextParsed && nextParsed.hostname !== parsed.hostname) {
                    delete nextHeaders['Z-Auth-Token'];
                    delete nextHeaders['Z-Dev-ApiKey'];
                    delete nextHeaders['Z-Dev-Apikey'];
                }
                return cvHttpBinaryGet(nextUrl, nextHeaders, timeoutMs, redirectsLeft - 1).then(resolve, reject);
            }
            const chunks = [];
            res.on('data', c => chunks.push(c));
            res.on('end', () => {
                const rawBuf = Buffer.concat(chunks);
                const enc = String(res.headers['content-encoding'] || '').toLowerCase();
                const done = (buf) => resolve({
                    status,
                    ok: status >= 200 && status < 300,
                    headers: res.headers || {},
                    buffer: buf
                });
                if (enc === 'gzip') zlib.gunzip(rawBuf, (err, out) => done(err ? rawBuf : out));
                else if (enc === 'deflate') zlib.inflate(rawBuf, (err, out) => done(err ? rawBuf : out));
                else done(rawBuf);
            });
        });
        req.on('timeout', () => req.destroy(new Error('Timeout download allegato ClasseViva')));
        req.on('error', reject);
        req.end();
    });
}

function guessNoticeMime(fileName = '', headerCt = '', buf = null) {
    if (buf && buf.length >= 4 && buf.slice(0, 4).toString('ascii') === '%PDF') return 'application/pdf';
    const ct = String(headerCt || '').split(';')[0].trim().toLowerCase();
    if (ct && ct !== 'application/octet-stream' && !ct.includes('text/html') && !ct.includes('application/json')) return ct;
    const low = String(fileName || '').toLowerCase();
    if (low.endsWith('.pdf')) return 'application/pdf';
    if (low.endsWith('.png')) return 'image/png';
    if (low.endsWith('.jpg') || low.endsWith('.jpeg')) return 'image/jpeg';
    if (low.endsWith('.webp')) return 'image/webp';
    if (low.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    if (low.endsWith('.doc')) return 'application/msword';
    if (low.endsWith('.xlsx')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    if (low.endsWith('.txt')) return 'text/plain; charset=utf-8';
    return 'application/pdf';
}

function isInvalidAttachmentPayload(buf, contentType = '') {
    if (!buf || buf.length < 16) return true;
    const ct = String(contentType || '').toLowerCase();
    const head = buf.slice(0, 260).toString('utf8').trim().toLowerCase();
    if (ct.includes('text/html') || head.startsWith('<!doctype') || head.startsWith('<html')) return true;
    if (ct.includes('application/json') || (head.startsWith('{') && (head.includes('"error"') || head.includes('"status"')))) return true;
    return false;
}

async function cvDownloadNoticeAttachment(auth, evtCode, pubId, attachNum, fallbackName = '') {
    const base = getCvBaseUrl();
    const hdrs = { ...(auth.headers || CV_HEADER_PROFILES[0].headers), 'Z-Auth-Token': auth.token };
    // Spaggiari spesso richiede prima /noticeboard/read per sbloccare il download dell'allegato
    await cvFetchNoticeDetail(auth.token, auth.studentId, evtCode, pubId, auth.headers).catch(() => null);

    const candidates = [...new Set([Number(attachNum), 101, 1, 102, 2].filter(n => Number.isInteger(n) && n > 0))];
    let lastStatus = 0;
    for (const num of candidates) {
        const url = `${base}/students/${auth.studentId}/noticeboard/attach/${encodeURIComponent(evtCode || 'CF')}/${encodeURIComponent(pubId)}/${num}`;
        const dl = await cvHttpBinaryGet(url, hdrs, 18000);
        lastStatus = dl.status;
        if (dl.ok && !isInvalidAttachmentPayload(dl.buffer, dl.headers['content-type'])) {
            let fileName = fallbackName || `Circolare_${pubId}_all${num}.pdf`;
            const cd = String(dl.headers['content-disposition'] || '');
            const m = cd.match(/filename\*?=(?:UTF-8''|")?([^";\r\n]+)/i);
            if (m && m[1]) {
                try { fileName = decodeURIComponent(m[1].replace(/"/g, '').trim()); } catch (e) {}
            }
            const mimeType = guessNoticeMime(fileName, dl.headers['content-type'], dl.buffer);
            return { ok: true, buffer: dl.buffer, mimeType, fileName, usedAttachNum: num };
        }
    }
    return { ok: false, status: lastStatus };
}

function formatYmdCompact(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}${m}${day}`;
}

function calcMinutesBetween(outStr, inStr) {
    if (!outStr || !inStr || inStr === '--:--') return 0;
    const p1 = String(outStr).split(':').map(Number);
    const p2 = String(inStr).split(':').map(Number);
    if (p1.length < 2 || p2.length < 2 || p1.some(isNaN) || p2.some(isNaN)) return 0;
    let diff = (p2[0] * 60 + p2[1]) - (p1[0] * 60 + p1[1]);
    if (diff < 0) diff += 1440;
    return diff;
}

const ALLOWED_AGENDA_TYPES = new Set(['compito', 'verifica', 'orale', 'nota']);

// Classificatore intelligente a 4 categorie (verifica scritta, interrogazione/orale, compito/studio, nota/avviso)
function classifyAgendaHeuristic(description, subject = '', evtCode = '') {
    const raw = String(description || '').trim();
    const low = raw.toLowerCase();
    const code = String(evtCode || '').toUpperCase();

    // 1. Verifica ORALE / Interrogazione (priorità prima di "verifica" generica!)
    if (/(verifica\s+oral|prova\s+oral|interrogaz|colloquio\s+oral|esposizion[ei]\s+oral|recupero\s+oral|interrogat[oi])/i.test(low)) {
        return 'orale';
    }

    // 2. Verifica SCRITTA / Test / Compito in classe
    if (/(verifica\s+scritt|compito\s+in\s+classe|prova\s+scritt|prova\s+pratic|prova\s+strutturat|test\s+di|test\s+su|verifica\s+di|verifica\s+su|verifica\s+sul|verifica\s+di\s+recupero|esame\s|esercitazione\s+valutat|simulazione\s+d['’]esame|\bverifica\b)/i.test(low)) {
        // Escludi falsi positivi tipo "verifica delle firme" o "verifica presenza"
        if (!/(verifica\s+dell[ae]\s+firm|verifica\s+presenz|verifica\s+requisit)/i.test(low)) {
            return 'verifica';
        }
    }

    // 3. Avviso / Calendario / Evento scolastico (non compiti né verifiche)
    if (/(calendario|assemblea|sciopero|uscita\s+didattic|viaggio\s+d['’]istruz|orientamento|pcto|riunione|circolare|colloqui\s+genitor|consiglio\s+di\s+classe|progetto|incontro\s+con|conferenza|sportello|chiusura|vacanz|sospensione\s+delle\s+lezion|ingresso\s+posticipat|uscita\s+anticipat)/i.test(low)) {
        return 'nota';
    }

    // 4. Compito a casa / Studio / Esercizi / Pagine libro (o codice esplicito AGHW)
    if (code === 'AGHW' || /(pag\.|pagg\.|pagina|pagine|eserciz|studiare|studio\s|leggere|svolgere|risolvere|ripass|consegn|relazion|compit[oi]\b|scheda|capitol|appunt[oi]|tradurr|tema\s|problemi\s+n|n\.\s*\d|da\s+pag|convertitor|amplificator)/i.test(low)) {
        return 'compito';
    }

    // 5. Fallback pulito: se viene da AGNT senza indizi d'esame o studio, è un avviso/nota (MAI verifica di default!)
    if (code === 'AGNT') return 'nota';
    return 'compito';
}

// Classificatore AI reale opzionale (usa GEMINI_API_KEY o LLM_API_URL OpenAI-compatible se configurati su Vercel)
async function classifyAgendaWithOptionalAI(items) {
    // items = [{ idx, subject, description, evtCode }]
    const results = items.map(it => classifyAgendaHeuristic(it.description, it.subject, it.evtCode));
    const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
    const llmUrl = (process.env.LLM_API_URL || '').trim();
    if ((!geminiKey && !llmUrl) || items.length === 0) return results;

    try {
        const promptList = items.slice(0, 30).map((it, i) => `${i}: [${it.subject}] ${it.description}`).join('\n');
        const sysPrompt = 'Classifica ogni voce scolastica italiana in UNA sola etichetta esatta tra: verifica (solo verifiche scritte/test/compiti in classe), orale (interrogazioni o verifiche orali), compito (esercizi, pagine da studiare, relazioni, compiti a casa), nota (avvisi, calendari, assemblee, progetti, comunicazioni). Rispondi SOLO con un array JSON di stringhe nello stesso ordine, es: ["compito","orale","nota"].';

        let rawOut = '';
        if (geminiKey) {
            const model = (process.env.GEMINI_MODEL || 'gemini-2.0-flash').trim();
            const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    contents: [{ parts: [{ text: `${sysPrompt}\n\nVoci:\n${promptList}` }] }],
                    generationConfig: { temperature: 0 }
                })
            });
            const data = await resp.json().catch(() => ({}));
            rawOut = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        } else if (llmUrl) {
            const headers = { 'Content-Type': 'application/json' };
            if (process.env.LLM_API_KEY) headers['Authorization'] = `Bearer ${process.env.LLM_API_KEY.trim()}`;
            const resp = await fetch(llmUrl, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    model: (process.env.LLM_MODEL || 'local-model').trim(),
                    temperature: 0,
                    messages: [
                        { role: 'system', content: sysPrompt },
                        { role: 'user', content: promptList }
                    ]
                })
            });
            const data = await resp.json().catch(() => ({}));
            rawOut = data?.choices?.[0]?.message?.content || '';
        }

        const m = rawOut.match(/\[[\s\S]*\]/);
        if (m) {
            const parsed = JSON.parse(m[0]);
            if (Array.isArray(parsed)) {
                parsed.forEach((lbl, i) => {
                    const norm = String(lbl || '').trim().toLowerCase();
                    if (ALLOWED_AGENDA_TYPES.has(norm) && i < results.length) results[i] = norm;
                });
            }
        }
    } catch (e) {
        console.warn('[SmartCheck AI Classify] Fallback euristico:', e.message);
    }
    return results;
}

// Chiave condivisa con gli ESP32 (header x-device-key). Impostala nelle variabili d'ambiente di Vercel.
const DEVICE_KEY = process.env.DEVICE_KEY || '';
// Vercel gira in UTC: data e ora vanno sempre calcolate sul fuso di Roma
const romeDate = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
const romeTime = () => new Date().toLocaleTimeString('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit' });
const romeDateTime = () => `${romeDate()} ${romeTime()}`;
const ALLOWED_STATUSES = new Set(['presente', 'assente', 'bagno', 'ritardo_breve', 'ritardo', 'seconda_ora', 'uscita_anticipata', 'fuori_aula', 'uscita_casa']);

function getRomeClockInfo() {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Europe/Rome',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
    }).formatToParts(now);
    const map = {};
    parts.forEach(p => { map[p.type] = p.value; });
    const weekday = map.weekday || 'Mon';
    const hour = Number(map.hour === '24' ? 0 : (map.hour || 0));
    const minute = Number(map.minute || 0);
    const totalMin = hour * 60 + minute;
    const isWeekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].includes(weekday);
    const isSaturday = weekday === 'Sat';
    // Lun-Ven dalle 13:25 (805 min), Sabato dalle 12:35 (755 min) -> timbratura uscita a casa
    // Lun-Ven dalle 13:35 (815 min), Sabato dalle 12:45 (765 min) -> salvataggio automatico resoconto classe da ESP32
    const isAutoDismissal = (isWeekday && totalMin >= 805) || (isSaturday && totalMin >= 755);
    const isAutoArchiveTime = (isWeekday && totalMin >= 815) || (isSaturday && totalMin >= 765);
    return {
        date: romeDate(),
        time: romeTime(),
        weekday,
        hour,
        minute,
        totalMin,
        isAutoDismissal,
        isAutoArchiveTime,
        dismissalThreshold: isSaturday ? '12:35' : '13:25',
        archiveThreshold: isSaturday ? '12:45' : '13:35'
    };
}


function getClientIp(req) {
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim().slice(0, 64);
    return String(req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

function isDevice(req) {
    if (!DEVICE_KEY) return false;
    const provided = String(req.get('x-device-key') || '');
    const a = Buffer.from(provided, 'utf8');
    const b = Buffer.from(DEVICE_KEY, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
}

// Connessione a Turso tramite Variabili d'Ambiente protette su Vercel
const db = createClient({
    url: process.env.TURSO_DATABASE_URL,
    authToken: process.env.TURSO_AUTH_TOKEN
});

// Chiave per firma cookie di sessione (e retrocompatibilità hash legacy)
const SECRET = process.env.SESSION_SECRET || process.env.TURSO_AUTH_TOKEN || 'smartcheck-secret-key-2026';
if (process.env.NODE_ENV === 'production' && !process.env.SESSION_SECRET) {
    console.warn('[SmartCheck Security] SESSION_SECRET non impostato nelle variabili d\'ambiente.');
}

// ================= CRITTOGRAFIA PASSWORD (SCRYPT + SALT UNIVOCO) & SESSIONI =================
function legacyHashPassword(pwd) {
    return crypto.createHmac('sha256', SECRET).update(String(pwd)).digest('hex');
}

function hashPassword(pwd) {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(String(pwd), salt, 64).toString('hex');
    return `scrypt$${salt}$${derived}`;
}

function verifyPassword(pwd, storedHash) {
    if (!storedHash || typeof storedHash !== 'string') return false;
    try {
        if (storedHash.startsWith('scrypt$')) {
            const parts = storedHash.split('$');
            if (parts.length !== 3) return false;
            const [, salt, keyHex] = parts;
            const derived = crypto.scryptSync(String(pwd), salt, 64);
            const keyBuf = Buffer.from(keyHex, 'hex');
            if (derived.length !== keyBuf.length) return false;
            return crypto.timingSafeEqual(derived, keyBuf);
        }
        // Retrocompatibilità con hash HMAC-SHA256 esistenti prima del cambio password obbligatorio
        const legacyBuf = Buffer.from(legacyHashPassword(pwd), 'hex');
        const storedBuf = Buffer.from(storedHash, 'hex');
        if (legacyBuf.length !== storedBuf.length) return false;
        return crypto.timingSafeEqual(legacyBuf, storedBuf);
    } catch (e) {
        return false;
    }
}

function validateNewPassword(pwd, username = '') {
    const p = String(pwd || '');
    if (p.length < 8) return 'La password deve contenere almeno 8 caratteri';
    if (p.length > 72) return 'La password è troppo lunga (massimo 72 caratteri)';
    if (!/[a-zA-Z]/.test(p) || !/[0-9]/.test(p)) return 'La password deve includere almeno una lettera e un numero';
    const low = p.toLowerCase();
    const blocked = ['1234', '12345678', '123456789', 'password', 'password1', 'password123', 'admin', 'admin123', 'admin1234', 'smartcheck', 'qwerty12', 'scuola123'];
    if (blocked.includes(low)) return 'Scegli una password personale meno prevedibile';
    if (username && low === String(username).toLowerCase()) return 'La password non può coincidere con il nome utente';
    return null;
}

function validateUsername(uname) {
    const u = String(uname || '').trim().toLowerCase();
    if (u.length < 3 || u.length > 40) return 'Il nome utente deve avere tra 3 e 40 caratteri';
    if (!/^[a-z0-9._-]+$/.test(u)) return 'Il nome utente può contenere solo lettere, numeri, punti, trattini e underscore (senza spazi né @)';
    if (/^[._-]|[._-]$/.test(u) || /\.\./.test(u)) return 'Formato nome utente non valido';
    return null;
}

function generateTempPassword() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = crypto.randomBytes(6);
    let code = '';
    for (let i = 0; i < 6; i++) {
        code += alphabet[bytes[i] % alphabet.length];
    }
    return `SC-${code}`;
}

// ================= OTP RESET PASSWORD VIA EMAIL (ZERO DIPENDENZE ESTERNE) =================
const OTP_EXPIRY_MS = 10 * 60 * 1000;   // 10 minuti
const OTP_COOLDOWN_MS = 60 * 1000;      // 60 secondi tra invii
const OTP_MAX_ATTEMPTS = 5;

function generateOtpCode() {
    return String(crypto.randomInt(100000, 1000000));
}

function hashOtp(userId, otp) {
    return crypto.createHmac('sha256', SECRET).update(`otp:${userId}:${String(otp).trim()}`).digest('hex');
}

function verifyOtpHash(userId, otp, storedHex) {
    if (!storedHex || typeof storedHex !== 'string') return false;
    try {
        const expected = Buffer.from(hashOtp(userId, otp), 'hex');
        const stored = Buffer.from(storedHex, 'hex');
        if (expected.length !== stored.length) return false;
        return crypto.timingSafeEqual(expected, stored);
    } catch (e) {
        return false;
    }
}

function maskEmail(email) {
    const [local = '', domain = ''] = String(email || '').split('@');
    if (!local || !domain) return '***';
    const visLocal = local.length <= 2 ? local[0] : local.slice(0, 2);
    const dParts = domain.split('.');
    const dName = dParts[0] || '';
    const dTld = dParts.slice(1).join('.');
    const visDom = dName.length <= 2 ? dName[0] : dName.slice(0, 2);
    return `${visLocal}***@${visDom}***${dTld ? '.' + dTld : ''}`;
}

function parseFromHeader(rawFrom, fallbackName = 'SmartCheck OS') {
    const raw = String(rawFrom || '').trim();
    const m = raw.match(/^(.*)<([^>]+)>$/);
    if (m) {
        return {
            name: m[1].trim().replace(/^"|"$/g, '') || fallbackName,
            email: m[2].trim()
        };
    }
    return { name: fallbackName, email: raw };
}

function getAppBaseUrl(req) {
    const fromEnv = String(process.env.APP_URL || '').trim().replace(/\/+$/, '');
    if (fromEnv) return fromEnv;
    if (req && req.get && req.get('host')) {
        const proto = String(req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
        return `${proto}://${req.get('host')}`;
    }
    return 'https://smart-check-registro.vercel.app';
}

async function sendOtpEmail({ toEmail, toName, username, otp, resetUrl = '', isTest = false }) {
    const brevoKey = (process.env.BREVO_API_KEY || '').trim();
    const resendKey = (process.env.RESEND_API_KEY || '').trim();
    const fromName = (process.env.MAIL_FROM_NAME || 'SmartCheck OS').trim();
    const fromRaw = (process.env.MAIL_FROM || '').trim();

    if (!brevoKey && !resendKey) {
        const err = new Error('Servizio email Brevo non ancora configurato su Vercel (imposta BREVO_API_KEY e MAIL_FROM).');
        err.statusCode = 503;
        throw err;
    }

    const subject = isTest
        ? 'SmartCheck OS — Test Email Brevo riuscito!'
        : `SmartCheck OS — Ripristino password (${otp})`;

    const textContent = isTest
        ? [
            `Ciao ${toName || username},`,
            ``,
            `Questa è un'email di test inviata da SmartCheck OS tramite Brevo.`,
            `Il servizio di recupero password autonomo (OTP + Link Diretto) è attivo e funzionante!`
        ].join('\n')
        : [
            `Ciao ${toName || username},`,
            ``,
            `Hai richiesto il ripristino della password per l'account @${username} su SmartCheck OS.`,
            ``,
            resetUrl ? `LINK DIRETTO (1 clic):\n${resetUrl}\n` : '',
            `OPPURE inserisci il codice OTP monouso: ${otp}`,
            `Validità: 10 minuti (massimo ${OTP_MAX_ATTEMPTS} tentativi).`,
            ``,
            `Se non hai richiesto tu questa operazione, ignora questa email: la tua password attuale resterà invariata.`
        ].filter(Boolean).join('\n');

    const safeName = String(toName || username).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;' }[c]));
    const safeUser = String(username).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;' }[c]));
    const safeUrl = String(resetUrl || '').replace(/"/g, '&quot;');

    const otpDigitsHtml = String(otp || '').split('').map(d => `
        <td style="padding:0 3px;">
            <div style="width:40px;height:48px;line-height:48px;text-align:center;background:#111318;border:1px solid #2A303C;border-radius:10px;font-family:'Courier New',Consolas,monospace;font-size:24px;font-weight:800;color:#C8FF00;">${d}</div>
        </td>
    `).join('');

    const directBtnHtml = (!isTest && safeUrl) ? `
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px 0;">
            <tr>
                <td align="center">
                    <a href="${safeUrl}" style="display:block;width:100%;box-sizing:border-box;background:#C8FF00;color:#08090C;text-decoration:none;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;font-weight:800;font-size:13px;letter-spacing:0.08em;text-transform:uppercase;padding:15px 20px;border-radius:12px;text-align:center;">
                        REIMPOSTA PASSWORD ORA &rarr;
                    </a>
                </td>
            </tr>
            <tr>
                <td align="center" style="padding-top:8px;font-size:11px;line-height:1.4;color:#7B8496;">
                    Apre la schermata di ripristino con il codice già compilato
                </td>
            </tr>
        </table>
    ` : '';

    const otpBoxHtml = isTest ? `
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#0B0D11;border:1px solid #10E988;border-radius:14px;margin:0 0 20px 0;">
            <tr>
                <td align="center" style="padding:20px 16px;">
                    <div style="font-family:'Courier New',Consolas,monospace;font-size:18px;font-weight:800;color:#10E988;letter-spacing:0.08em;">BREVO CONNESSO &#10003;</div>
                    <div style="font-size:12px;color:#9AA3B2;margin-top:6px;line-height:1.5;">Il recupero password autonomo via OTP &amp; link diretto è attivo.</div>
                </td>
            </tr>
        </table>
    ` : `
        ${directBtnHtml}
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#0B0D11;border:1px solid #232833;border-radius:14px;margin:0 0 20px 0;">
            <tr>
                <td align="center" style="padding:18px 12px;">
                    <div style="font-family:'Courier New',Consolas,monospace;font-size:10px;letter-spacing:0.16em;text-transform:uppercase;color:#9AA3B2;font-weight:700;margin-bottom:12px;">OPPURE INSERISCI IL CODICE OTP</div>
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:0 auto;">
                        <tr>${otpDigitsHtml}</tr>
                    </table>
                    <div style="font-family:'Courier New',Consolas,monospace;font-size:11px;color:#7B8496;margin-top:12px;">Validità <strong style="color:#F4F6FA;">10 minuti</strong> &middot; Monouso</div>
                </td>
            </tr>
        </table>
    `;

    const htmlContent = `
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#08090C;padding:28px 12px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;">
            <tr>
                <td align="center">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:460px;background:#111318;border:1px solid #232833;border-top:3px solid #C8FF00;border-radius:18px;">
                        <tr>
                            <td style="padding:26px 24px 24px 24px;">
                                <div style="font-family:'Courier New',Consolas,monospace;font-size:10px;letter-spacing:0.18em;text-transform:uppercase;color:#C8FF00;font-weight:800;margin-bottom:8px;">SMARTCHECK FIELD.OS &middot; SICUREZZA</div>
                                <h2 style="margin:0 0 10px 0;font-size:21px;line-height:1.25;font-weight:800;color:#F4F6FA;">${isTest ? 'Test Configurazione Email' : 'Ripristina la tua Password'}</h2>
                                <p style="margin:0 0 20px 0;font-size:13.5px;line-height:1.55;color:#9AA3B2;">
                                    Ciao <strong style="color:#F4F6FA;">${safeName}</strong> (<span style="color:#00E5FF;">@${safeUser}</span>), ${isTest ? 'il ponte email Brevo funziona correttamente.' : 'usa il pulsante qui sotto oppure inserisci il codice OTP per impostare una nuova password:'}
                                </p>
                                ${otpBoxHtml}
                                <div style="border-top:1px solid #1E232D;padding-top:14px;font-size:11.5px;line-height:1.5;color:#5F6878;">
                                    Se non hai richiesto tu questa operazione, ignora questa email: la tua password attuale resta invariata.
                                </div>
                            </td>
                        </tr>
                    </table>
                </td>
            </tr>
        </table>
    `;

    if (brevoKey) {
        const sender = parseFromHeader(fromRaw, fromName);
        if (!sender.email) {
            const err = new Error('Variabile MAIL_FROM mancante su Vercel (inserisci l\'email mittente verificata su Brevo).');
            err.statusCode = 503;
            throw err;
        }
        const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
            method: 'POST',
            headers: {
                'api-key': brevoKey,
                'content-type': 'application/json',
                'accept': 'application/json'
            },
            body: JSON.stringify({
                sender: { name: sender.name, email: sender.email },
                to: [{ email: toEmail, name: toName || username }],
                subject,
                htmlContent,
                textContent
            })
        });
        if (!resp.ok) {
            const errBody = await resp.text().catch(() => '');
            let brevoMsg = '';
            try { brevoMsg = JSON.parse(errBody)?.message || ''; } catch (e) {}
            console.error('Errore invio Brevo:', resp.status, errBody);
            const err = new Error(`Brevo HTTP ${resp.status}${brevoMsg ? ': ' + brevoMsg : ' (verifica BREVO_API_KEY e mittente MAIL_FROM su Brevo)'}`);
            err.statusCode = 502;
            throw err;
        }
        return 'brevo';
    }

    // Fallback: Resend API
    const resendFrom = fromRaw || `${fromName} <onboarding@resend.dev>`;
    const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${resendKey}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            from: resendFrom,
            to: [toEmail],
            subject,
            html: htmlContent,
            text: textContent
        })
    });
    if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        console.error('Errore invio Resend:', resp.status, errBody);
        const err = new Error('Invio email non riuscito (verifica API key o dominio mittente su Resend).');
        err.statusCode = 502;
        throw err;
    }
    return 'resend';
}

const SESSION_TTL_MS = 7 * 24 * 3600 * 1000;
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_LOCK_MS = 15 * 60 * 1000;


// ================= 2FA TOTP (GOOGLE AUTHENTICATOR · RFC 6238 · ZERO DIPENDENZE) =================
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buf) {
    let bits = 0, value = 0, output = '';
    for (let i = 0; i < buf.length; i++) {
        value = (value << 8) | buf[i];
        bits += 8;
        while (bits >= 5) {
            output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
            bits -= 5;
        }
    }
    if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
    return output;
}

function base32Decode(str) {
    const clean = String(str || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
    let bits = 0, value = 0;
    const out = [];
    for (let i = 0; i < clean.length; i++) {
        const idx = BASE32_ALPHABET.indexOf(clean[i]);
        if (idx < 0) continue;
        value = (value << 5) | idx;
        bits += 5;
        if (bits >= 8) {
            out.push((value >>> (bits - 8)) & 255);
            bits -= 8;
        }
    }
    return Buffer.from(out);
}

function generateTotpSecret() {
    return base32Encode(crypto.randomBytes(20));
}

function computeTotpCode(secretBase32, timeStep) {
    const key = base32Decode(secretBase32);
    const msg = Buffer.alloc(8);
    const high = Math.floor(timeStep / 0x100000000);
    const low = timeStep >>> 0;
    msg.writeUInt32BE(high, 0);
    msg.writeUInt32BE(low, 4);
    const hmac = crypto.createHmac('sha1', key).update(msg).digest();
    const offset = hmac[hmac.length - 1] & 0x0f;
    const bin = ((hmac[offset] & 0x7f) << 24) | ((hmac[offset + 1] & 0xff) << 16) | ((hmac[offset + 2] & 0xff) << 8) | (hmac[offset + 3] & 0xff);
    return String(bin % 1000000).padStart(6, '0');
}

function verifyTotpCode(secretBase32, codeInput, windowSteps = 1) {
    const code = String(codeInput || '').replace(/\s+/g, '');
    if (!/^\d{6}$/.test(code) || !secretBase32) return false;
    const step = Math.floor(Date.now() / 30000);
    for (let w = -windowSteps; w <= windowSteps; w++) {
        const expected = computeTotpCode(secretBase32, step + w);
        try {
            if (crypto.timingSafeEqual(Buffer.from(code, 'utf8'), Buffer.from(expected, 'utf8'))) return true;
        } catch (e) {}
    }
    return false;
}

function signToken(userId, sessionVersion = 1) {
    const ver = Number(sessionVersion) || 1;
    const exp = Date.now() + SESSION_TTL_MS;
    const payload = `${userId}.${ver}.${exp}`;
    const sig = crypto.createHmac('sha256', SECRET).update(payload).digest('hex');
    return `${payload}.${sig}`;
}

function verifyToken(token) {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 4) return null;
    const [id, ver, exp, sig] = parts;
    if (!/^\d+$/.test(id) || !/^\d+$/.test(ver) || !/^\d+$/.test(exp) || !/^[0-9a-f]{64}$/i.test(sig)) return null;
    if (Date.now() > Number(exp)) return null;
    try {
        const expectedHex = crypto.createHmac('sha256', SECRET).update(`${id}.${ver}.${exp}`).digest('hex');
        const sigBuf = Buffer.from(sig, 'hex');
        const expBuf = Buffer.from(expectedHex, 'hex');
        if (sigBuf.length !== expBuf.length) return null;
        return crypto.timingSafeEqual(sigBuf, expBuf)
            ? { id: Number(id), ver: Number(ver) }
            : null;
    } catch (e) {
        return null;
    }
}

function setSessionCookie(res, userId, sessionVersion = 1) {
    res.cookie('sc_session', signToken(userId, sessionVersion), {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: SESSION_TTL_MS
    });
}

async function checkRateLimit(key) {
    const r = await db.execute({ sql: 'SELECT attempts, first_attempt_at, locked_until FROM auth_rate_limits WHERE key = ?', args: [key] });
    const row = r.rows[0];
    if (!row) return { blocked: false, retryAfter: 0 };
    const now = Date.now();
    if (Number(row.locked_until) > now) {
        return { blocked: true, retryAfter: Math.ceil((Number(row.locked_until) - now) / 1000) };
    }
    return { blocked: false, retryAfter: 0 };
}

async function recordRateFailure(key, maxAttempts = 8) {
    const now = Date.now();
    const r = await db.execute({ sql: 'SELECT attempts, first_attempt_at FROM auth_rate_limits WHERE key = ?', args: [key] });
    const row = r.rows[0];
    let attempts = 1;
    let firstAt = now;
    if (row && (now - Number(row.first_attempt_at)) < RATE_WINDOW_MS) {
        attempts = Number(row.attempts) + 1;
        firstAt = Number(row.first_attempt_at);
    }
    const lockedUntil = attempts >= maxAttempts ? now + RATE_LOCK_MS : 0;
    await db.execute({
        sql: `INSERT INTO auth_rate_limits (key, attempts, first_attempt_at, locked_until)
              VALUES (?, ?, ?, ?)
              ON CONFLICT(key) DO UPDATE SET
                  attempts = excluded.attempts,
                  first_attempt_at = excluded.first_attempt_at,
                  locked_until = excluded.locked_until`,
        args: [key, attempts, firstAt, lockedUntil]
    });
    return { locked: lockedUntil > 0, attempts };
}

async function clearRateLimit(key) {
    await db.execute({ sql: 'DELETE FROM auth_rate_limits WHERE key = ?', args: [key] });
}

async function logAudit(req, action, target = null, details = null, actor = null) {
    try {
        const u = actor || req?.user || null;
        await db.execute({
            sql: `INSERT INTO audit_log (created_at, actor_id, actor_username, actor_role, action, target, details, ip)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            args: [
                romeDateTime(),
                u?.id ?? null,
                u?.username ?? (isDevice(req) ? 'esp32-device' : 'anonimo'),
                u?.role ?? (isDevice(req) ? 'device' : 'guest'),
                action,
                target ? String(target).slice(0, 120) : null,
                details ? String(details).slice(0, 300) : null,
                req ? getClientIp(req) : null
            ]
        });
    } catch (e) {
        console.error('Errore audit_log:', e);
    }
}

// ================= INIZIALIZZAZIONE AUTOMATICA DB TURSO =================
let dbReady = false;

async function ensureDb() {
    if (dbReady) return;

    await db.batch([
        `CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            full_name TEXT NOT NULL,
            role TEXT NOT NULL,
            class_name TEXT DEFAULT '5AEE',
            desk_id TEXT,
            workbench_id TEXT DEFAULT 'lab_banco_01',
            must_change_password INTEGER NOT NULL DEFAULT 1,
            email TEXT,
            password_updated_at TEXT,
            session_version INTEGER NOT NULL DEFAULT 1,
            nfc_uid TEXT,
            archived INTEGER NOT NULL DEFAULT 0
        )`,
        `CREATE TABLE IF NOT EXISTS attendance (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            student_id INTEGER NOT NULL,
            class_name TEXT NOT NULL,
            date TEXT NOT NULL,
            status TEXT NOT NULL,
            time TEXT NOT NULL,
            UNIQUE(student_id, date)
        )`,
        `CREATE TABLE IF NOT EXISTS bathroom_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            student_id INTEGER NOT NULL,
            class_name TEXT NOT NULL,
            date TEXT NOT NULL,
            out_time TEXT NOT NULL,
            in_time TEXT
        )`,
        `CREATE TABLE IF NOT EXISTS bathroom_queue (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            student_id INTEGER NOT NULL,
            student_name TEXT NOT NULL,
            desk_id TEXT,
            class_name TEXT NOT NULL,
            booked_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS signatures (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            class_name TEXT NOT NULL,
            date TEXT NOT NULL,
            hour INTEGER NOT NULL,
            subject TEXT NOT NULL,
            topic TEXT NOT NULL,
            teacher TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS agenda (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            class_name TEXT NOT NULL,
            date TEXT NOT NULL,
            subject TEXT NOT NULL,
            type TEXT NOT NULL,
            description TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS grades (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            student_id INTEGER NOT NULL,
            class_name TEXT NOT NULL,
            subject TEXT NOT NULL,
            value TEXT NOT NULL,
            type TEXT NOT NULL,
            date TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS notes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            student_id INTEGER NOT NULL,
            class_name TEXT NOT NULL,
            text TEXT NOT NULL,
            type TEXT NOT NULL,
            date TEXT NOT NULL,
            teacher TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS lab_workbenches (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            lab_location TEXT NOT NULL,
            lab_id TEXT NOT NULL DEFAULT 'misure',
            station_type TEXT NOT NULL DEFAULT 'bench'
        )`,
        `CREATE TABLE IF NOT EXISTS lab_inventory (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            item_code TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            shelf_position TEXT NOT NULL,
            total_qty INTEGER NOT NULL,
            available_qty INTEGER NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS lab_loans (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            item_id INTEGER NOT NULL,
            unit_label TEXT NOT NULL,
            workbench_id TEXT NOT NULL,
            student_name TEXT NOT NULL,
            class_name TEXT NOT NULL,
            taken_at TEXT NOT NULL,
            returned_at TEXT,
            status TEXT DEFAULT 'out'
        )`,
        `CREATE TABLE IF NOT EXISTS esp_devices (
            device_code TEXT PRIMARY KEY,
            device_name TEXT NOT NULL,
            location TEXT NOT NULL,
            status TEXT DEFAULT 'online',
            battery_level INTEGER DEFAULT 95,
            battery_voltage REAL DEFAULT 4.12,
            rssi INTEGER DEFAULT -58,
            is_tampered INTEGER DEFAULT 0,
            fleet_id TEXT NOT NULL DEFAULT 'FLOTTA-AULE',
            device_type TEXT NOT NULL DEFAULT 'door_nfc',
            class_name TEXT DEFAULT '5AEE',
            ip_address TEXT,
            fw_version TEXT DEFAULT '1.0.0',
            last_seen INTEGER,
            uptime_sec INTEGER DEFAULT 0,
            free_heap INTEGER DEFAULT 0,
            pending_command TEXT,
            is_dummy INTEGER NOT NULL DEFAULT 0
        )`
    ], 'write');

    await db.batch([
        `CREATE TABLE IF NOT EXISTS phone_slots (
            class_name TEXT NOT NULL, date TEXT NOT NULL, slot INTEGER NOT NULL,
            present INTEGER NOT NULL DEFAULT 0, time TEXT,
            PRIMARY KEY (class_name, date, slot)
        )`,
        `CREATE TABLE IF NOT EXISTS scan_log (student_id INTEGER PRIMARY KEY, ts INTEGER NOT NULL)`,
        `CREATE TABLE IF NOT EXISTS password_resets (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            otp_hash TEXT NOT NULL,
            expires_at INTEGER NOT NULL,
            attempts INTEGER NOT NULL DEFAULT 0,
            used INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS auth_rate_limits (
            key TEXT PRIMARY KEY,
            attempts INTEGER NOT NULL DEFAULT 0,
            first_attempt_at INTEGER NOT NULL,
            locked_until INTEGER NOT NULL DEFAULT 0
        )`,
        `CREATE TABLE IF NOT EXISTS audit_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            created_at TEXT NOT NULL,
            actor_id INTEGER,
            actor_username TEXT,
            actor_role TEXT,
            action TEXT NOT NULL,
            target TEXT,
            details TEXT,
            ip TEXT
        )`,
        `CREATE TABLE IF NOT EXISTS lab_bench_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            student_id INTEGER NOT NULL,
            student_name TEXT NOT NULL,
            workbench_id TEXT,
            class_name TEXT NOT NULL,
            date TEXT NOT NULL,
            scanned_at TEXT NOT NULL,
            source TEXT NOT NULL DEFAULT 'manual'
        )`,
        `CREATE TABLE IF NOT EXISTS notices (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            class_name TEXT NOT NULL DEFAULT 'ALL',
            title TEXT NOT NULL,
            body TEXT NOT NULL,
            category TEXT DEFAULT 'Circolare',
            date TEXT NOT NULL,
            author TEXT DEFAULT 'Segreteria',
            source TEXT NOT NULL DEFAULT 'local',
            external_id TEXT
        )`,
        `CREATE TABLE IF NOT EXISTS notice_attachments (
            notice_id INTEGER NOT NULL,
            attach_num INTEGER NOT NULL,
            file_name TEXT NOT NULL,
            mime_type TEXT NOT NULL DEFAULT 'application/pdf',
            size_bytes INTEGER NOT NULL DEFAULT 0,
            data_base64 TEXT NOT NULL,
            created_at TEXT NOT NULL,
            PRIMARY KEY (notice_id, attach_num)
        )`,
        `CREATE TABLE IF NOT EXISTS academic_snapshots (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            created_at TEXT NOT NULL,
            from_year TEXT NOT NULL,
            to_year TEXT NOT NULL,
            payload_json TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS lab_tickets (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            target_type TEXT NOT NULL,
            target_id TEXT NOT NULL,
            target_name TEXT NOT NULL,
            class_name TEXT DEFAULT '5AEE',
            issue TEXT NOT NULL,
            severity TEXT NOT NULL DEFAULT 'medium',
            disable_unit INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'open',
            reported_by TEXT NOT NULL,
            created_at TEXT NOT NULL,
            resolved_at TEXT,
            resolved_by TEXT
        )`,
        `CREATE TABLE IF NOT EXISTS lab_bookings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            date TEXT NOT NULL,
            hour INTEGER NOT NULL,
            lab_name TEXT NOT NULL DEFAULT 'Lab. Elettronica e Sistemi',
            class_name TEXT NOT NULL,
            teacher TEXT NOT NULL,
            activity TEXT,
            created_at TEXT NOT NULL,
            UNIQUE(date, hour, lab_name)
        )`,
        `CREATE TABLE IF NOT EXISTS hardware_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            created_at TEXT NOT NULL,
            device_code TEXT NOT NULL,
            event_type TEXT NOT NULL,
            class_name TEXT,
            payload TEXT
        )`,
        `CREATE TABLE IF NOT EXISTS nfc_unknown_scans (
            nfc_uid TEXT PRIMARY KEY,
            device_code TEXT,
            class_name TEXT,
            last_seen_at TEXT NOT NULL,
            last_seen_ts INTEGER NOT NULL,
            scan_count INTEGER NOT NULL DEFAULT 1
        )`,
        `CREATE TABLE IF NOT EXISTS daily_summaries (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            student_id INTEGER NOT NULL,
            student_name TEXT NOT NULL,
            class_name TEXT NOT NULL,
            date TEXT NOT NULL,
            first_in TEXT,
            exit_time TEXT,
            final_status TEXT NOT NULL,
            bathroom_count INTEGER NOT NULL DEFAULT 0,
            bathroom_minutes INTEGER NOT NULL DEFAULT 0,
            notes_count INTEGER NOT NULL DEFAULT 0,
            summary_json TEXT,
            closed_at TEXT NOT NULL,
            UNIQUE(student_id, date)
        )`,
        `CREATE TABLE IF NOT EXISTS afternoon_sessions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            class_name TEXT NOT NULL,
            date TEXT NOT NULL,
            title TEXT NOT NULL,
            active INTEGER NOT NULL DEFAULT 1,
            opened_by TEXT NOT NULL,
            opened_at TEXT NOT NULL,
            closed_at TEXT
        )`,
        `CREATE TABLE IF NOT EXISTS afternoon_attendance (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id INTEGER NOT NULL,
            student_id INTEGER NOT NULL,
            student_name TEXT NOT NULL,
            class_name TEXT NOT NULL,
            date TEXT NOT NULL,
            entry_time TEXT NOT NULL,
            exit_time TEXT,
            room_type TEXT NOT NULL DEFAULT 'classe',
            room_label TEXT NOT NULL DEFAULT 'Aula',
            device_code TEXT,
            updated_ts INTEGER NOT NULL DEFAULT 0,
            UNIQUE(session_id, student_id)
        )`,
        `CREATE TABLE IF NOT EXISTS early_exit_requests (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            student_id INTEGER NOT NULL,
            student_name TEXT NOT NULL,
            class_name TEXT NOT NULL,
            date TEXT NOT NULL,
            requested_at TEXT NOT NULL,
            requested_ts INTEGER NOT NULL,
            reason TEXT,
            source TEXT NOT NULL DEFAULT 'web',
            status TEXT NOT NULL DEFAULT 'pending',
            decided_by TEXT,
            decided_at TEXT,
            decision_note TEXT,
            used_at TEXT
        )`,
        `CREATE TABLE IF NOT EXISTS courses (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            protocol_ref TEXT,
            description TEXT,
            default_room_type TEXT NOT NULL DEFAULT 'classe',
            active INTEGER NOT NULL DEFAULT 1,
            created_by TEXT NOT NULL,
            created_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS course_teachers (
            course_id INTEGER NOT NULL,
            teacher_id INTEGER NOT NULL,
            PRIMARY KEY (course_id, teacher_id)
        )`,
        `CREATE TABLE IF NOT EXISTS course_students (
            course_id INTEGER NOT NULL,
            student_id INTEGER NOT NULL,
            PRIMARY KEY (course_id, student_id)
        )`,
        `CREATE TABLE IF NOT EXISTS class_daily_reports (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            class_name TEXT NOT NULL,
            date TEXT NOT NULL,
            saved_at TEXT NOT NULL,
            saved_by TEXT NOT NULL,
            source TEXT NOT NULL DEFAULT 'auto_esp32',
            device_code TEXT,
            total_students INTEGER NOT NULL DEFAULT 0,
            present_count INTEGER NOT NULL DEFAULT 0,
            absent_count INTEGER NOT NULL DEFAULT 0,
            late_count INTEGER NOT NULL DEFAULT 0,
            early_exit_count INTEGER NOT NULL DEFAULT 0,
            bathroom_trips INTEGER NOT NULL DEFAULT 0,
            report_json TEXT NOT NULL,
            UNIQUE(class_name, date)
        )`,
        `CREATE TABLE IF NOT EXISTS password_reset_requests (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            username TEXT NOT NULL,
            full_name TEXT NOT NULL,
            role TEXT NOT NULL,
            class_name TEXT,
            note TEXT,
            status TEXT NOT NULL DEFAULT 'pending',
            requested_at TEXT NOT NULL,
            requested_ts INTEGER NOT NULL,
            handled_by TEXT,
            handled_at TEXT,
            ip TEXT
        )`,
        `CREATE TABLE IF NOT EXISTS chat_threads (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            channel_type TEXT NOT NULL,
            user_a INTEGER NOT NULL,
            user_b INTEGER NOT NULL,
            ai_monitored INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            last_message_at TEXT,
            last_message_ts INTEGER NOT NULL DEFAULT 0,
            last_message_preview TEXT,
            UNIQUE(user_a, user_b, channel_type)
        )`,
        `CREATE TABLE IF NOT EXISTS chat_messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            thread_id INTEGER NOT NULL,
            sender_id INTEGER NOT NULL,
            sender_name TEXT NOT NULL,
            sender_role TEXT NOT NULL,
            body TEXT NOT NULL,
            date TEXT NOT NULL,
            time TEXT NOT NULL,
            ts INTEGER NOT NULL,
            ai_flagged INTEGER NOT NULL DEFAULT 0,
            ai_category TEXT,
            ai_warning TEXT,
            read_by_other INTEGER NOT NULL DEFAULT 0
        )`,
        `CREATE TABLE IF NOT EXISTS chat_favorites (
            user_id INTEGER NOT NULL,
            peer_id INTEGER NOT NULL,
            created_at TEXT NOT NULL,
            PRIMARY KEY (user_id, peer_id)
        )`,
        `CREATE TABLE IF NOT EXISTS chat_daily_archives (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            date TEXT NOT NULL UNIQUE,
            saved_at TEXT NOT NULL,
            saved_by TEXT NOT NULL,
            source TEXT NOT NULL DEFAULT 'auto_esp32',
            total_threads INTEGER NOT NULL DEFAULT 0,
            total_messages INTEGER NOT NULL DEFAULT 0,
            flagged_count INTEGER NOT NULL DEFAULT 0,
            archive_json TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS ai_user_messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            model TEXT,
            date TEXT NOT NULL,
            time TEXT NOT NULL,
            ts INTEGER NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS timetable_versions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            version_label TEXT NOT NULL,
            effective_date TEXT NOT NULL,
            source TEXT NOT NULL DEFAULT 'manual',
            source_notice_id INTEGER,
            created_at TEXT NOT NULL,
            created_by TEXT NOT NULL,
            timetable_json TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS emergency_incidents (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            incident_type TEXT NOT NULL,
            class_name TEXT NOT NULL,
            source TEXT NOT NULL,
            triggered_at TEXT NOT NULL,
            triggered_ts INTEGER NOT NULL,
            resolved_at TEXT,
            status TEXT NOT NULL DEFAULT 'active',
            summary TEXT,
            present_total INTEGER DEFAULT 0,
            safe_count INTEGER DEFAULT 0,
            missing_json TEXT,
            declaration_json TEXT,
            declared_by TEXT
        )`,
        `CREATE TABLE IF NOT EXISTS substitutions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            date TEXT NOT NULL,
            day_key TEXT NOT NULL,
            hour INTEGER NOT NULL,
            class_name TEXT NOT NULL,
            absent_teacher_username TEXT,
            absent_teacher_name TEXT NOT NULL,
            substitute_teacher_username TEXT,
            substitute_teacher_name TEXT NOT NULL,
            subject TEXT,
            note TEXT,
            created_by TEXT NOT NULL,
            created_at TEXT NOT NULL,
            UNIQUE(date, hour, class_name)
        )`,
        `CREATE TABLE IF NOT EXISTS lab_experiences (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            class_name TEXT NOT NULL,
            lab_id TEXT NOT NULL DEFAULT 'misure',
            date TEXT NOT NULL,
            title TEXT NOT NULL,
            description TEXT,
            teacher TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'active',
            groups_json TEXT NOT NULL,
            created_at TEXT NOT NULL,
            closed_at TEXT
        )`
    ], 'write');

    // Migrazioni incrementali sicure su tabelle già esistenti
    try {
        await db.execute("ALTER TABLE attendance ADD COLUMN first_in TEXT");
        await db.execute("UPDATE attendance SET first_in = time WHERE first_in IS NULL AND status IN ('presente', 'ritardo', 'seconda_ora')");
    } catch (e) { /* colonna gia' presente */ }
    try { await db.execute("ALTER TABLE attendance ADD COLUMN exit_time TEXT"); } catch (e) {}
    try { await db.execute("ALTER TABLE attendance ADD COLUMN justified INTEGER NOT NULL DEFAULT 0"); } catch (e) {}
    try { await db.execute("ALTER TABLE attendance ADD COLUMN justification_note TEXT"); } catch (e) {}
    try { await db.execute("ALTER TABLE attendance ADD COLUMN justified_by TEXT"); } catch (e) {}
    try { await db.execute("ALTER TABLE attendance ADD COLUMN justified_at TEXT"); } catch (e) {}
    try { await db.execute("ALTER TABLE afternoon_sessions ADD COLUMN course_id INTEGER"); } catch (e) {}

    try { await db.execute("ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 1"); } catch (e) {}
    try { await db.execute("ALTER TABLE users ADD COLUMN email TEXT"); } catch (e) {}
    try { await db.execute("ALTER TABLE users ADD COLUMN password_updated_at TEXT"); } catch (e) {}
    try { await db.execute("ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 1"); } catch (e) {}
    try { await db.execute("ALTER TABLE users ADD COLUMN nfc_uid TEXT"); } catch (e) {}
    try { await db.execute("ALTER TABLE users ADD COLUMN archived INTEGER NOT NULL DEFAULT 0"); } catch (e) {}
    try { await db.execute("ALTER TABLE users ADD COLUMN can_remote_reboot INTEGER NOT NULL DEFAULT 0"); } catch (e) {}
    try { await db.execute("ALTER TABLE users ADD COLUMN totp_secret_enc TEXT"); } catch (e) {}
    try { await db.execute("ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0"); } catch (e) {}
    try { await db.execute("ALTER TABLE esp_devices ADD COLUMN fleet_id TEXT NOT NULL DEFAULT 'FLOTTA-AULE'"); } catch (e) {}
    try { await db.execute("ALTER TABLE esp_devices ADD COLUMN device_type TEXT NOT NULL DEFAULT 'door_nfc'"); } catch (e) {}
    try { await db.execute("ALTER TABLE esp_devices ADD COLUMN class_name TEXT DEFAULT '5AEE'"); } catch (e) {}
    try { await db.execute("ALTER TABLE esp_devices ADD COLUMN ip_address TEXT"); } catch (e) {}
    try { await db.execute("ALTER TABLE esp_devices ADD COLUMN fw_version TEXT DEFAULT '1.0.0'"); } catch (e) {}
    try { await db.execute("ALTER TABLE esp_devices ADD COLUMN last_seen INTEGER"); } catch (e) {}
    try { await db.execute("ALTER TABLE esp_devices ADD COLUMN uptime_sec INTEGER DEFAULT 0"); } catch (e) {}
    try { await db.execute("ALTER TABLE esp_devices ADD COLUMN free_heap INTEGER DEFAULT 0"); } catch (e) {}
    try { await db.execute("ALTER TABLE esp_devices ADD COLUMN pending_command TEXT"); } catch (e) {}
    try { await db.execute("ALTER TABLE esp_devices ADD COLUMN is_dummy INTEGER NOT NULL DEFAULT 0"); } catch (e) {}
    try { await db.execute("ALTER TABLE esp_devices ADD COLUMN chip_temp_c REAL"); } catch (e) {}
    try { await db.execute("ALTER TABLE esp_devices ADD COLUMN hall_value INTEGER"); } catch (e) {}
    try { await db.execute("ALTER TABLE esp_devices ADD COLUMN reset_reason TEXT"); } catch (e) {}
    try { await db.execute("ALTER TABLE esp_devices ADD COLUMN tamper_reason TEXT"); } catch (e) {}
    try { await db.execute("ALTER TABLE esp_devices ADD COLUMN telemetry_json TEXT"); } catch (e) {}
    try { await db.execute("ALTER TABLE notices ADD COLUMN cv_evt_code TEXT"); } catch (e) {}
    try { await db.execute("ALTER TABLE notices ADD COLUMN cv_pub_id TEXT"); } catch (e) {}
    try { await db.execute("ALTER TABLE notices ADD COLUMN attachments_json TEXT"); } catch (e) {}
    try { await db.execute("ALTER TABLE agenda ADD COLUMN source TEXT NOT NULL DEFAULT 'local'"); } catch (e) {}
    try { await db.execute("ALTER TABLE agenda ADD COLUMN external_id TEXT"); } catch (e) {}
    try { await db.execute("ALTER TABLE lab_inventory ADD COLUMN broken_qty INTEGER NOT NULL DEFAULT 0"); } catch (e) {}
    try { await db.execute("ALTER TABLE lab_inventory ADD COLUMN model TEXT"); } catch (e) {}
    try { await db.execute("ALTER TABLE lab_workbenches ADD COLUMN lab_id TEXT NOT NULL DEFAULT 'misure'"); } catch (e) {}
    try { await db.execute("ALTER TABLE lab_workbenches ADD COLUMN station_type TEXT NOT NULL DEFAULT 'bench'"); } catch (e) {}
    try {
        const wbMigr = ALL_LAB_STATIONS.map(([id, name, loc, labId, stType]) => ({
            sql: `INSERT INTO lab_workbenches (id, name, lab_location, lab_id, station_type)
                  VALUES (?, ?, ?, ?, ?)
                  ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    lab_location = excluded.lab_location,
                    lab_id = excluded.lab_id,
                    station_type = excluded.station_type`,
            args: [id, name, loc, labId, stType]
        }));
        wbMigr.push({
            sql: "UPDATE lab_workbenches SET lab_id = 'legacy' WHERE id IN ('lab_banco_06', 'lab_banco_07', 'lab_banco_08')",
            args: []
        });
        await db.batch(wbMigr, 'write');
    } catch (e) {}
    try {
        await db.execute("INSERT OR IGNORE INTO lab_inventory (item_code, name, model, shelf_position, total_qty, available_qty) VALUES ('OSC-01', 'Oscilloscopio Digitale', 'SIGLENT SDS1202X-E', 'Ripiano A0', 6, 6)");
        await db.execute("INSERT OR IGNORE INTO lab_inventory (item_code, name, model, shelf_position, total_qty, available_qty) VALUES ('CLAMP-01', 'Pinza Amperometrica', 'UNI-T UT202', 'Ripiano A1', 6, 6)");
        await db.execute("UPDATE lab_inventory SET model = 'UNI-T UT202' WHERE item_code = 'CLAMP-01' AND (model IS NULL OR model = '')");
        await db.execute("UPDATE lab_inventory SET model = 'UNI-T UT890C' WHERE item_code = 'DMM-01' AND (model IS NULL OR model = '')");
        await db.execute("UPDATE lab_inventory SET model = 'SIGLENT SDS1202X-E' WHERE item_code = 'OSC-01' AND (model IS NULL OR model = '')");
        await db.execute("UPDATE lab_inventory SET model = 'PP510 · 1X/10X 100MHz' WHERE item_code = 'OSC-PROBE' AND (model IS NULL OR model = '')");
        await db.execute("UPDATE lab_inventory SET model = 'ESP32-WROOM-32D DevKit' WHERE item_code = 'ESP32-KIT' AND (model IS NULL OR model = '')");
        await db.execute("UPDATE lab_inventory SET model = 'MB-102 · 830 Punti' WHERE item_code = 'BREAD-830' AND (model IS NULL OR model = '')");
        await db.execute("UPDATE lab_inventory SET model = 'Banana 4mm / Coccodrillo' WHERE item_code = 'PSU-CAV' AND (model IS NULL OR model = '')");
    } catch (e) {}
    try {
        const nc = await db.execute("SELECT COUNT(*) as c FROM notices");
        if (Number(nc.rows[0].c) === 0) {
            await db.execute({
                sql: "INSERT INTO notices (class_name, title, body, category, date, author, source) VALUES ('ALL', ?, ?, 'Circolare #42', ?, 'Direzione Laboratorio', 'local')",
                args: [
                    'Regolamento Utilizzo Strumentazione di Laboratorio',
                    'Tutti i componenti e gli strumenti prelevati dall\'armadio devono essere registrati sul Pannello Armadio e riposti entro 5 minuti dal termine della lezione.',
                    romeDate()
                ]
            });
        }
    } catch (e) {}
    try {
        // Rimuove automaticamente i vecchi nodi DEMO/simulati: restano solo gli ESP32 fisici reali
        await db.execute("DELETE FROM esp_devices WHERE is_dummy = 1 OR (device_code IN ('ESP32-5AEE-DOOR', 'ESP32-LAB-CAB', 'ESP32-WC-P1') AND last_seen IS NULL)");
    } catch (e) {}

    await db.execute("CREATE TABLE IF NOT EXISTS app_config (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    for (const [k, v] of Object.entries(SEED_CONFIG)) {
        await db.execute({ sql: "INSERT OR IGNORE INTO app_config (key, value) VALUES (?, ?)", args: [k, JSON.stringify(v)] });
    }

    const check = await db.execute('SELECT COUNT(*) as c FROM users');
    if (Number(check.rows[0].c) === 0) {
        const students5AEE = [
            ['agnitti.filippo', 'Agnitti Filippo'],
            ['calo.emiliano', 'Calò Emiliano'],
            ['camassa.stefano', 'Camassa Stefano'],
            ['carosa.pierpaolo', 'Carosa Pierpaolo'],
            ['chackari.abdula', 'Chackari Abdula'],
            ['cupi.ernest', 'Cupi Ernest'],
            ['dimichele.matteo', 'Di Michele Matteo'],
            ['esposito.lorenzo', 'Esposito Lorenzo'],
            ['galli.mattia', 'Galli Mattia'],
            ['garofalo.ivan', 'Garofalo Ivan'],
            ['iarossi.luca', 'Iarossi Luca'],
            ['methasa.kristian', 'Methasa Kristian'],
            ['mirandola.luigi', 'Mirandola Luigi'],
            ['navarroli.antonio', 'Navarroli Antonio'],
            ['pacchione.leonardo', 'Pacchione Leonardo'],
            ['palombizio.giuseppe', 'Palombizio Giuseppe'],
            ['pasqualone.federico', 'Pasqualone Federico'],
            ['pisone.lorenzo', 'Pisone Lorenzo'],
            ['raulli.mattia', 'Raulli Mattia'],
            ['recchione.biagio', 'Recchione Biagio'],
            ['spaczil.stefano', 'Spaczil Stefano'],
            ['tofano.alessio', 'Tofano Alessio'],
            ['tsikhanskyi.oleksandr', 'Tsikhanskyi Oleksandr']
        ];

        const seedQueries = [
            {
                sql: 'INSERT INTO users (username, password_hash, full_name, role, class_name, desk_id, workbench_id, must_change_password) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
                args: ['admin', hashPassword('admin'), 'Amministratore Sistema', 'admin', '5AEE', null, null]
            },
            {
                sql: 'INSERT INTO users (username, password_hash, full_name, role, class_name, desk_id, workbench_id, must_change_password) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
                args: ['petrilli.antonio', hashPassword('Antonio Petrilli'), 'Prof. Antonio Petrilli', 'docente', '5AEE', null, null]
            },
            {
                sql: 'INSERT INTO users (username, password_hash, full_name, role, class_name, desk_id, workbench_id, must_change_password) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
                args: ['mascio.fabio', hashPassword('Fabio Mascio'), 'Prof. Fabio Mascio', 'docente', '5AEE', null, null]
            },
            {
                sql: 'INSERT INTO users (username, password_hash, full_name, role, class_name, desk_id, workbench_id, must_change_password) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
                args: ['roselli.michele', hashPassword('Michele Roselli'), 'Prof. Michele Roselli', 'docente', '5AEE', null, null]
            }
        ];

        students5AEE.forEach(([uname, fname], idx) => {
            const deskId = `banco_${String(idx + 1).padStart(2, '0')}`;
            const benchId = `lab_banco_${String((idx % 5) + 1).padStart(2, '0')}`;
            seedQueries.push({
                sql: 'INSERT INTO users (username, password_hash, full_name, role, class_name, desk_id, workbench_id, must_change_password) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
                args: [uname, hashPassword('1234'), fname, 'studente', '5AEE', deskId, benchId]
            });
        });

        ALL_LAB_STATIONS.forEach(st => {
            seedQueries.push({
                sql: 'INSERT OR IGNORE INTO lab_workbenches (id, name, lab_location, lab_id, station_type) VALUES (?, ?, ?, ?, ?)',
                args: st
            });
        });

        const invItems = [
            ['DMM-01', 'Multimetro Digitale', 'Ripiano A1', 8, 8],
            ['OSC-PROBE', 'Sonda Oscilloscopio 100MHz', 'Ripiano A2', 12, 12],
            ['ESP32-KIT', 'Kit Sviluppo ESP32-WROOM', 'Cassetto B1', 10, 10],
            ['BREAD-830', 'Breadboard 830 Punti', 'Cassetto B2', 15, 15],
            ['PSU-CAV', 'Coppia Cavi Alimentatore DC', 'Ripiano C1', 16, 16]
        ];
        invItems.forEach(item => {
            seedQueries.push({
                sql: 'INSERT INTO lab_inventory (item_code, name, shelf_position, total_qty, available_qty) VALUES (?, ?, ?, ?, ?)',
                args: item
            });
        });

        await db.batch(seedQueries, 'write');
    }

    // Garantisce la presenza di un account Dirigente Scolastico pronto all'uso (se non esiste ancora)
    try {
        const dirCheck = await db.execute("SELECT id FROM users WHERE role = 'dirigente' AND COALESCE(archived, 0) = 0 LIMIT 1");
        if (dirCheck.rows.length === 0) {
            await db.execute({
                sql: "INSERT OR IGNORE INTO users (username, password_hash, full_name, role, class_name, desk_id, workbench_id, must_change_password, can_remote_reboot) VALUES (?, ?, ?, 'dirigente', '5AEE', NULL, NULL, 1, 1)",
                args: ['dirigente', hashPassword('dirigente'), 'Dirigente Scolastico']
            });
        }
    } catch (e) {}

    // Garantisce gli account Kiosk dedicati per i Laboratori (indipendenti da Admin, senza cambio password forzato)
    try {
        const kioskSeeds = [
            ['lab.elettronica', 'lab2026',     'Dipartimento di Elettronica (Laboratorio)'],
            ['kiosk.misure',    'misure2026',  'Kiosk Laboratorio Misure'],
            ['kiosk.sistemi',   'sistemi2026', 'Kiosk Laboratorio Sistemi'],
            ['kiosk.tpsee',     'tpsee2026',   'Kiosk Laboratorio TPSEE']
        ];
        for (const [kUser, kPwd, kName] of kioskSeeds) {
            const kChk = await db.execute({ sql: 'SELECT id FROM users WHERE LOWER(username) = ? LIMIT 1', args: [kUser] });
            if (kChk.rows.length === 0) {
                await db.execute({
                    sql: "INSERT OR IGNORE INTO users (username, password_hash, full_name, role, class_name, desk_id, workbench_id, must_change_password, can_remote_reboot) VALUES (?, ?, ?, 'kiosk', '5AEE', NULL, NULL, 0, 0)",
                    args: [kUser, hashPassword(kPwd), kName]
                });
            }
        }
    } catch (e) {}

    // Migrazione one-shot modello AI Bilanciato: gemini-3.8-flash -> gemini-4-helium
    try {
        const aiRow = (await db.execute("SELECT value FROM app_config WHERE key = 'ai_config'")).rows[0];
        if (aiRow?.value) {
            const parsedAi = JSON.parse(aiRow.value);
            if (!parsedAi.helium_migrated_v1) {
                if (!parsedAi.model_balanced || parsedAi.model_balanced === 'gemini-3.8-flash') {
                    parsedAi.model_balanced = 'gemini-4-helium';
                    parsedAi.model = 'gemini-4-helium';
                }
                parsedAi.helium_migrated_v1 = true;
                await db.execute({
                    sql: "UPDATE app_config SET value = ? WHERE key = 'ai_config'",
                    args: [JSON.stringify(parsedAi)]
                });
            }
        }
    } catch (e) {}

    // Migrazione one-shot: rinomina reparto AUTOMAZIONE & ROBOTICA -> AUTOMOTIVE & ROBOTICA su DB già esistenti
    try {
        const autoMig = (await db.execute("SELECT value FROM app_config WHERE key = 'classes_automotive_migrated_v1'")).rows[0];
        if (!autoMig) {
            const cRow = (await db.execute("SELECT value FROM app_config WHERE key = 'classes'")).rows[0];
            if (cRow?.value) {
                const updatedCls = String(cRow.value)
                    .replace(/AUTOMAZIONE & ROBOTICA/g, 'AUTOMOTIVE & ROBOTICA')
                    .replace(/"badge":\s*"Automazione"/g, '"badge":"Automotive"');
                await db.execute({ sql: "UPDATE app_config SET value = ? WHERE key = 'classes'", args: [updatedCls] });
            }
            const tRow = (await db.execute("SELECT value FROM app_config WHERE key = 'teacher_schedules'")).rows[0];
            if (tRow?.value) {
                const updatedT = String(tRow.value)
                    .replace(/"dept":\s*"ITP AUTOMAZIONE"/g, '"dept":"ITP AUTOMOTIVE / ROBOTICA"')
                    .replace(/"dept":\s*"AUTOMAZIONE"/g, '"dept":"AUTOMOTIVE / ROBOTICA"');
                await db.execute({ sql: "UPDATE app_config SET value = ? WHERE key = 'teacher_schedules'", args: [updatedT] });
            }
            await db.execute("INSERT INTO app_config (key, value) VALUES ('classes_automotive_migrated_v1', 'true') ON CONFLICT(key) DO UPDATE SET value = 'true'");
        }
    } catch (e) {}

    // Migrazione one-shot elenco classi 2026/2027 allineato 1:1 all'orario ufficiale (22 classi, inclusi 5AEE e 1AEE)
    try {
        const clsMig = (await db.execute("SELECT value FROM app_config WHERE key = 'classes_timetable_2026_migrated_v1'")).rows[0];
        if (!clsMig) {
            await db.execute({
                sql: "INSERT INTO app_config (key, value) VALUES ('classes', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                args: [JSON.stringify(SEED_CONFIG.classes)]
            });
            await db.execute({
                sql: "INSERT INTO app_config (key, value) VALUES ('classes_timetable_2026_migrated_v1', 'true') ON CONFLICT(key) DO UPDATE SET value = 'true'",
                args: []
            });
        }
    } catch (e) {}

    // Seed orario settimanale ufficiale (22 classi dal PDF) + prima copia di backup in timetable_versions
    try {
        const curTt = (await db.execute("SELECT value FROM app_config WHERE key = 'timetable_current'")).rows[0];
        if (!curTt) {
            await db.execute({
                sql: "INSERT OR IGNORE INTO app_config (key, value) VALUES ('timetable_current', ?)",
                args: [JSON.stringify(SEED_TIMETABLE)]
            });
        }
        const tvCnt = (await db.execute("SELECT COUNT(*) as c FROM timetable_versions")).rows[0];
        if (Number(tvCnt?.c || 0) === 0) {
            await db.execute({
                sql: "INSERT INTO timetable_versions (version_label, effective_date, source, source_notice_id, created_at, created_by, timetable_json) VALUES (?, ?, ?, NULL, ?, 'Sistema', ?)",
                args: [SEED_TIMETABLE.version_label, SEED_TIMETABLE.effective_date, SEED_TIMETABLE.source, romeDateTime(), JSON.stringify(SEED_TIMETABLE)]
            });
        }
    } catch (e) {}

    // Migrazione one-shot: aggiorna teacher_schedules con tutti i 60 Docenti+ITP (fix Roselli/Guadagnoli) e crea tutti gli account mancanti
    try {
        const tMig = (await db.execute("SELECT value FROM app_config WHERE key = 'teachers_full_2026_migrated_v3'")).rows[0];
        if (!tMig) {
            await db.execute({
                sql: "INSERT INTO app_config (key, value) VALUES ('teacher_schedules', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                args: [JSON.stringify(SEED_TEACHER_SCHEDULES)]
            });
            const accBatch = SEED_TEACHER_ACCOUNTS.map(([uname, fullName, mainCls, plainPwd]) => ({
                sql: `INSERT OR IGNORE INTO users (username, password_hash, full_name, role, class_name, desk_id, workbench_id, must_change_password, can_remote_reboot, archived)
                      VALUES (?, ?, ?, 'docente', ?, NULL, NULL, 1, 0, 0)`,
                args: [uname, hashPassword(plainPwd), fullName, mainCls || '5AEE']
            }));
            // Batch in chunks of 20 to stay well within Turso limits
            for (let i = 0; i < accBatch.length; i += 20) {
                await db.batch(accBatch.slice(i, i + 20), 'write');
            }
            await db.execute({
                sql: "INSERT INTO app_config (key, value) VALUES ('teachers_full_2026_migrated_v3', 'true') ON CONFLICT(key) DO UPDATE SET value = 'true'",
                args: []
            });
        } else {
            await db.execute({
                sql: "INSERT OR IGNORE INTO app_config (key, value) VALUES ('teacher_schedules', ?)",
                args: [JSON.stringify(SEED_TEACHER_SCHEDULES)]
            });
        }
    } catch (e) {
        console.error('[SmartCheck Teachers Migration]', e);
    }

    dbReady = true;
}

// 1) Inizializzazione DB sempre per prima (prima di qualsiasi controllo sessione)
app.use(async (req, res, next) => {
    try {
        await ensureDb();
        next();
    } catch (err) {
        console.error('Errore DB Turso:', err);
        res.status(500).json({ error: 'Errore di connessione al database' });
    }
});

const IMPERSONATE_TTL_MS = 2 * 3600 * 1000;

function signImpersonateToken(adminId, adminVer, targetId) {
    const exp = Date.now() + IMPERSONATE_TTL_MS;
    const payload = `imp.${adminId}.${adminVer}.${targetId}.${exp}`;
    const sig = crypto.createHmac('sha256', SECRET).update(payload).digest('hex');
    return `${payload}.${sig}`;
}

function verifyImpersonateToken(token) {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 6 || parts[0] !== 'imp') return null;
    const [, adminId, adminVer, targetId, exp, sig] = parts;
    if (!/^\d+$/.test(adminId) || !/^\d+$/.test(adminVer) || !/^\d+$/.test(targetId) || !/^\d+$/.test(exp) || !/^[0-9a-f]{64}$/i.test(sig)) return null;
    if (Date.now() > Number(exp)) return null;
    try {
        const expectedHex = crypto.createHmac('sha256', SECRET).update(`imp.${adminId}.${adminVer}.${targetId}.${exp}`).digest('hex');
        const sigBuf = Buffer.from(sig, 'hex');
        const expBuf = Buffer.from(expectedHex, 'hex');
        if (sigBuf.length !== expBuf.length) return null;
        return crypto.timingSafeEqual(sigBuf, expBuf)
            ? { adminId: Number(adminId), adminVer: Number(adminVer), targetId: Number(targetId) }
            : null;
    } catch (e) {
        return null;
    }
}

function setImpersonateCookie(res, adminId, adminVer, targetId) {
    res.cookie('sc_impersonate', signImpersonateToken(adminId, adminVer, targetId), {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: IMPERSONATE_TTL_MS
    });
}

async function fetchUserByIdFormatted(userId) {
    const r = await db.execute({
        sql: 'SELECT id, username, full_name as name, role, class_name, desk_id, workbench_id, must_change_password, email, session_version, COALESCE(can_remote_reboot, 0) as can_remote_reboot, COALESCE(archived, 0) as archived, COALESCE(totp_enabled, 0) as totp_enabled FROM users WHERE id = ?',
        args: [Number(userId)]
    });
    const row = r.rows[0];
    if (!row) return null;
    return {
        id: Number(row.id),
        username: row.username,
        name: row.name,
        role: row.role,
        class_name: row.class_name,
        desk_id: row.desk_id,
        workbench_id: row.workbench_id,
        email: row.email || null,
        session_version: Number(row.session_version || 1),
        can_remote_reboot: row.role === 'admin' || row.role === 'dirigente' || Number(row.can_remote_reboot) === 1,
        must_change_password: Number(row.must_change_password) === 1,
        archived: Number(row.archived) === 1,
        totp_enabled: Number(row.totp_enabled) === 1
    };
}

async function getRealSessionUser(req) {
    const parsed = verifyToken(req.cookies?.sc_session);
    if (!parsed) return null;
    const u = await fetchUserByIdFormatted(parsed.id);
    if (!u || u.session_version !== parsed.ver) return null;
    return u;
}

async function getSessionUser(req) {
    const real = await getRealSessionUser(req);
    if (!real) return null;
    if (real.role === 'admin' && req.cookies?.sc_impersonate) {
        const imp = verifyImpersonateToken(req.cookies.sc_impersonate);
        if (imp && imp.adminId === real.id && imp.adminVer === real.session_version && imp.targetId !== real.id) {
            const target = await fetchUserByIdFormatted(imp.targetId);
            if (target) {
                return {
                    ...target,
                    must_change_password: false, // In supporto Admin non bloccare sulla schermata 1° accesso
                    impersonated: true,
                    impersonator: { id: real.id, username: real.username, name: real.name }
                };
            }
        }
    }
    return { ...real, impersonated: false, impersonator: null };
}

async function requireStaff(req, res, next) {
    if (isDevice(req)) return next();
    const u = req.user || await getSessionUser(req);
    if (u && (u.role === 'admin' || (!u.must_change_password && ['dirigente', 'docente'].includes(u.role)))) return next();
    res.status(403).json({ error: 'Permessi docenti/dirigenza/admin richiesti' });
}

async function requireLabOperator(req, res, next) {
    if (isDevice(req)) return next();
    const u = req.user || await getSessionUser(req);
    if (u && (u.role === 'admin' || u.role === 'kiosk' || (!u.must_change_password && ['dirigente', 'docente'].includes(u.role)))) return next();
    res.status(403).json({ error: 'Permessi laboratorio o docenti richiesti' });
}

async function requireAdmin(req, res, next) {
    const u = req.user || await getSessionUser(req);
    if (u && u.role === 'admin') return next();
    res.status(403).json({ error: 'Permessi amministratore richiesti' });
}

async function requireAdminOrDirigente(req, res, next) {
    const u = req.user || await getSessionUser(req);
    if (u && (u.role === 'admin' || u.role === 'dirigente')) return next();
    res.status(403).json({ error: 'Permessi Dirigente o Amministratore richiesti' });
}

async function requireRemoteReboot(req, res, next) {
    const u = req.user || await getSessionUser(req);
    if (u && (u.role === 'admin' || u.role === 'dirigente' || (u.role === 'docente' && u.can_remote_reboot))) return next();
    res.status(403).json({ error: 'Non sei autorizzato al riavvio remoto dei dispositivi ESP32' });
}

// 2) Protezione globale delle API: sessione obbligatoria + blocco primo accesso (admin può saltare in fase di test)
app.use('/api', async (req, res, next) => {
    try {
        if (/^\/auth\//.test(req.path) || /^\/lab\/orbitvu\//.test(req.path) || ['/health', '/app/latest', '/admin/impersonate/stop', '/reader/scan', '/devices/heartbeat', '/devices/auto-archive-day', '/lab/bench-scan', '/hardware/event', '/classeviva/push', '/classeviva/cached-status', '/cron/classeviva'].includes(req.path) || isDevice(req)) return next();
        const u = await getSessionUser(req);
        if (!u) return res.status(401).json({ error: 'Sessione non attiva' });
        if (u.must_change_password && u.role !== 'admin' && u.role !== 'kiosk') {
            return res.status(403).json({
                error: 'Devi impostare la tua password personale al primo accesso',
                must_change_password: true
            });
        }
        req.user = u;
        next();
    } catch (e) { next(e); }
});

// ================= ROTTE AUTENTICAZIONE, PROFILO & GESTIONE PASSWORD =================
// Riconoscimento utente tramite username OPPURE email associata
app.post('/api/auth/verify', async (req, res) => {
    const ip = getClientIp(req);
    const verifyKey = `verify:${ip}`;
    const rl = await checkRateLimit(verifyKey);
    if (rl.blocked) {
        return res.status(429).json({
            error: `Troppi tentativi. Riprova tra ${Math.ceil(rl.retryAfter / 60)} minuti.`,
            retry_after: rl.retryAfter
        });
    }

    const identifier = String(req.body.username || req.body.identifier || '').trim().toLowerCase();
    if (!identifier) return res.status(400).json({ error: 'Inserisci nome utente o email' });
    const r = await db.execute({
        sql: `SELECT username, full_name, role
              FROM users
              WHERE COALESCE(archived, 0) = 0
                AND (LOWER(username) = ? OR (email IS NOT NULL AND email != '' AND LOWER(email) = ?))
              LIMIT 1`,
        args: [identifier, identifier]
    });
    if (r.rows.length === 0) {
        await recordRateFailure(verifyKey, 20);
        return res.status(404).json({ error: 'Utente o email non trovati' });
    }
    res.json({
        username: r.rows[0].username,
        full_name: r.rows[0].full_name,
        matched_by: identifier.includes('@') ? 'email' : 'username'
    });
});

app.post('/api/auth/login', async (req, res) => {
    const ip = getClientIp(req);
    const identifier = String(req.body.username || req.body.identifier || '').trim().toLowerCase();
    const password = String(req.body.password || '');

    const userKey = `login:${ip}:${identifier}`;
    const ipKey = `login_ip:${ip}`;
    const [rlUser, rlIp] = await Promise.all([checkRateLimit(userKey), checkRateLimit(ipKey)]);
    if (rlUser.blocked || rlIp.blocked) {
        const retry = Math.max(rlUser.retryAfter, rlIp.retryAfter);
        await logAudit(req, 'LOGIN_LOCKED', identifier, `Bloccato per ${retry}s`);
        return res.status(429).json({
            error: `Troppi tentativi falliti. Riprova tra ${Math.ceil(retry / 60)} minuti.`,
            retry_after: retry
        });
    }

    const r = await db.execute({
        sql: `SELECT id, username, password_hash, full_name as name, role, class_name, desk_id, workbench_id, must_change_password, email, session_version, COALESCE(can_remote_reboot, 0) as can_remote_reboot, COALESCE(totp_enabled, 0) as totp_enabled, totp_secret_enc
              FROM users
              WHERE COALESCE(archived, 0) = 0
                AND (LOWER(username) = ? OR (email IS NOT NULL AND email != '' AND LOWER(email) = ?))
              LIMIT 1`,
        args: [identifier, identifier]
    });
    const row = r.rows[0];
    if (!row || !verifyPassword(password, row.password_hash)) {
        const fail = await recordRateFailure(userKey, 8);
        await recordRateFailure(ipKey, 25);
        await logAudit(req, fail.locked ? 'LOGIN_LOCKED' : 'LOGIN_FAILED', identifier, `Tentativo #${fail.attempts}`);
        return res.status(401).json({
            error: fail.locked
                ? 'Troppi tentativi errati. Accesso temporaneamente bloccato per 15 minuti.'
                : 'Password non corretta'
        });
    }

    // Verifica 2FA TOTP (Google Authenticator) se abilitato su Admin / Dirigente
    const totpEnabled = Number(row.totp_enabled) === 1 && Boolean(row.totp_secret_enc);
    if (totpEnabled) {
        const totpCode = String(req.body.totp_code || '').trim();
        if (!totpCode) {
            return res.json({
                requires_2fa: true,
                username: row.username,
                full_name: row.name,
                message: 'Inserisci il codice a 6 cifre della tua app Authenticator'
            });
        }
        const plainSecret = decryptSecret(row.totp_secret_enc);
        if (!verifyTotpCode(plainSecret, totpCode, 1)) {
            await recordRateFailure(userKey, 8);
            await logAudit(req, 'LOGIN_2FA_FAILED', row.username, 'Codice 2FA TOTP non valido');
            return res.status(401).json({ error: 'Codice 2FA a 6 cifre non valido o scaduto', requires_2fa: true });
        }
    }

    await Promise.all([clearRateLimit(userKey), clearRateLimit(ipKey), clearRateLimit(`verify:${ip}`)]);

    const mustChange = Number(row.must_change_password) === 1;

    // Se l'account aveva già una password definitiva ma ancora in formato legacy, aggiorna silenziosamente a scrypt
    if (!mustChange && !String(row.password_hash).startsWith('scrypt$')) {
        await db.execute({
            sql: 'UPDATE users SET password_hash = ? WHERE id = ?',
            args: [hashPassword(password), row.id]
        });
    }

    const sessionVersion = Number(row.session_version || 1);
    const user = {
        id: Number(row.id),
        username: row.username,
        name: row.name,
        role: row.role,
        class_name: row.class_name,
        desk_id: row.desk_id,
        workbench_id: row.workbench_id,
        email: row.email || null,
        session_version: sessionVersion,
        can_remote_reboot: row.role === 'admin' || row.role === 'dirigente' || Number(row.can_remote_reboot) === 1,
        must_change_password: mustChange,
        totp_enabled: totpEnabled
    };

    setSessionCookie(res, user.id, sessionVersion);
    res.json({ user });
});

app.get('/api/auth/me', async (req, res) => {
    const user = await getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'Sessione non attiva' });
    res.json({ user });
});

// Impostazione password obbligatoria al primo accesso (o dopo reset amministratore; opzionale per admin in fase test)
app.post('/api/auth/first-password', async (req, res) => {
    const user = await getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'Sessione scaduta, rifai il login' });
    if (!user.must_change_password) {
        return res.status(400).json({ error: 'La password personale è già stata configurata' });
    }

    const newPass = String(req.body.new_password || '');
    const confirmPass = String(req.body.confirm_password || '');
    const email = String(req.body.email || '').trim().toLowerCase();

    if (newPass !== confirmPass) {
        return res.status(400).json({ error: 'Le due password non coincidono' });
    }
    const validationErr = validateNewPassword(newPass, user.username);
    if (validationErr) return res.status(400).json({ error: validationErr });

    if (email) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return res.status(400).json({ error: 'Indirizzo email non valido' });
        }
        const dupEmail = await db.execute({
            sql: 'SELECT id FROM users WHERE email IS NOT NULL AND LOWER(email) = ? AND id != ?',
            args: [email, user.id]
        });
        if (dupEmail.rows.length > 0) {
            return res.status(400).json({ error: 'Questa email è già associata a un altro account' });
        }
    }

    const newHash = hashPassword(newPass);
    const nextVersion = Number(user.session_version || 1) + 1;
    await db.execute({
        sql: `UPDATE users
              SET password_hash = ?,
                  must_change_password = 0,
                  email = COALESCE(NULLIF(?, ''), email),
                  password_updated_at = ?,
                  session_version = ?
              WHERE id = ?`,
        args: [newHash, email, romeDateTime(), nextVersion, user.id]
    });

    setSessionCookie(res, user.id, nextVersion);
    await logAudit(req, 'FIRST_PASSWORD_SET', user.username, 'Password iniziale configurata e vecchie sessioni revocate', user);
    res.json({
        ok: true,
        user: { ...user, email: email || user.email, must_change_password: false, session_version: nextVersion }
    });
});

// Modifica volontaria di nome utente e/o email associata (per accesso rapido via email)
app.post('/api/auth/profile', async (req, res) => {
    const user = await getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'Sessione non attiva' });
    if (user.must_change_password && user.role !== 'admin') {
        return res.status(403).json({ error: 'Imposta prima la tua password personale' });
    }

    const nextUsername = req.body.username !== undefined
        ? String(req.body.username || '').trim().toLowerCase()
        : user.username;
    const nextEmail = req.body.email !== undefined
        ? String(req.body.email || '').trim().toLowerCase()
        : (user.email || '');

    const userErr = validateUsername(nextUsername);
    if (userErr) return res.status(400).json({ error: userErr });

    const dupUser = await db.execute({
        sql: 'SELECT id FROM users WHERE LOWER(username) = ? AND id != ?',
        args: [nextUsername, user.id]
    });
    if (dupUser.rows.length > 0) {
        return res.status(400).json({ error: 'Questo nome utente è già in uso' });
    }

    if (nextEmail) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
            return res.status(400).json({ error: 'Indirizzo email non valido' });
        }
        const dupEmail = await db.execute({
            sql: 'SELECT id FROM users WHERE email IS NOT NULL AND LOWER(email) = ? AND id != ?',
            args: [nextEmail, user.id]
        });
        if (dupEmail.rows.length > 0) {
            return res.status(400).json({ error: 'Questa email è già associata a un altro account' });
        }
    }

    await db.execute({
        sql: 'UPDATE users SET username = ?, email = ? WHERE id = ?',
        args: [nextUsername, nextEmail || null, user.id]
    });

    const updated = await getSessionUser(req);
    res.json({ ok: true, user: updated });
});

// Cambio password volontario da utente autenticato
app.post('/api/auth/change-password', async (req, res) => {
    const user = await getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'Sessione non attiva' });

    const currentPass = String(req.body.current_password || '');
    const newPass = String(req.body.new_password || '');
    const confirmPass = String(req.body.confirm_password || '');
    const email = req.body.email !== undefined ? String(req.body.email || '').trim().toLowerCase() : null;

    const r = await db.execute({
        sql: 'SELECT password_hash FROM users WHERE id = ?',
        args: [user.id]
    });
    if (!r.rows[0] || !verifyPassword(currentPass, r.rows[0].password_hash)) {
        return res.status(401).json({ error: 'La password attuale non è corretta' });
    }

    if (newPass !== confirmPass) {
        return res.status(400).json({ error: 'Le nuove password non coincidono' });
    }
    if (newPass === currentPass) {
        return res.status(400).json({ error: 'La nuova password deve essere diversa da quella attuale' });
    }
    const validationErr = validateNewPassword(newPass, user.username);
    if (validationErr) return res.status(400).json({ error: validationErr });

    if (email) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return res.status(400).json({ error: 'Indirizzo email non valido' });
        }
        const dupEmail = await db.execute({
            sql: 'SELECT id FROM users WHERE email IS NOT NULL AND LOWER(email) = ? AND id != ?',
            args: [email, user.id]
        });
        if (dupEmail.rows.length > 0) {
            return res.status(400).json({ error: 'Questa email è già associata a un altro account' });
        }
    }

    const nextVersion = Number(user.session_version || 1) + 1;
    await db.execute({
        sql: `UPDATE users
              SET password_hash = ?,
                  must_change_password = 0,
                  email = COALESCE(NULLIF(?, ''), email),
                  password_updated_at = ?,
                  session_version = ?
              WHERE id = ?`,
        args: [hashPassword(newPass), email || '', romeDateTime(), nextVersion, user.id]
    });

    setSessionCookie(res, user.id, nextVersion);
    await logAudit(req, 'PASSWORD_CHANGED', user.username, 'Password aggiornata e altre sessioni revocate', user);
    res.json({
        ok: true,
        user: { ...user, email: email || user.email, must_change_password: false, session_version: nextVersion }
    });
});

// Richiesta codice OTP a scadenza (10 min) sull'email associata all'account
app.post('/api/auth/forgot/request', async (req, res) => {
    const ip = getClientIp(req);
    const rl = await checkRateLimit(`forgot_ip:${ip}`);
    if (rl.blocked) {
        return res.status(429).json({ error: `Troppi tentativi di recupero. Riprova tra ${Math.ceil(rl.retryAfter / 60)} minuti.` });
    }
    const identifier = String(req.body.identifier || req.body.username || '').trim().toLowerCase();
    if (!identifier) {
        return res.status(400).json({ error: 'Inserisci la tua email associata o il nome utente' });
    }

    const r = await db.execute({
        sql: `SELECT id, username, full_name, email
              FROM users
              WHERE LOWER(username) = ? OR (email IS NOT NULL AND email != '' AND LOWER(email) = ?)
              LIMIT 1`,
        args: [identifier, identifier]
    });
    const user = r.rows[0];
    if (!user) {
        await recordRateFailure(`forgot_ip:${ip}`, 12);
        return res.status(404).json({ error: 'Nessun account trovato con questo nome utente o email' });
    }
    if (!user.email || !String(user.email).trim()) {
        return res.status(400).json({
            error: 'Questo account non ha ancora un\'email associata. Chiedi il codice di reset temporaneo all\'amministratore.'
        });
    }

    const now = Date.now();
    const recent = await db.execute({
        sql: 'SELECT created_at FROM password_resets WHERE user_id = ? ORDER BY id DESC LIMIT 1',
        args: [user.id]
    });
    if (recent.rows[0]) {
        const elapsed = now - Number(recent.rows[0].created_at);
        if (elapsed < OTP_COOLDOWN_MS) {
            const waitSec = Math.ceil((OTP_COOLDOWN_MS - elapsed) / 1000);
            return res.status(429).json({
                error: `Hai già richiesto un codice di recente. Attendi ${waitSec} secondi prima di inviarne un altro.`,
                retry_after: waitSec
            });
        }
    }

    const otp = generateOtpCode();
    const resetUrl = `${getAppBaseUrl(req)}/?reset_user=${encodeURIComponent(user.username)}&reset_otp=${encodeURIComponent(otp)}`;
    try {
        await sendOtpEmail({
            toEmail: String(user.email).trim().toLowerCase(),
            toName: user.full_name,
            username: user.username,
            otp,
            resetUrl
        });
    } catch (e) {
        return res.status(e.statusCode || 502).json({ error: e.message || 'Errore invio email OTP' });
    }

    const otpHash = hashOtp(user.id, otp);
    await db.batch([
        { sql: 'UPDATE password_resets SET used = 1 WHERE user_id = ? AND used = 0', args: [user.id] },
        {
            sql: 'INSERT INTO password_resets (user_id, otp_hash, expires_at, attempts, used, created_at) VALUES (?, ?, ?, 0, 0, ?)',
            args: [user.id, otpHash, now + OTP_EXPIRY_MS, now]
        }
    ], 'write');

    res.json({
        ok: true,
        username: user.username,
        masked_email: maskEmail(user.email),
        expires_in_seconds: Math.floor(OTP_EXPIRY_MS / 1000),
        cooldown_seconds: Math.floor(OTP_COOLDOWN_MS / 1000)
    });
});

// Verifica codice OTP e salvataggio nuova password
app.post('/api/auth/forgot/confirm', async (req, res) => {
    const identifier = String(req.body.identifier || req.body.username || '').trim().toLowerCase();
    const otp = String(req.body.otp || '').replace(/\s+/g, '');
    const newPass = String(req.body.new_password || '');
    const confirmPass = String(req.body.confirm_password || '');

    if (!identifier) return res.status(400).json({ error: 'Account non specificato' });
    if (!/^\d{6}$/.test(otp)) return res.status(400).json({ error: 'Inserisci il codice OTP a 6 cifre' });
    if (newPass !== confirmPass) return res.status(400).json({ error: 'Le due password non coincidono' });

    const rUser = await db.execute({
        sql: `SELECT id, username, full_name
              FROM users
              WHERE LOWER(username) = ? OR (email IS NOT NULL AND email != '' AND LOWER(email) = ?)
              LIMIT 1`,
        args: [identifier, identifier]
    });
    const user = rUser.rows[0];
    if (!user) return res.status(404).json({ error: 'Account non trovato' });

    const validationErr = validateNewPassword(newPass, user.username);
    if (validationErr) return res.status(400).json({ error: validationErr });

    const rReset = await db.execute({
        sql: 'SELECT id, otp_hash, expires_at, attempts FROM password_resets WHERE user_id = ? AND used = 0 ORDER BY id DESC LIMIT 1',
        args: [user.id]
    });
    const resetRow = rReset.rows[0];
    if (!resetRow) {
        return res.status(400).json({ error: 'Nessun codice OTP attivo. Richiedi un nuovo codice.' });
    }

    const now = Date.now();
    if (now > Number(resetRow.expires_at)) {
        await db.execute({ sql: 'UPDATE password_resets SET used = 1 WHERE id = ?', args: [resetRow.id] });
        return res.status(400).json({ error: 'Codice OTP scaduto. Richiedi un nuovo codice.' });
    }

    if (Number(resetRow.attempts) >= OTP_MAX_ATTEMPTS) {
        await db.execute({ sql: 'UPDATE password_resets SET used = 1 WHERE id = ?', args: [resetRow.id] });
        return res.status(429).json({ error: 'Troppi tentativi errati. Richiedi un nuovo codice OTP.' });
    }

    if (!verifyOtpHash(user.id, otp, resetRow.otp_hash)) {
        const nextAttempts = Number(resetRow.attempts) + 1;
        const exhausted = nextAttempts >= OTP_MAX_ATTEMPTS;
        await db.execute({
            sql: 'UPDATE password_resets SET attempts = ?, used = ? WHERE id = ?',
            args: [nextAttempts, exhausted ? 1 : 0, resetRow.id]
        });
        const remaining = OTP_MAX_ATTEMPTS - nextAttempts;
        return res.status(400).json({
            error: exhausted
                ? 'Codice OTP bloccato per troppi tentativi errati. Richiedi un nuovo codice.'
                : `Codice OTP non valido (${remaining} ${remaining === 1 ? 'tentativo rimasto' : 'tentativi rimasti'}).`
        });
    }

    await db.batch([
        { sql: 'UPDATE password_resets SET used = 1 WHERE user_id = ? AND used = 0', args: [user.id] },
        {
            sql: 'UPDATE users SET password_hash = ?, must_change_password = 0, password_updated_at = ?, session_version = COALESCE(session_version, 1) + 1 WHERE id = ?',
            args: [hashPassword(newPass), romeDateTime(), user.id]
        }
    ], 'write');

    await logAudit(req, 'PASSWORD_RESET_OTP', user.username, 'Ripristino via OTP email completato e sessioni revocate');
    res.json({ ok: true, username: user.username });
});

// Richiesta reset password senza email: inviata in coda ad Admin e Dirigente dal Login
app.post('/api/auth/forgot/manual-request', async (req, res) => {
    const ip = getClientIp(req);
    const rlKey = `pwdreq:${ip}`;
    const rl = await checkRateLimit(rlKey);
    if (rl.blocked) {
        return res.status(429).json({ error: `Troppi invii. Riprova tra ${Math.ceil(rl.retryAfter / 60)} minuti.` });
    }

    const identifier = String(req.body.identifier || req.body.username || '').trim().toLowerCase();
    const note = String(req.body.note || '').trim().slice(0, 160) || null;
    if (!identifier) return res.status(400).json({ error: 'Inserisci il tuo nome utente o email' });

    const r = await db.execute({
        sql: `SELECT id, username, full_name, role, class_name
              FROM users
              WHERE COALESCE(archived, 0) = 0
                AND (LOWER(username) = ? OR (email IS NOT NULL AND email != '' AND LOWER(email) = ?))
              LIMIT 1`,
        args: [identifier, identifier]
    });
    const user = r.rows[0];
    if (!user) {
        await recordRateFailure(rlKey, 10);
        return res.status(404).json({ error: 'Account non trovato. Controlla il nome utente (es. cognome.nome).' });
    }

    const existing = (await db.execute({
        sql: "SELECT id FROM password_reset_requests WHERE user_id = ? AND status = 'pending' LIMIT 1",
        args: [Number(user.id)]
    })).rows[0];
    if (existing) {
        return res.json({
            ok: true,
            already_pending: true,
            username: user.username,
            message: "Hai già una richiesta di reset in coda: rivolgiti all'Amministratore o alla Dirigente per il codice temporaneo."
        });
    }

    await db.execute({
        sql: `INSERT INTO password_reset_requests (user_id, username, full_name, role, class_name, note, status, requested_at, requested_ts, ip)
              VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
        args: [Number(user.id), user.username, user.full_name, user.role, user.class_name || '', note, romeDateTime(), Date.now(), ip]
    });
    await logAudit(req, 'PASSWORD_RESET_REQUESTED', user.username, `Richiesta reset manuale dal login (${user.role})${note ? ': ' + note : ''}`);
    res.json({
        ok: true,
        username: user.username,
        full_name: user.full_name,
        message: "Richiesta inviata! L'Amministratore o la Dirigente genereranno il tuo codice temporaneo monouso."
    });
});

app.post('/api/auth/logout', (req, res) => {
    res.clearCookie('sc_session', { path: '/' });
    res.clearCookie('sc_impersonate', { path: '/' });
    res.json({ ok: true });
});

app.post('/api/auth/logout-all', async (req, res) => {
    const user = await getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'Sessione non attiva' });
    await db.execute({
        sql: 'UPDATE users SET session_version = COALESCE(session_version, 1) + 1 WHERE id = ?',
        args: [user.id]
    });
    res.clearCookie('sc_session', { path: '/' });
    await logAudit(req, 'LOGOUT_ALL', user.username, 'Tutte le sessioni attive revocate dall\'utente', user);
    res.json({ ok: true });
});

// ================= GESTIONE UTENTI, DIRIGENTE, PERMESSI RIAVVIO & RESET PASSWORD =================
app.get('/api/admin/users', requireAdminOrDirigente, async (req, res) => {
    const isAdmin = req.user.role === 'admin';
    const sql = isAdmin
        ? `SELECT id, username, full_name, role, class_name, desk_id, workbench_id, nfc_uid, COALESCE(archived, 0) as archived, COALESCE(can_remote_reboot, 0) as can_remote_reboot, must_change_password, email, password_updated_at
           FROM users
           ORDER BY COALESCE(archived, 0) ASC, CASE role WHEN 'admin' THEN 1 WHEN 'dirigente' THEN 2 WHEN 'docente' THEN 3 WHEN 'kiosk' THEN 4 ELSE 5 END, class_name ASC, full_name ASC`
        : `SELECT id, username, full_name, role, class_name, desk_id, workbench_id, nfc_uid, COALESCE(archived, 0) as archived, COALESCE(can_remote_reboot, 0) as can_remote_reboot, must_change_password, email, password_updated_at
           FROM users
           WHERE role != 'admin'
           ORDER BY COALESCE(archived, 0) ASC, CASE role WHEN 'dirigente' THEN 1 WHEN 'docente' THEN 2 WHEN 'kiosk' THEN 3 ELSE 4 END, class_name ASC, full_name ASC`;
    const r = await db.execute(sql);
    res.json({
        users: r.rows.map(u => ({
            ...u,
            id: Number(u.id),
            archived: Number(u.archived) === 1,
            can_remote_reboot: u.role === 'admin' || u.role === 'dirigente' || Number(u.can_remote_reboot) === 1,
            must_change_password: Number(u.must_change_password) === 1
        }))
    });
});

app.post('/api/admin/users', requireAdmin, async (req, res) => {
    const fullName = String(req.body.full_name || '').trim().slice(0, 80);
    const role = ['admin', 'dirigente', 'docente', 'kiosk', 'studente'].includes(req.body.role) ? req.body.role : 'docente';
    const className = String(req.body.class_name || '5AEE').trim().toUpperCase().slice(0, 16);
    const rawUsername = String(req.body.username || '').trim().toLowerCase() || slugUsername(fullName);
    const email = String(req.body.email || '').trim().toLowerCase() || null;
    const canReboot = role === 'admin' || role === 'dirigente' || (role === 'docente' && Boolean(req.body.can_remote_reboot));
    const tempPass = String(req.body.temp_password || '').trim() || generateTempPassword();

    if (!fullName || fullName.length < 2) return res.status(400).json({ error: 'Inserisci nome e cognome' });
    const uErr = validateUsername(rawUsername);
    if (uErr) return res.status(400).json({ error: uErr });

    const dup = await db.execute({ sql: 'SELECT id FROM users WHERE LOWER(username) = ?', args: [rawUsername] });
    if (dup.rows.length > 0) return res.status(409).json({ error: `Username @${rawUsername} già esistente` });

    const mustChg = role === 'kiosk' ? 0 : 1;
    const ins = await db.execute({
        sql: `INSERT INTO users (username, password_hash, full_name, role, class_name, desk_id, workbench_id, must_change_password, email, can_remote_reboot, archived)
              VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, 0)`,
        args: [rawUsername, hashPassword(tempPass), fullName, role, className, mustChg, email, canReboot ? 1 : 0]
    });
    await logAudit(req, 'ADMIN_USER_CREATED', rawUsername, `role=${role}, name=${fullName}, remote_reboot=${canReboot}`);
    res.json({
        ok: true,
        id: Number(ins.lastInsertRowid),
        username: rawUsername,
        full_name: fullName,
        role,
        temp_password: tempPass
    });
});

app.put('/api/admin/users/:id', requireAdmin, async (req, res) => {
    const targetId = Number(req.params.id);
    if (!targetId) return res.status(400).json({ error: 'ID utente non valido' });
    const cur = (await db.execute({ sql: 'SELECT * FROM users WHERE id = ?', args: [targetId] })).rows[0];
    if (!cur) return res.status(404).json({ error: 'Utente non trovato' });

    const fullName = req.body.full_name !== undefined ? String(req.body.full_name).trim() : cur.full_name;
    const role = (req.body.role !== undefined && ['admin', 'dirigente', 'docente', 'kiosk', 'studente'].includes(req.body.role)) ? req.body.role : cur.role;
    const className = req.body.class_name !== undefined ? String(req.body.class_name).trim() : cur.class_name;
    const deskId = req.body.desk_id !== undefined ? (String(req.body.desk_id || '').trim() || null) : cur.desk_id;
    const nfcUid = req.body.nfc_uid !== undefined ? (String(req.body.nfc_uid || '').trim().toUpperCase() || null) : (cur.nfc_uid || null);
    const emailVal = req.body.email !== undefined ? (String(req.body.email || '').trim().toLowerCase() || null) : (cur.email || null);
    const archived = req.body.archived !== undefined ? (req.body.archived ? 1 : 0) : Number(cur.archived || 0);
    const canReboot = req.body.can_remote_reboot !== undefined
        ? (req.body.can_remote_reboot ? 1 : 0)
        : (role === 'admin' || role === 'dirigente' ? 1 : Number(cur.can_remote_reboot || 0));

    if (nfcUid) {
        const dup = await db.execute({ sql: 'SELECT id, full_name FROM users WHERE UPPER(nfc_uid) = ? AND id != ?', args: [nfcUid, targetId] });
        if (dup.rows.length > 0) {
            return res.status(409).json({ error: `UID NFC già assegnato a ${dup.rows[0].full_name}` });
        }
    }

    if (emailVal) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailVal)) {
            return res.status(400).json({ error: 'Indirizzo email non valido' });
        }
        const dupEm = await db.execute({ sql: 'SELECT id, full_name FROM users WHERE email IS NOT NULL AND LOWER(email) = ? AND id != ?', args: [emailVal, targetId] });
        if (dupEm.rows.length > 0) {
            return res.status(409).json({ error: `Email già associata a ${dupEm.rows[0].full_name}` });
        }
    }

    await db.execute({
        sql: 'UPDATE users SET full_name = ?, role = ?, class_name = ?, desk_id = ?, nfc_uid = ?, email = ?, archived = ?, can_remote_reboot = ? WHERE id = ?',
        args: [fullName, role, className, deskId, nfcUid, emailVal, archived, canReboot, targetId]
    });
    await logAudit(req, 'ADMIN_USER_UPDATED', cur.username, `role=${role}, classe=${className}, reboot=${canReboot}, nfc=${nfcUid || '-'}`);
    res.json({ ok: true });
});

app.post('/api/admin/users/:id/remote-reboot', requireAdminOrDirigente, async (req, res) => {
    const targetId = Number(req.params.id);
    const cur = (await db.execute({ sql: 'SELECT id, username, full_name, role, COALESCE(can_remote_reboot, 0) as can_remote_reboot FROM users WHERE id = ?', args: [targetId] })).rows[0];
    if (!cur) return res.status(404).json({ error: 'Utente non trovato' });
    if (cur.role !== 'docente') {
        return res.status(400).json({ error: 'Il permesso individuale di riavvio remoto si imposta solo per i Docenti (Admin e Dirigente lo hanno già di default).' });
    }
    const nextVal = req.body.enabled !== undefined ? (req.body.enabled ? 1 : 0) : (Number(cur.can_remote_reboot) === 1 ? 0 : 1);
    await db.execute({ sql: 'UPDATE users SET can_remote_reboot = ? WHERE id = ?', args: [nextVal, targetId] });
    await logAudit(req, 'REMOTE_REBOOT_PERM_CHANGED', cur.username, `${cur.full_name}: riavvio remoto ${nextVal ? 'AUTORIZZATO' : 'REVOCATO'}`);
    res.json({ ok: true, can_remote_reboot: nextVal === 1 });
});

// ================= GESTIONE CLASSI, IMPORT STUDENTI & PASSAGGIO ANNO SCOLASTICO =================
async function getAppConfigJson(key, fallback) {
    const r = await db.execute({ sql: 'SELECT value FROM app_config WHERE key = ?', args: [key] });
    if (!r.rows[0]) return fallback;
    try { return JSON.parse(r.rows[0].value); } catch (e) { return fallback; }
}

async function setAppConfigJson(key, value) {
    await db.execute({
        sql: 'INSERT INTO app_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        args: [key, JSON.stringify(value)]
    });
}

async function bulkInsertStudents(className, studentsRaw, autoAssignDesks = false) {
    const lines = String(studentsRaw || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (lines.length === 0) return { created: 0, skipped: 0 };

    const layoutObj = await getAppConfigJson(`layout:${className}`, buildDefaultLayout(24));
    const orderedDesks = getOrderedDeskIdsFromLayout(layoutObj, 24);
    const occRes = await db.execute({
        sql: "SELECT desk_id FROM users WHERE role = 'studente' AND class_name = ? AND COALESCE(archived, 0) = 0 AND desk_id IS NOT NULL",
        args: [className]
    });
    const usedDesks = new Set(occRes.rows.map(r => r.desk_id));
    const freeDesks = orderedDesks.filter(d => !usedDesks.has(d));

    const existingUsers = await db.execute('SELECT LOWER(username) as u FROM users');
    const usedUsernames = new Set(existingUsers.rows.map(r => r.u));

    let created = 0, skipped = 0;
    const queries = [];
    for (const line of lines) {
        const parts = line.split(/[;,]/).map(p => p.trim());
        const fullName = parts[0];
        const nfcUid = parts[1] ? parts[1].toUpperCase() : null;
        if (!fullName || fullName.length < 2) { skipped++; continue; }

        let base = slugUsername(fullName);
        let uname = base;
        let suffix = 2;
        while (usedUsernames.has(uname)) { uname = `${base}${suffix++}`; }
        usedUsernames.add(uname);

        const deskId = (autoAssignDesks && freeDesks.length > 0) ? freeDesks.shift() : null;
        queries.push({
            sql: `INSERT INTO users (username, password_hash, full_name, role, class_name, desk_id, workbench_id, must_change_password, nfc_uid, archived)
                  VALUES (?, ?, ?, 'studente', ?, ?, NULL, 1, ?, 0)`,
            args: [uname, hashPassword('1234'), fullName, className, deskId, nfcUid]
        });
        created++;
    }
    if (queries.length > 0) await db.batch(queries, 'write');
    return { created, skipped };
}

app.post('/api/admin/classes', requireAdmin, async (req, res) => {
    const className = String(req.body.class_name || '').trim().toUpperCase();
    const deptName = String(req.body.dept || 'ELETTRONICA').trim().toUpperCase();
    const deskCount = Math.max(6, Math.min(30, Number(req.body.desk_count) || 24));
    const studentsRaw = String(req.body.students_raw || '');
    const autoAssignDesks = Boolean(req.body.auto_assign_desks);
    const enableAutoSeating = req.body.enable_auto_seating !== undefined ? Boolean(req.body.enable_auto_seating) : !autoAssignDesks;

    if (!className || className.length > 16) return res.status(400).json({ error: 'Nome classe non valido' });

    const depts = await getAppConfigJson('classes', SEED_CONFIG.classes);
    let deptObj = depts.find(d => d.dept.toUpperCase() === deptName);
    if (!deptObj) {
        deptObj = {
            dept: deptName,
            icon: String(req.body.icon || 'fa-graduation-cap'),
            badge: String(req.body.badge || 'Indirizzo'),
            accent: ['blue', 'amber', 'emerald', 'violet'].includes(req.body.accent) ? req.body.accent : 'blue',
            classes: []
        };
        depts.push(deptObj);
    }
    const alreadyExists = depts.some(d => d.classes.includes(className));
    if (!alreadyExists) {
        deptObj.classes.push(className);
        deptObj.classes.sort((a, b) => a.localeCompare(b, 'it', { numeric: true }));
        await setAppConfigJson('classes', depts);
    }

    const existingLayout = await getAppConfigJson(`layout:${className}`, null);
    if (!existingLayout) {
        await setAppConfigJson(`layout:${className}`, buildDefaultLayout(deskCount));
    }
    await setAppConfigJson(`seating_mode:${className}`, { enabled: enableAutoSeating });

    const imported = await bulkInsertStudents(className, studentsRaw, autoAssignDesks);
    await logAudit(req, 'CLASS_CREATED', className, `reparto=${deptName}, banchi=${deskCount}, studenti=${imported.created}, auto_seating=${enableAutoSeating}`);
    res.json({ ok: true, class_name: className, created_students: imported.created, already_existed: alreadyExists });
});

app.post('/api/admin/classes/:cls/students', requireAdmin, async (req, res) => {
    const cls = decodeURIComponent(req.params.cls);
    const imported = await bulkInsertStudents(cls, req.body.students_raw || '', Boolean(req.body.auto_assign_desks));
    await logAudit(req, 'STUDENTS_IMPORTED', cls, `aggiunti=${imported.created}`);
    res.json({ ok: true, ...imported });
});

app.delete('/api/admin/classes/:cls', requireAdmin, async (req, res) => {
    const cls = decodeURIComponent(req.params.cls);
    const depts = await getAppConfigJson('classes', SEED_CONFIG.classes);
    for (const d of depts) {
        d.classes = d.classes.filter(c => c !== cls);
    }
    await setAppConfigJson('classes', depts);
    await logAudit(req, 'CLASS_REMOVED', cls, 'Classe rimossa dall\'elenco attivo');
    res.json({ ok: true });
});

// Panoramica classi con conteggio alunni e banchi (per Console Admin -> CLASSI & ANNI)
app.get('/api/admin/classes/overview', requireAdmin, async (req, res) => {
    const depts = await getAppConfigJson('classes', SEED_CONFIG.classes);
    const [studCounts, cfgRows] = await Promise.all([
        db.execute("SELECT class_name, COUNT(*) as total, SUM(CASE WHEN desk_id IS NOT NULL THEN 1 ELSE 0 END) as seated FROM users WHERE role = 'studente' AND COALESCE(archived, 0) = 0 GROUP BY class_name"),
        db.execute("SELECT key, value FROM app_config WHERE key LIKE 'layout:%'")
    ]);
    const sMap = {};
    studCounts.rows.forEach(r => { sMap[r.class_name] = { total: Number(r.total || 0), seated: Number(r.seated || 0) }; });
    const lMap = {};
    cfgRows.rows.forEach(r => {
        try {
            const obj = JSON.parse(r.value);
            lMap[r.key.slice(7)] = getOrderedDeskIdsFromLayout(obj, 0).length;
        } catch (e) {}
    });

    const classes = [];
    for (const d of depts) {
        for (const c of (d.classes || [])) {
            const st = sMap[c] || { total: 0, seated: 0 };
            classes.push({
                dept: d.dept,
                class_name: c,
                student_count: st.total,
                seated_count: st.seated,
                desk_count: lMap[c] !== undefined ? lMap[c] : 24
            });
        }
    }
    res.json({ classes });
});

// Dettaglio completo classe per modale Gestione Autonoma Alunni & Banchi
app.get('/api/admin/classes/:cls/manage', requireAdmin, async (req, res) => {
    const cls = decodeURIComponent(req.params.cls);
    const [layoutObj, seatingCfg, studsRes] = await Promise.all([
        getAppConfigJson(`layout:${cls}`, buildDefaultLayout(24)),
        getAppConfigJson(`seating_mode:${cls}`, { enabled: false }),
        db.execute({
            sql: "SELECT id, username, full_name, desk_id, nfc_uid, must_change_password FROM users WHERE role = 'studente' AND class_name = ? AND COALESCE(archived, 0) = 0 ORDER BY full_name ASC",
            args: [cls]
        })
    ]);
    const orderedDesks = getOrderedDeskIdsFromLayout(layoutObj, 24);
    res.json({
        class_name: cls,
        layout: layoutObj,
        desk_ids: orderedDesks,
        seating_auto: Boolean(seatingCfg?.enabled),
        students: studsRes.rows.map(u => ({
            ...u,
            id: Number(u.id),
            must_change_password: Number(u.must_change_password) === 1
        }))
    });
});

// Salvataggio layout banchi personalizzato (aggiunta/rimozione banchi per ala o rigenerazione N banchi)
app.put('/api/admin/classes/:cls/layout', requireAdmin, async (req, res) => {
    const cls = decodeURIComponent(req.params.cls);
    let layout = req.body.layout;
    if (!layout && req.body.desk_count) {
        layout = buildDefaultLayout(Number(req.body.desk_count));
    }
    if (!layout || !Array.isArray(layout.wings)) {
        return res.status(400).json({ error: 'Struttura layout non valida' });
    }
    // Sanitizza i numeri dei banchi
    const cleanWings = layout.wings.slice(0, 3).map((w, idx) => ({
        name: String(w.name || ['ALA SINISTRA', 'FILA CENTRALE', 'ALA DESTRA'][idx]).trim().toUpperCase(),
        rows: (Array.isArray(w.rows) ? w.rows : [])
            .map(r => (Array.isArray(r) ? r.slice(0, 2).map(c => (c === null ? null : Number(c))).filter(c => c === null || (Number.isInteger(c) && c >= 1 && c <= 60)) : []))
            .filter(r => r.some(c => typeof c === 'number'))
    }));
    const finalLayout = { wings: cleanWings };
    await setAppConfigJson(`layout:${cls}`, finalLayout);

    // Libera eventuali studenti seduti su banchi che sono stati rimossi
    const validDesks = new Set(getOrderedDeskIdsFromLayout(finalLayout, 0));
    const seated = await db.execute({
        sql: "SELECT id, desk_id FROM users WHERE role = 'studente' AND class_name = ? AND desk_id IS NOT NULL AND COALESCE(archived, 0) = 0",
        args: [cls]
    });
    const clearQueries = [];
    for (const s of seated.rows) {
        if (!validDesks.has(s.desk_id)) {
            clearQueries.push({ sql: 'UPDATE users SET desk_id = NULL WHERE id = ?', args: [s.id] });
        }
    }
    if (clearQueries.length > 0) await db.batch(clearQueries, 'write');

    await logAudit(req, 'CLASS_LAYOUT_UPDATED', cls, `banchi=${validDesks.size}, liberati=${clearQueries.length}`);
    res.json({ ok: true, desk_count: validDesks.size, desk_ids: [...validDesks], layout: finalLayout });
});

// Aggiunta singolo studente rapido in una classe (supporta desk_id specifico, 'AUTO' primo banco libero, o null)
app.post('/api/admin/classes/:cls/student', requireAdmin, async (req, res) => {
    const cls = decodeURIComponent(req.params.cls);
    const fullName = String(req.body.full_name || '').trim();
    const nfcUid = req.body.nfc_uid ? String(req.body.nfc_uid).trim().toUpperCase() : null;
    let deskId = req.body.desk_id ? String(req.body.desk_id).trim() : null;
    if (!fullName || fullName.length < 2) return res.status(400).json({ error: 'Inserisci Cognome e Nome dello studente' });

    if (nfcUid) {
        const dupNfc = await db.execute({ sql: 'SELECT id, full_name FROM users WHERE UPPER(nfc_uid) = ?', args: [nfcUid] });
        if (dupNfc.rows.length > 0) {
            return res.status(409).json({ error: `UID NFC già assegnato a ${dupNfc.rows[0].full_name}` });
        }
    }

    if (deskId === 'AUTO') {
        const layoutObj = await getAppConfigJson(`layout:${cls}`, buildDefaultLayout(24));
        const orderedDesks = getOrderedDeskIdsFromLayout(layoutObj, 24);
        const occRes = await db.execute({
            sql: "SELECT desk_id FROM users WHERE role = 'studente' AND class_name = ? AND COALESCE(archived, 0) = 0 AND desk_id IS NOT NULL",
            args: [cls]
        });
        const usedDesks = new Set(occRes.rows.map(r => r.desk_id));
        deskId = orderedDesks.find(d => !usedDesks.has(d)) || null;
    }

    const existingUsers = await db.execute('SELECT LOWER(username) as u FROM users');
    const used = new Set(existingUsers.rows.map(r => r.u));
    const base = slugUsername(fullName);
    let uname = base, suffix = 2;
    while (used.has(uname)) uname = `${base}${suffix++}`;

    if (deskId) {
        await db.execute({
            sql: "UPDATE users SET desk_id = NULL WHERE role = 'studente' AND class_name = ? AND desk_id = ? AND COALESCE(archived, 0) = 0",
            args: [cls, deskId]
        });
    }
    const ins = await db.execute({
        sql: `INSERT INTO users (username, password_hash, full_name, role, class_name, desk_id, workbench_id, must_change_password, nfc_uid, archived)
              VALUES (?, ?, ?, 'studente', ?, ?, NULL, 1, ?, 0)`,
        args: [uname, hashPassword('1234'), fullName, cls, deskId, nfcUid]
    });
    const newId = Number(ins.lastInsertRowid || 0);
    await logAudit(req, 'STUDENT_ADDED', cls, `${fullName} (@${uname})${deskId ? ' -> ' + deskId : ''}`);
    res.json({
        ok: true,
        username: uname,
        desk_id: deskId,
        student: {
            id: newId,
            username: uname,
            full_name: fullName,
            desk_id: deskId,
            nfc_uid: nfcUid,
            must_change_password: true
        }
    });
});

app.delete('/api/admin/users/:id', requireAdmin, async (req, res) => {
    const targetId = Number(req.params.id);
    if (!targetId) return res.status(400).json({ error: 'ID utente non valido' });
    const cur = (await db.execute({ sql: 'SELECT id, username, full_name, role FROM users WHERE id = ?', args: [targetId] })).rows[0];
    if (!cur) return res.status(404).json({ error: 'Utente non trovato' });
    if (cur.role === 'admin') return res.status(403).json({ error: 'Non puoi eliminare un account amministratore' });

    if (req.query.hard === '1') {
        await db.execute({ sql: 'DELETE FROM users WHERE id = ?', args: [targetId] });
        await logAudit(req, 'ADMIN_USER_DELETED', cur.username, `Eliminato definitivamente (${cur.full_name})`);
    } else {
        await db.execute({ sql: 'UPDATE users SET archived = 1, desk_id = NULL, workbench_id = NULL WHERE id = ?', args: [targetId] });
        await logAudit(req, 'ADMIN_USER_ARCHIVED', cur.username, `Rimosso dalla classe attiva (${cur.full_name})`);
    }
    res.json({ ok: true });
});

app.get('/api/admin/academic-year/preview', requireAdmin, async (req, res) => {
    const currentYear = await getAppConfigJson('school_year', '2026/2027');
    const ym = String(currentYear).match(/^(\d{4})\/(\d{4})$/);
    const suggestedNext = ym ? `${Number(ym[1]) + 1}/${Number(ym[2]) + 1}` : '2027/2028';

    const r = await db.execute(`
        SELECT id, username, full_name, class_name, desk_id
        FROM users
        WHERE role = 'studente' AND COALESCE(archived, 0) = 0
        ORDER BY class_name ASC, full_name ASC
    `);
    const plan = r.rows.map(u => {
        const calc = computeNextClassName(u.class_name);
        return {
            id: Number(u.id),
            username: u.username,
            full_name: u.full_name,
            from_class: u.class_name,
            to_class: calc.graduated ? null : calc.next,
            graduated: calc.graduated
        };
    });
    const snap = (await db.execute('SELECT id, created_at, from_year, to_year FROM academic_snapshots ORDER BY id DESC LIMIT 1')).rows[0] || null;
    res.json({
        current_year: currentYear,
        suggested_next_year: suggestedNext,
        total_active: plan.length,
        to_promote: plan.filter(p => !p.graduated).length,
        to_graduate: plan.filter(p => p.graduated).length,
        students: plan,
        last_snapshot: snap ? { id: Number(snap.id), created_at: snap.created_at, from_year: snap.from_year, to_year: snap.to_year } : null
    });
});

app.post('/api/admin/academic-year/rollover', requireAdmin, async (req, res) => {
    const currentYear = await getAppConfigJson('school_year', '2026/2027');
    const nextYear = String(req.body.next_year || '').trim();
    if (!/^\d{4}\/\d{4}$/.test(nextYear)) {
        return res.status(400).json({ error: 'Formato anno scolastico non valido (es. 2027/2028)' });
    }
    const repeatSet = new Set((req.body.repeat_ids || []).map(Number));
    const clearDesks = req.body.clear_desks !== false;
    const enableAutoSeating = req.body.enable_auto_seating !== false;

    const r = await db.execute(`
        SELECT id, class_name, desk_id, workbench_id, COALESCE(archived, 0) as archived FROM users
        WHERE role = 'studente'
    `);
    const depts = await getAppConfigJson('classes', SEED_CONFIG.classes);

    // Salva snapshot completo PRIMA di applicare il rollover (permette rollback 1-click)
    const seatingRows = (await db.execute("SELECT key, value FROM app_config WHERE key LIKE 'seating_mode:%'")).rows;
    const snapshotPayload = {
        school_year: currentYear,
        classes: depts,
        seating_modes: seatingRows.map(x => ({ key: x.key, value: x.value })),
        students: r.rows.map(u => ({
            id: Number(u.id),
            class_name: u.class_name,
            desk_id: u.desk_id,
            workbench_id: u.workbench_id,
            archived: Number(u.archived || 0)
        }))
    };
    await db.execute({
        sql: 'INSERT INTO academic_snapshots (created_at, from_year, to_year, payload_json) VALUES (?, ?, ?, ?)',
        args: [romeDateTime(), currentYear, nextYear, JSON.stringify(snapshotPayload)]
    });

    const activeRows = r.rows.filter(u => Number(u.archived || 0) === 0);
    const findDeptForClass = cls => depts.find(d => d.classes.includes(cls)) || depts[0];

    const queries = [];
    const touchedClasses = new Set();
    let promoted = 0, graduated = 0, repeated = 0;

    for (const row of activeRows) {
        const id = Number(row.id);
        const fromCls = row.class_name;
        if (repeatSet.has(id)) {
            repeated++;
            touchedClasses.add(fromCls);
            if (clearDesks) {
                queries.push({ sql: 'UPDATE users SET desk_id = NULL, workbench_id = NULL WHERE id = ?', args: [id] });
            }
            continue;
        }
        const calc = computeNextClassName(fromCls);
        if (calc.graduated) {
            graduated++;
            queries.push({
                sql: 'UPDATE users SET archived = 1, class_name = ?, desk_id = NULL, workbench_id = NULL WHERE id = ?',
                args: [`DIPLOMATI ${currentYear}`, id]
            });
        } else {
            promoted++;
            const targetCls = calc.next;
            touchedClasses.add(targetCls);
            const existsInConfig = depts.some(d => d.classes.includes(targetCls));
            if (!existsInConfig) {
                const parentDept = findDeptForClass(fromCls);
                if (parentDept) {
                    parentDept.classes.push(targetCls);
                    parentDept.classes.sort((a, b) => a.localeCompare(b, 'it', { numeric: true }));
                }
            }
            if (clearDesks) {
                queries.push({ sql: 'UPDATE users SET class_name = ?, desk_id = NULL, workbench_id = NULL WHERE id = ?', args: [targetCls, id] });
            } else {
                queries.push({ sql: 'UPDATE users SET class_name = ? WHERE id = ?', args: [targetCls, id] });
            }
        }
    }

    if (queries.length > 0) await db.batch(queries, 'write');
    await setAppConfigJson('classes', depts);
    await setAppConfigJson('school_year', nextYear);

    for (const cls of touchedClasses) {
        const lay = await getAppConfigJson(`layout:${cls}`, null);
        if (!lay) await setAppConfigJson(`layout:${cls}`, buildDefaultLayout(24));
        if (enableAutoSeating) await setAppConfigJson(`seating_mode:${cls}`, { enabled: true });
    }

    await logAudit(req, 'ACADEMIC_YEAR_ROLLOVER', `${currentYear} -> ${nextYear}`, `promossi=${promoted}, diplomati=${graduated}, ripetenti=${repeated}, reset_banchi=${clearDesks}`);
    res.json({ ok: true, from_year: currentYear, next_year: nextYear, promoted, graduated, repeated });
});

app.post('/api/admin/academic-year/rollback', requireAdmin, async (req, res) => {
    const snap = (await db.execute('SELECT * FROM academic_snapshots ORDER BY id DESC LIMIT 1')).rows[0];
    if (!snap) return res.status(404).json({ error: 'Nessuno snapshot disponibile per il ripristino' });

    const data = JSON.parse(snap.payload_json);
    const queries = [];
    for (const s of (data.students || [])) {
        queries.push({
            sql: 'UPDATE users SET class_name = ?, desk_id = ?, workbench_id = ?, archived = ? WHERE id = ?',
            args: [s.class_name, s.desk_id ?? null, s.workbench_id ?? null, Number(s.archived || 0), Number(s.id)]
        });
    }
    if (queries.length > 0) await db.batch(queries, 'write');
    if (data.classes) await setAppConfigJson('classes', data.classes);
    if (data.school_year) await setAppConfigJson('school_year', data.school_year);
    for (const sm of (data.seating_modes || [])) {
        await db.execute({
            sql: 'INSERT INTO app_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
            args: [sm.key, sm.value]
        });
    }
    await db.execute({ sql: 'DELETE FROM academic_snapshots WHERE id = ?', args: [snap.id] });
    await logAudit(req, 'ACADEMIC_YEAR_ROLLBACK', `${snap.to_year} -> ${snap.from_year}`, `Ripristinati ${(data.students || []).length} studenti dallo snapshot #${snap.id}`);
    res.json({ ok: true, restored_year: data.school_year, students_restored: (data.students || []).length });
});

app.post('/api/admin/users/:id/reset-password', requireAdminOrDirigente, async (req, res) => {
    const targetId = Number(req.params.id);
    if (!targetId) return res.status(400).json({ error: 'ID utente non valido' });

    const r = await db.execute({
        sql: 'SELECT id, username, full_name, role FROM users WHERE id = ?',
        args: [targetId]
    });
    const target = r.rows[0];
    if (!target) return res.status(404).json({ error: 'Utente non trovato' });
    if (req.user.role === 'dirigente' && target.role === 'admin') {
        return res.status(403).json({ error: 'Solo un Amministratore può resettare un account Admin' });
    }

    const customTemp = String(req.body.custom_password || '').trim();
    if (customTemp && customTemp.length < 4) {
        return res.status(400).json({ error: 'La password temporanea personalizzata deve avere almeno 4 caratteri' });
    }
    const tempPassword = customTemp || generateTempPassword();
    await db.batch([
        {
            sql: 'UPDATE users SET password_hash = ?, must_change_password = 1, password_updated_at = NULL, session_version = COALESCE(session_version, 1) + 1 WHERE id = ?',
            args: [hashPassword(tempPassword), targetId]
        },
        {
            sql: "UPDATE password_reset_requests SET status = 'completed', handled_by = ?, handled_at = ? WHERE user_id = ? AND status = 'pending'",
            args: [req.user.name, romeDateTime(), targetId]
        }
    ], 'write');

    await logAudit(req, 'ADMIN_PASSWORD_RESET', target.username, `Reset password da ${req.user.role} (${req.user.name}) su ${target.full_name}`);
    res.json({
        ok: true,
        id: Number(target.id),
        username: target.username,
        full_name: target.full_name,
        temp_password: tempPassword
    });
});

app.get('/api/admin/password-reset-requests', requireAdminOrDirigente, async (req, res) => {
    const isAdmin = req.user.role === 'admin';
    const sql = isAdmin
        ? "SELECT * FROM password_reset_requests ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, id DESC LIMIT 40"
        : "SELECT * FROM password_reset_requests WHERE role != 'admin' ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, id DESC LIMIT 40";
    const r = await db.execute(sql);
    const requests = r.rows.map(x => ({ ...x, id: Number(x.id), user_id: Number(x.user_id) }));
    res.json({
        requests,
        pendingCount: requests.filter(x => x.status === 'pending').length
    });
});

app.post('/api/admin/password-reset-requests/:id/approve', requireAdminOrDirigente, async (req, res) => {
    const reqId = Number(req.params.id || 0);
    const row = (await db.execute({ sql: 'SELECT * FROM password_reset_requests WHERE id = ?', args: [reqId] })).rows[0];
    if (!row) return res.status(404).json({ error: 'Richiesta non trovata' });
    if (req.user.role === 'dirigente' && row.role === 'admin') {
        return res.status(403).json({ error: 'Solo Admin può approvare reset su account Admin' });
    }

    const customTemp = String(req.body.custom_password || '').trim();
    const tempPassword = (customTemp && customTemp.length >= 4) ? customTemp : generateTempPassword();
    await db.batch([
        {
            sql: 'UPDATE users SET password_hash = ?, must_change_password = 1, password_updated_at = NULL, session_version = COALESCE(session_version, 1) + 1 WHERE id = ?',
            args: [hashPassword(tempPassword), Number(row.user_id)]
        },
        {
            sql: "UPDATE password_reset_requests SET status = 'completed', handled_by = ?, handled_at = ? WHERE id = ?",
            args: [req.user.name, romeDateTime(), reqId]
        }
    ], 'write');
    await logAudit(req, 'PASSWORD_RESET_REQ_APPROVED', row.username, `Codice temporaneo generato da ${req.user.name}`);
    res.json({ ok: true, username: row.username, full_name: row.full_name, temp_password: tempPassword });
});

app.post('/api/admin/password-reset-requests/:id/reject', requireAdminOrDirigente, async (req, res) => {
    const reqId = Number(req.params.id || 0);
    const row = (await db.execute({ sql: 'SELECT * FROM password_reset_requests WHERE id = ?', args: [reqId] })).rows[0];
    if (!row) return res.status(404).json({ error: 'Richiesta non trovata' });
    await db.execute({
        sql: "UPDATE password_reset_requests SET status = 'rejected', handled_by = ?, handled_at = ? WHERE id = ?",
        args: [req.user.name, romeDateTime(), reqId]
    });
    await logAudit(req, 'PASSWORD_RESET_REQ_REJECTED', row.username, `Richiesta respinta da ${req.user.name}`);
    res.json({ ok: true });
});

// ================= GESTIONE COMPLETA TAG NFC & PAIRING REMOTO (ZERO PULSANTI) =================
function normalizeNfcUid(raw) {
    return String(raw || '').trim().toUpperCase().replace(/[^0-9A-F]/g, '');
}

async function getActiveNfcPairing() {
    const p = await getAppConfigJson('nfc_pairing', null);
    if (!p || !p.active) return null;
    if (p.expires_at && Date.now() > Number(p.expires_at)) {
        const expired = { ...p, active: false };
        await setAppConfigJson('nfc_pairing', expired);
        return null;
    }
    return p;
}

async function recordUnknownNfcScan(uidUpper, deviceCode, className) {
    if (!uidUpper) return;
    await db.execute({
        sql: `INSERT INTO nfc_unknown_scans (nfc_uid, device_code, class_name, last_seen_at, last_seen_ts, scan_count)
              VALUES (?, ?, ?, ?, ?, 1)
              ON CONFLICT(nfc_uid) DO UPDATE SET
                device_code = excluded.device_code,
                class_name = excluded.class_name,
                last_seen_at = excluded.last_seen_at,
                last_seen_ts = excluded.last_seen_ts,
                scan_count = nfc_unknown_scans.scan_count + 1`,
        args: [uidUpper, deviceCode || 'ESP32', className || '5AEE', romeDateTime(), Date.now()]
    });
}

async function tryHandlePairingScan(req, uidUpper, deviceCode, className) {
    if (!uidUpper) return null;
    const pairing = await getActiveNfcPairing();
    if (!pairing || !pairing.user_id) return null;
    if (pairing.device_code && deviceCode && String(pairing.device_code).toUpperCase() !== String(deviceCode).toUpperCase()) {
        return null;
    }

    const target = (await db.execute({
        sql: 'SELECT id, username, full_name, role, class_name FROM users WHERE id = ? AND COALESCE(archived, 0) = 0',
        args: [Number(pairing.user_id)]
    })).rows[0];
    if (!target) {
        await setAppConfigJson('nfc_pairing', { ...pairing, active: false });
        return null;
    }

    // Anti-doppio passaggio sulla stessa tessera appena associata nello stesso secondo (evita che in sequenza assegni lo stesso tag a 2 alunni)
    if (pairing.last_paired && pairing.last_paired.uid === uidUpper && (Date.now() - Number(pairing.last_paired.ts || 0)) < 4500) {
        return {
            status: 200,
            body: { ok: true, ignored: 'duplicate_pair', paired: true, nfc_uid: uidUpper, student: pairing.last_paired.full_name }
        };
    }

    const dup = (await db.execute({
        sql: 'SELECT id, full_name, class_name FROM users WHERE UPPER(nfc_uid) = ? AND id != ? AND COALESCE(archived, 0) = 0',
        args: [uidUpper, target.id]
    })).rows[0];

    if (dup && !pairing.overwrite) {
        return {
            status: 409,
            body: {
                error: `Tag ${uidUpper} già associato a ${dup.full_name} (${dup.class_name || '-'})`,
                already_assigned_to: dup.full_name,
                nfc_uid: uidUpper
            }
        };
    }
    if (dup && pairing.overwrite) {
        await db.execute({ sql: 'UPDATE users SET nfc_uid = NULL WHERE id = ?', args: [dup.id] });
    }

    await db.batch([
        { sql: 'UPDATE users SET nfc_uid = ? WHERE id = ?', args: [uidUpper, target.id] },
        { sql: 'DELETE FROM nfc_unknown_scans WHERE UPPER(nfc_uid) = ?', args: [uidUpper] }
    ], 'write');

    await logAudit(req, 'NFC_TAG_PAIRED', target.username, `UID ${uidUpper} associato via lettore ${deviceCode || 'ESP32'} a ${target.full_name}`);

    const lastPaired = {
        uid: uidUpper,
        user_id: Number(target.id),
        full_name: target.full_name,
        class_name: target.class_name,
        at: romeTime(),
        ts: Date.now()
    };

    let nextTarget = null;
    if (pairing.auto_next) {
        const clsFilter = pairing.class_name || target.class_name || '';
        const nextRes = clsFilter
            ? await db.execute({
                sql: "SELECT id, full_name, class_name FROM users WHERE role = 'studente' AND class_name = ? AND COALESCE(archived, 0) = 0 AND (nfc_uid IS NULL OR nfc_uid = '') ORDER BY full_name ASC LIMIT 1",
                args: [clsFilter]
            })
            : await db.execute("SELECT id, full_name, class_name FROM users WHERE role = 'studente' AND COALESCE(archived, 0) = 0 AND (nfc_uid IS NULL OR nfc_uid = '') ORDER BY class_name ASC, full_name ASC LIMIT 1");
        nextTarget = nextRes.rows[0] || null;
    }

    if (nextTarget) {
        await setAppConfigJson('nfc_pairing', {
            ...pairing,
            active: true,
            user_id: Number(nextTarget.id),
            target_name: nextTarget.full_name,
            target_class: nextTarget.class_name,
            expires_at: Date.now() + 90 * 1000,
            last_paired: lastPaired
        });
    } else {
        await setAppConfigJson('nfc_pairing', {
            ...pairing,
            active: false,
            completed: true,
            last_paired: lastPaired
        });
    }

    return {
        status: 200,
        body: {
            ok: true,
            paired: true,
            nfc_uid: uidUpper,
            student: target.full_name,
            class_name: target.class_name,
            status: 'paired',
            next_student: nextTarget ? nextTarget.full_name : null
        }
    };
}

app.get('/api/admin/nfc/overview', requireAdmin, async (req, res) => {
    const [usersRes, unkRes, pairingRaw] = await Promise.all([
        db.execute(`
            SELECT id, username, full_name, role, class_name, desk_id, nfc_uid
            FROM users
            WHERE COALESCE(archived, 0) = 0
            ORDER BY CASE role WHEN 'studente' THEN 1 WHEN 'docente' THEN 2 ELSE 3 END, class_name ASC, full_name ASC
        `),
        db.execute('SELECT * FROM nfc_unknown_scans ORDER BY last_seen_ts DESC LIMIT 30'),
        getAppConfigJson('nfc_pairing', { active: false })
    ]);

    let pairing = pairingRaw || { active: false };
    if (pairing.active && pairing.expires_at && Date.now() > Number(pairing.expires_at)) {
        pairing = { ...pairing, active: false };
        await setAppConfigJson('nfc_pairing', pairing);
    }

    const users = usersRes.rows.map(u => ({
        id: Number(u.id),
        username: u.username,
        full_name: u.full_name,
        role: u.role,
        class_name: u.class_name || '',
        desk_id: u.desk_id || null,
        nfc_uid: u.nfc_uid || null
    }));

    const students = users.filter(u => u.role === 'studente');
    const withTag = users.filter(u => Boolean(u.nfc_uid)).length;
    const studentsWithoutTag = students.filter(u => !u.nfc_uid).length;

    res.json({
        users,
        unknown_scans: unkRes.rows.map(x => ({
            nfc_uid: x.nfc_uid,
            device_code: x.device_code || 'ESP32',
            class_name: x.class_name || '',
            last_seen_at: x.last_seen_at,
            last_seen_ts: Number(x.last_seen_ts || 0),
            scan_count: Number(x.scan_count || 1)
        })),
        pairing: {
            ...pairing,
            remaining_sec: pairing.active && pairing.expires_at ? Math.max(0, Math.ceil((Number(pairing.expires_at) - Date.now()) / 1000)) : 0
        },
        stats: {
            total_users: users.length,
            with_tag: withTag,
            without_tag: users.length - withTag,
            students_without_tag: studentsWithoutTag,
            unknown_count: unkRes.rows.length
        }
    });
});

app.post('/api/admin/nfc/pairing', requireAdmin, async (req, res) => {
    const active = Boolean(req.body.active);
    if (!active) {
        const cur = await getAppConfigJson('nfc_pairing', {});
        const next = { ...cur, active: false };
        await setAppConfigJson('nfc_pairing', next);
        await logAudit(req, 'NFC_PAIRING_STOP', 'NFC', 'Modalità associazione fermata');
        return res.json({ ok: true, pairing: { ...next, remaining_sec: 0 } });
    }

    const autoNext = Boolean(req.body.auto_next);
    const classFilter = String(req.body.class_name || '').trim().toUpperCase();
    const deviceCode = String(req.body.device_code || '').trim().toUpperCase();
    const overwrite = Boolean(req.body.overwrite);
    const durationSec = Math.max(20, Math.min(300, Number(req.body.duration_sec) || 90));

    let target = null;
    if (req.body.user_id) {
        target = (await db.execute({
            sql: 'SELECT id, username, full_name, class_name FROM users WHERE id = ? AND COALESCE(archived, 0) = 0',
            args: [Number(req.body.user_id)]
        })).rows[0];
    } else {
        const q = classFilter
            ? { sql: "SELECT id, username, full_name, class_name FROM users WHERE role = 'studente' AND class_name = ? AND COALESCE(archived, 0) = 0 AND (nfc_uid IS NULL OR nfc_uid = '') ORDER BY full_name ASC LIMIT 1", args: [classFilter] }
            : { sql: "SELECT id, username, full_name, class_name FROM users WHERE role = 'studente' AND COALESCE(archived, 0) = 0 AND (nfc_uid IS NULL OR nfc_uid = '') ORDER BY class_name ASC, full_name ASC LIMIT 1", args: [] };
        target = (await db.execute(q)).rows[0];
    }

    if (!target) {
        return res.status(404).json({ error: classFilter ? `Tutti gli alunni di ${classFilter} hanno già un tag NFC!` : 'Nessun utente selezionato o disponibile senza tag' });
    }

    const pairing = {
        active: true,
        user_id: Number(target.id),
        target_name: target.full_name,
        target_class: target.class_name || '',
        class_name: classFilter || '',
        device_code: deviceCode || '',
        auto_next: autoNext,
        overwrite,
        started_at: romeDateTime(),
        expires_at: Date.now() + durationSec * 1000,
        last_paired: null
    };
    await setAppConfigJson('nfc_pairing', pairing);
    await logAudit(req, 'NFC_PAIRING_START', target.username, `Pairing attivo per ${target.full_name} (sequenza=${autoNext}, ${durationSec}s)`);
    res.json({ ok: true, pairing: { ...pairing, remaining_sec: durationSec } });
});

app.post('/api/admin/nfc/assign', requireAdmin, async (req, res) => {
    const userId = Number(req.body.user_id);
    const overwrite = Boolean(req.body.overwrite);
    const rawUid = req.body.nfc_uid;
    const uidUpper = rawUid ? normalizeNfcUid(rawUid) : null;

    if (!userId) return res.status(400).json({ error: 'Seleziona un utente valido' });
    if (rawUid && (!uidUpper || uidUpper.length < 4 || uidUpper.length > 32)) {
        return res.status(400).json({ error: 'Codice UID NFC non valido (usa solo caratteri HEX es. 04A1B2C3)' });
    }

    const target = (await db.execute({
        sql: 'SELECT id, username, full_name, class_name FROM users WHERE id = ? AND COALESCE(archived, 0) = 0',
        args: [userId]
    })).rows[0];
    if (!target) return res.status(404).json({ error: 'Utente non trovato' });

    if (uidUpper) {
        const dup = (await db.execute({
            sql: 'SELECT id, full_name, class_name FROM users WHERE UPPER(nfc_uid) = ? AND id != ? AND COALESCE(archived, 0) = 0',
            args: [uidUpper, userId]
        })).rows[0];
        if (dup && !overwrite) {
            return res.status(409).json({ error: `UID ${uidUpper} già associato a ${dup.full_name} (${dup.class_name || '-'})` });
        }
        if (dup && overwrite) {
            await db.execute({ sql: 'UPDATE users SET nfc_uid = NULL WHERE id = ?', args: [dup.id] });
        }
    }

    const queries = [{ sql: 'UPDATE users SET nfc_uid = ? WHERE id = ?', args: [uidUpper, userId] }];
    if (uidUpper) {
        queries.push({ sql: 'DELETE FROM nfc_unknown_scans WHERE UPPER(nfc_uid) = ?', args: [uidUpper] });
    }
    await db.batch(queries, 'write');
    await logAudit(req, uidUpper ? 'NFC_TAG_ASSIGNED' : 'NFC_TAG_REMOVED', target.username, uidUpper ? `UID ${uidUpper} -> ${target.full_name}` : `Tag rimosso da ${target.full_name}`);
    res.json({ ok: true, user_id: userId, nfc_uid: uidUpper, full_name: target.full_name });
});

app.delete('/api/admin/nfc/unknown/:uid', requireAdmin, async (req, res) => {
    const uidParam = decodeURIComponent(req.params.uid || '').trim().toUpperCase();
    if (uidParam === 'ALL') {
        await db.execute('DELETE FROM nfc_unknown_scans');
    } else {
        await db.execute({ sql: 'DELETE FROM nfc_unknown_scans WHERE UPPER(nfc_uid) = ?', args: [uidParam] });
    }
    res.json({ ok: true });
});

app.post('/api/staff/nfc-lookup', requireStaff, async (req, res) => {
    const uid = normalizeNfcUid(req.body.nfc_uid);
    if (!uid) return res.status(400).json({ error: 'UID NFC non valido' });
    const stu = (await db.execute({
        sql: "SELECT id, full_name, class_name, desk_id FROM users WHERE UPPER(nfc_uid) = ? AND role = 'studente' AND COALESCE(archived, 0) = 0",
        args: [uid]
    })).rows[0];
    if (!stu) return res.status(404).json({ error: 'Badge non associato', nfc_uid: uid });
    res.json({ ok: true, student: { id: Number(stu.id), name: stu.full_name, class_name: stu.class_name, desk_id: stu.desk_id } });
});

// ================= DIAGNOSTICA & TEST EMAIL BREVO (SOLO ADMIN) =================
app.get('/api/admin/mail/status', requireAdmin, async (req, res) => {
    const brevoKey = (process.env.BREVO_API_KEY || '').trim();
    const resendKey = (process.env.RESEND_API_KEY || '').trim();
    const mailFrom = (process.env.MAIL_FROM || '').trim();
    const mailFromName = (process.env.MAIL_FROM_NAME || 'SmartCheck OS').trim();
    const provider = brevoKey ? 'brevo' : (resendKey ? 'resend' : 'none');
    const configured = Boolean((brevoKey && mailFrom) || resendKey);
    res.json({
        configured,
        provider,
        mail_from: mailFrom || null,
        mail_from_name: mailFromName,
        has_brevo_key: Boolean(brevoKey),
        has_mail_from: Boolean(mailFrom)
    });
});

app.post('/api/admin/mail/test', requireAdmin, async (req, res) => {
    const toEmail = String(req.body.to_email || req.user?.email || '').trim().toLowerCase();
    if (!toEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail)) {
        return res.status(400).json({ error: 'Inserisci un indirizzo email valido a cui inviare il test' });
    }
    try {
        const provider = await sendOtpEmail({
            toEmail,
            toName: req.user?.name || 'Admin',
            username: req.user?.username || 'admin',
            otp: '000000',
            isTest: true
        });
        await logAudit(req, 'MAIL_TEST_SENT', toEmail, `Test email inviato via ${provider}`);
        res.json({ ok: true, provider, to_email: toEmail });
    } catch (e) {
        res.status(e.statusCode || 502).json({ error: e.message || 'Invio test fallito' });
    }
});

app.get('/api/admin/audit-log', requireAdmin, async (req, res) => {
    const r = await db.execute('SELECT * FROM audit_log ORDER BY id DESC LIMIT 100');
    res.json({ logs: r.rows });
});

// ================= ROTTE AULA E PRESENZE =================
// ================= CONTROLLO FINE GIORNATA (13:25 / SAB 12:35), RIEPILOGHI & CORSI POMERIDIANI =================
async function getDayControl(cls) {
    const def = {
        admin_test_mode: true,      // Di default attivo per permettere test Admin a qualsiasi ora
        simulate_home_exit: false,
        day_locked: false,
        locked_at: null,
        locked_by: null
    };
    const saved = await getAppConfigJson(`day_control:${cls}`, null);
    return saved ? { ...def, ...saved } : def;
}

async function getActiveAfternoonSessions(cls) {
    const today = romeDate();
    const r = await db.execute({
        sql: "SELECT * FROM afternoon_sessions WHERE active = 1 AND date = ? AND (class_name = ? OR class_name = 'ALL' OR course_id IS NOT NULL) ORDER BY id DESC",
        args: [today, cls || '5AEE']
    });
    return r.rows || [];
}

async function getActiveAfternoonSession(cls) {
    const list = await getActiveAfternoonSessions(cls);
    return list[0] || null;
}

async function getStudentEnrolledCourses(studentId) {
    const r = await db.execute({
        sql: `SELECT c.* FROM courses c
              JOIN course_students cs ON cs.course_id = c.id
              WHERE cs.student_id = ? AND COALESCE(c.active, 1) = 1
              ORDER BY c.title ASC`,
        args: [Number(studentId)]
    });
    return r.rows || [];
}

async function getTeacherAssignedCourses(teacherId, isAdmin = false) {
    if (isAdmin) {
        const r = await db.execute("SELECT * FROM courses WHERE COALESCE(active, 1) = 1 ORDER BY id DESC");
        return r.rows || [];
    }
    const r = await db.execute({
        sql: `SELECT c.* FROM courses c
              JOIN course_teachers ct ON ct.course_id = c.id
              WHERE ct.teacher_id = ? AND COALESCE(c.active, 1) = 1
              ORDER BY c.title ASC`,
        args: [Number(teacherId)]
    });
    return r.rows || [];
}

async function enrichCoursesWithMembers(courseRows) {
    if (!courseRows || courseRows.length === 0) return [];
    const [ctRes, csRes] = await Promise.all([
        db.execute(`SELECT ct.course_id, u.id, u.full_name, u.username, u.role
                    FROM course_teachers ct JOIN users u ON u.id = ct.teacher_id
                    WHERE COALESCE(u.archived, 0) = 0 ORDER BY u.full_name ASC`),
        db.execute(`SELECT cs.course_id, u.id, u.full_name, u.class_name, u.desk_id
                    FROM course_students cs JOIN users u ON u.id = cs.student_id
                    WHERE COALESCE(u.archived, 0) = 0 ORDER BY u.class_name ASC, u.full_name ASC`)
    ]);
    const tMap = {}, sMap = {};
    ctRes.rows.forEach(r => {
        const cid = Number(r.course_id);
        if (!tMap[cid]) tMap[cid] = [];
        tMap[cid].push({ id: Number(r.id), full_name: r.full_name, username: r.username, role: r.role });
    });
    csRes.rows.forEach(r => {
        const cid = Number(r.course_id);
        if (!sMap[cid]) sMap[cid] = [];
        sMap[cid].push({ id: Number(r.id), full_name: r.full_name, class_name: r.class_name });
    });
    return courseRows.map(c => ({
        ...c,
        id: Number(c.id),
        active: Number(c.active) === 1,
        teachers: tMap[Number(c.id)] || [],
        students: sMap[Number(c.id)] || []
    }));
}

async function forwardReportToWebhookIfConfigured(reportPayload) {
    const webhookUrl = String(process.env.ARCHIVE_WEBHOOK_URL || '').trim();
    if (!webhookUrl) return { forwarded: false };
    try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 5000);
        const resp = await fetch(webhookUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                ...(process.env.ARCHIVE_WEBHOOK_TOKEN ? { 'Authorization': `Bearer ${process.env.ARCHIVE_WEBHOOK_TOKEN}` } : {})
            },
            body: JSON.stringify(reportPayload),
            signal: ctrl.signal
        });
        clearTimeout(t);
        return { forwarded: resp.ok, status: resp.status };
    } catch (e) {
        console.warn('[SmartCheck Archive Webhook] Errore inoltro:', e.message);
        return { forwarded: false, error: e.message };
    }
}

async function buildAndSaveClassDailyReport({ className, date, lockTime, source = 'auto_esp32', deviceCode = null, savedBy = 'ESP32', markPresentHome = true }) {
    const studs = (await db.execute({
        sql: "SELECT id, full_name, desk_id FROM users WHERE role = 'studente' AND class_name = ? AND COALESCE(archived, 0) = 0 ORDER BY full_name ASC",
        args: [className]
    })).rows;

    // Chiude eventuali uscite bagno rimaste aperte e svuota coda bagno
    await db.execute({ sql: "UPDATE bathroom_history SET in_time = ? WHERE class_name = ? AND date = ? AND in_time IS NULL", args: [lockTime, className, date] });
    await db.execute({ sql: "DELETE FROM bathroom_queue WHERE class_name = ?", args: [className] });

    const studentSnapshots = [];
    let presentCnt = 0, absentCnt = 0, lateCnt = 0, earlyExitCnt = 0, totalBathTrips = 0;

    for (const s of studs) {
        const sid = Number(s.id);
        const cur = (await db.execute({ sql: "SELECT status, time, first_in, exit_time FROM attendance WHERE student_id = ? AND date = ?", args: [sid, date] })).rows[0];
        let finalStatus = cur?.status || 'assente';
        let finalExit = cur?.exit_time || null;

        if (markPresentHome && cur && ['presente', 'bagno', 'ritardo_breve', 'ritardo', 'seconda_ora', 'fuori_aula'].includes(cur.status)) {
            finalExit = cur.exit_time || lockTime;
            await db.execute({
                sql: "UPDATE attendance SET status = 'uscita_casa', time = ?, exit_time = COALESCE(exit_time, ?) WHERE student_id = ? AND date = ?",
                args: [lockTime, lockTime, sid, date]
            });
            finalStatus = 'uscita_casa';
        }

        const sum = await saveStudentDailySummary(sid, className, date, finalExit, finalStatus);
        if (finalStatus === 'assente') absentCnt++;
        else presentCnt++;
        if (['ritardo_breve', 'ritardo', 'seconda_ora'].includes(cur?.status || '')) lateCnt++;
        if (finalStatus === 'uscita_anticipata') earlyExitCnt++;
        totalBathTrips += Number(sum?.bathroom_count || 0);

        studentSnapshots.push({
            student_id: sid,
            student_name: s.full_name,
            desk_id: s.desk_id || null,
            first_in: sum?.first_in || null,
            exit_time: sum?.exit_time || null,
            final_status: finalStatus,
            bathroom_count: Number(sum?.bathroom_count || 0),
            bathroom_minutes: Number(sum?.bathroom_minutes || 0),
            bathroom_trips: sum?.bathroom_trips || [],
            notes_count: Number(sum?.notes_count || 0)
        });
    }

    const [sigsRes, afRes] = await Promise.all([
        db.execute({ sql: "SELECT hour, subject, topic, teacher FROM signatures WHERE class_name = ? AND date = ? ORDER BY hour ASC", args: [className, date] }),
        db.execute({
            sql: `SELECT a.student_name, a.entry_time, a.exit_time, a.room_type, a.room_label, s.title as session_title
                  FROM afternoon_attendance a JOIN afternoon_sessions s ON s.id = a.session_id
                  WHERE a.class_name = ? AND a.date = ? ORDER BY a.entry_time ASC`,
            args: [className, date]
        })
    ]);

    const savedAt = romeDateTime();
    const reportObj = {
        class_name: className,
        date,
        saved_at: savedAt,
        saved_by: savedBy,
        source,
        device_code: deviceCode,
        stats: {
            total_students: studs.length,
            present_count: presentCnt,
            absent_count: absentCnt,
            late_count: lateCnt,
            early_exit_count: earlyExitCnt,
            bathroom_trips: totalBathTrips
        },
        signatures: sigsRes.rows,
        afternoon_records: afRes.rows,
        students: studentSnapshots
    };

    await db.execute({
        sql: `INSERT INTO class_daily_reports
              (class_name, date, saved_at, saved_by, source, device_code, total_students, present_count, absent_count, late_count, early_exit_count, bathroom_trips, report_json)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(class_name, date) DO UPDATE SET
                saved_at = excluded.saved_at,
                saved_by = excluded.saved_by,
                source = excluded.source,
                device_code = COALESCE(excluded.device_code, class_daily_reports.device_code),
                total_students = excluded.total_students,
                present_count = excluded.present_count,
                absent_count = excluded.absent_count,
                late_count = excluded.late_count,
                early_exit_count = excluded.early_exit_count,
                bathroom_trips = excluded.bathroom_trips,
                report_json = excluded.report_json`,
        args: [
            className, date, savedAt, savedBy, source, deviceCode,
            studs.length, presentCnt, absentCnt, lateCnt, earlyExitCnt, totalBathTrips,
            JSON.stringify(reportObj)
        ]
    });

    await forwardReportToWebhookIfConfigured(reportObj);
    // Archivia automaticamente anche tutte le chat della giornata (incluse le chat Docente <-> Docente!)
    await archiveDailyChats({ date, savedBy, source }).catch(e => console.warn('[AUTO CHAT ARCHIVE]', e.message));
    return reportObj;
}

async function detectDeviceRoomInfo(deviceCode, fallbackClass, forcedLab = false, workbenchId = null) {
    let dev = null;
    if (deviceCode) {
        const r = await db.execute({
            sql: "SELECT device_code, device_name, fleet_id, device_type, class_name, location FROM esp_devices WHERE UPPER(device_code) = ?",
            args: [String(deviceCode).trim().toUpperCase()]
        });
        dev = r.rows[0] || null;
    }
    const fleet = String(dev?.fleet_id || '').toUpperCase();
    const dtype = String(dev?.device_type || '').toLowerCase();
    const loc = String(dev?.location || dev?.device_name || '').trim();
    const isLab = Boolean(
        forcedLab ||
        workbenchId ||
        fleet.includes('LAB') ||
        dtype === 'lab_bench' ||
        dtype === 'lab_cabinet' ||
        loc.toLowerCase().includes('lab')
    );
    const roomType = isLab ? 'laboratorio' : 'classe';
    let roomLabel;
    if (isLab) {
        roomLabel = loc || (workbenchId ? `Laboratorio (${workbenchId})` : 'Laboratorio');
    } else {
        roomLabel = loc || `Aula ${dev?.class_name || fallbackClass || '5AEE'}`;
    }
    return { roomType, roomLabel, device: dev };
}

async function saveStudentDailySummary(studentId, className, date, exitTimeOverride = null, finalStatusOverride = null) {
    const [uRes, attRes, bhRes, noteRes] = await Promise.all([
        db.execute({ sql: "SELECT id, full_name, class_name FROM users WHERE id = ?", args: [Number(studentId)] }),
        db.execute({ sql: "SELECT status, time, first_in, exit_time FROM attendance WHERE student_id = ? AND date = ?", args: [Number(studentId), date] }),
        db.execute({ sql: "SELECT out_time, in_time FROM bathroom_history WHERE student_id = ? AND date = ? ORDER BY id ASC", args: [Number(studentId), date] }),
        db.execute({ sql: "SELECT COUNT(*) as c FROM notes WHERE student_id = ? AND date = ?", args: [Number(studentId), date] })
    ]);
    const u = uRes.rows[0];
    if (!u) return null;
    const att = attRes.rows[0] || { status: 'assente', time: '--:--', first_in: null, exit_time: null };
    const finalStatus = finalStatusOverride || att.status || 'assente';
    const exitTime = exitTimeOverride || att.exit_time || (['uscita_casa', 'uscita_anticipata'].includes(finalStatus) ? att.time : null);
    let bathMin = 0;
    const bathList = bhRes.rows.map(b => {
        const mins = b.in_time ? calcMinutesBetween(b.out_time, b.in_time) : 0;
        bathMin += mins;
        return { out: b.out_time, in: b.in_time || exitTime || '--:--', min: mins };
    });
    const summaryObj = {
        first_in: att.first_in || null,
        exit_time: exitTime || null,
        final_status: finalStatus,
        bathroom_trips: bathList,
        bathroom_count: bathList.length,
        bathroom_minutes: bathMin,
        notes_count: Number(noteRes.rows[0]?.c || 0)
    };
    const closedAt = romeDateTime();
    await db.execute({
        sql: `INSERT INTO daily_summaries (student_id, student_name, class_name, date, first_in, exit_time, final_status, bathroom_count, bathroom_minutes, notes_count, summary_json, closed_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(student_id, date) DO UPDATE SET
                student_name = excluded.student_name,
                first_in = COALESCE(excluded.first_in, daily_summaries.first_in),
                exit_time = COALESCE(excluded.exit_time, daily_summaries.exit_time),
                final_status = excluded.final_status,
                bathroom_count = excluded.bathroom_count,
                bathroom_minutes = excluded.bathroom_minutes,
                notes_count = excluded.notes_count,
                summary_json = excluded.summary_json,
                closed_at = excluded.closed_at`,
        args: [
            Number(u.id), u.full_name, className || u.class_name || '5AEE', date,
            att.first_in || null, exitTime || null, finalStatus,
            bathList.length, bathMin, Number(noteRes.rows[0]?.c || 0),
            JSON.stringify(summaryObj), closedAt
        ]
    });
    return summaryObj;
}

async function saveClassDailySummaries(className, date, lockTime, opts = {}) {
    const rep = await buildAndSaveClassDailyReport({
        className,
        date,
        lockTime,
        source: opts.source || 'manual',
        deviceCode: opts.deviceCode || null,
        savedBy: opts.savedBy || 'Staff',
        markPresentHome: opts.markPresentHome !== false
    });
    return rep.stats.total_students;
}

async function handleAfternoonScan({ stu, deviceCode, defaultClass, forcedLab = false, workbenchId = null }) {
    const stuCls = stu.class_name || defaultClass || '5AEE';
    const sessions = await getActiveAfternoonSessions(stuCls);
    if (!sessions || sessions.length === 0) return null;

    // Trova la sessione pomeridiana pertinente: se e' legata a un corso approvato, verifica che lo studente sia iscritto!
    let session = null;
    for (const s of sessions) {
        if (s.course_id) {
            const enr = await db.execute({
                sql: "SELECT 1 FROM course_students WHERE course_id = ? AND student_id = ?",
                args: [Number(s.course_id), Number(stu.id)]
            });
            if (enr.rows.length > 0) { session = s; break; }
        } else {
            session = s;
            break;
        }
    }

    if (!session) {
        // Ci sono corsi pomeridiani attivi ma questo studente non e' iscritto a nessuno di essi
        const firstCourseSess = sessions.find(s => s.course_id);
        if (firstCourseSess) {
            return {
                ok: true,
                afternoon: true,
                ignored: 'not_enrolled',
                status: 'not_enrolled',
                student: stu.full_name,
                session_title: firstCourseSess.title
            };
        }
        return null;
    }

    const nowMs = Date.now();
    const nowTime = romeTime();
    const today = romeDate();
    const { roomType, roomLabel } = await detectDeviceRoomInfo(deviceCode, stuCls, forcedLab, workbenchId);

    const existing = (await db.execute({
        sql: "SELECT * FROM afternoon_attendance WHERE session_id = ? AND student_id = ?",
        args: [Number(session.id), Number(stu.id)]
    })).rows[0];

    if (!existing) {
        await db.execute({
            sql: `INSERT INTO afternoon_attendance (session_id, student_id, student_name, class_name, date, entry_time, exit_time, room_type, room_label, device_code, updated_ts)
                  VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
            args: [Number(session.id), Number(stu.id), stu.full_name, stuCls, today, nowTime, roomType, roomLabel, deviceCode || 'ESP32', nowMs]
        });
        return {
            ok: true,
            afternoon: true,
            action: 'afternoon_in',
            status: 'pomeriggio_in',
            student: stu.full_name,
            class_name: stuCls,
            session_title: session.title,
            room_type: roomType,
            room_label: roomLabel,
            time: nowTime
        };
    }

    // Anti-doppione ravvicinato (5s)
    if (nowMs - Number(existing.updated_ts || 0) < 5000) {
        return {
            ok: true,
            afternoon: true,
            ignored: 'duplicate',
            student: stu.full_name,
            room_type: existing.room_type,
            room_label: existing.room_label
        };
    }

    // Se era gia' uscito -> rientra nel corso aggiornando eventuale luogo
    if (existing.exit_time) {
        await db.execute({
            sql: "UPDATE afternoon_attendance SET exit_time = NULL, room_type = ?, room_label = ?, device_code = ?, updated_ts = ? WHERE id = ?",
            args: [roomType, roomLabel, deviceCode || existing.device_code || 'ESP32', nowMs, Number(existing.id)]
        });
        return {
            ok: true,
            afternoon: true,
            action: 'afternoon_in',
            status: 'pomeriggio_in',
            student: stu.full_name,
            class_name: stuCls,
            session_title: session.title,
            room_type: roomType,
            room_label: roomLabel,
            time: nowTime
        };
    }

    // Se cambia ambiente (es. passato da Classe a Laboratorio o viceversa) -> aggiorna automaticamente luogo!
    if (existing.room_type !== roomType) {
        await db.execute({
            sql: "UPDATE afternoon_attendance SET room_type = ?, room_label = ?, device_code = ?, updated_ts = ? WHERE id = ?",
            args: [roomType, roomLabel, deviceCode || 'ESP32', nowMs, Number(existing.id)]
        });
        return {
            ok: true,
            afternoon: true,
            action: 'afternoon_move',
            status: 'pomeriggio_in',
            student: stu.full_name,
            class_name: stuCls,
            session_title: session.title,
            room_type: roomType,
            room_label: roomLabel,
            time: nowTime
        };
    }

    // Secondo passaggio sullo stesso ambiente -> registra uscita dal corso pomeridiano!
    await db.execute({
        sql: "UPDATE afternoon_attendance SET exit_time = ?, device_code = ?, updated_ts = ? WHERE id = ?",
        args: [nowTime, deviceCode || existing.device_code || 'ESP32', nowMs, Number(existing.id)]
    });
    return {
        ok: true,
        afternoon: true,
        action: 'afternoon_out',
        status: 'pomeriggio_out',
        student: stu.full_name,
        class_name: stuCls,
        session_title: session.title,
        room_type: existing.room_type,
        room_label: existing.room_label,
        time: nowTime
    };
}

app.get('/api/class-bundle/:cls', async (req, res) => {
    if (req.user && req.user.role === 'kiosk') {
        return res.status(403).json({ error: 'Account riservato esclusivamente al Terminale Kiosk Laboratorio (/kiosk.html)' });
    }
    const cls = req.params.cls;
    const isStud = req.user && req.user.role === 'studente';
    if (isStud && req.user.class_name !== cls) return res.status(403).json({ error: 'Accesso negato' });
    const date = req.query.date || romeDate();

    const [seatingCfg, examMode, emergencyState, cvMeta, cvAutoMin, dayControl, activeAfternoon, stuCoursesRes, todayRepRes] = await Promise.all([
        getAppConfigJson(`seating_mode:${cls}`, { enabled: false }),
        getAppConfigJson(`exam_mode:${cls}`, { active: false, block_bathroom: false, ends_at: null, title: '' }),
        getEffectiveEmergencyState(cls),
        getAppConfigJson('cv_meta', { last_sync: null, last_sync_ts: 0, last_attempt_ts: 0, configured: false }),
        getAppConfigJson('cv_auto_sync_min', 60),
        getDayControl(cls),
        getActiveAfternoonSession(cls),
        isStud ? getStudentEnrolledCourses(req.user.id) : Promise.resolve([]),
        db.execute({ sql: "SELECT id, saved_at, saved_by, source, device_code FROM class_daily_reports WHERE class_name = ? AND date = ? LIMIT 1", args: [cls, date] })
    ]);
    const autoIntervalMin = Number(cvAutoMin || 0);
    const nowMs = Date.now();
    const cvCredsReady = Boolean((process.env.CV_UID && process.env.CV_PASS) || cvMeta?.configured || (await getAppConfigJson('cv_config', null))?.uid);
    const cvAutoSyncDue = Boolean(
        cvCredsReady &&
        autoIntervalMin > 0 &&
        (nowMs - Number(cvMeta?.last_sync_ts || 0)) >= autoIntervalMin * 60 * 1000 &&
        (nowMs - Number(cvMeta?.last_attempt_ts || 0)) >= 15 * 60 * 1000
    );
    const [students, allUsers, attendance, bathroomHistory, bathroomQueue, signatures, agenda, grades, notes, noticesRes, noticeAttsRes, openTicketsRes, todayLabRes, earlyExitRes] = await Promise.all([
        db.execute({ sql: "SELECT id, full_name, desk_id, workbench_id FROM users WHERE role = 'studente' AND class_name = ? AND COALESCE(archived, 0) = 0 ORDER BY full_name ASC", args: [cls] }),
        isStud
            ? db.execute({ sql: "SELECT id, full_name FROM users WHERE role = 'studente' AND class_name = ? AND COALESCE(archived, 0) = 0", args: [cls] })
            : db.execute("SELECT id, full_name FROM users WHERE COALESCE(archived, 0) = 0"),
        db.execute({ sql: "SELECT id, student_id, status, time, first_in, exit_time, COALESCE(justified, 0) as justified, justification_note FROM attendance WHERE class_name = ? AND date = ?", args: [cls, date] }),
        db.execute({ sql: "SELECT student_id, out_time, in_time FROM bathroom_history WHERE class_name = ? AND date = ?", args: [cls, date] }),
        db.execute({ sql: "SELECT * FROM bathroom_queue WHERE class_name = ? ORDER BY id ASC", args: [cls] }),
        db.execute({ sql: "SELECT * FROM signatures WHERE class_name = ? AND date = ? ORDER BY hour ASC", args: [cls, date] }),
        db.execute({ sql: "SELECT * FROM agenda WHERE class_name = ? ORDER BY id DESC", args: [cls] }),
        isStud
            ? db.execute({ sql: "SELECT * FROM grades WHERE class_name = ? AND student_id = ?", args: [cls, req.user.id] })
            : db.execute({ sql: "SELECT * FROM grades WHERE class_name = ?", args: [cls] }),
        isStud
            ? db.execute({ sql: "SELECT * FROM notes WHERE class_name = ? AND student_id = ?", args: [cls, req.user.id] })
            : db.execute({ sql: "SELECT * FROM notes WHERE class_name = ?", args: [cls] }),
        db.execute({ sql: "SELECT * FROM notices WHERE class_name IN ('ALL', ?) ORDER BY date DESC, id DESC LIMIT 40", args: [cls] }),
        db.execute("SELECT notice_id, attach_num, file_name, mime_type, size_bytes FROM notice_attachments ORDER BY attach_num ASC"),
        db.execute("SELECT COUNT(*) as c FROM lab_tickets WHERE status = 'open'"),
        db.execute({ sql: "SELECT * FROM lab_bookings WHERE class_name = ? AND date = ? ORDER BY hour ASC", args: [cls, date] }),
        isStud
            ? db.execute({ sql: "SELECT * FROM early_exit_requests WHERE student_id = ? AND date = ? ORDER BY id DESC LIMIT 10", args: [Number(req.user.id), date] })
            : db.execute({ sql: "SELECT * FROM early_exit_requests WHERE date = ? AND (status = 'pending' OR class_name = ?) ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'approved_wait_badge' THEN 1 ELSE 2 END, id DESC LIMIT 40", args: [date, cls] })
    ]);

    const [ttCur, wdCfg, subsTodayRes] = await Promise.all([
        getAppConfigJson('timetable_current', SEED_TIMETABLE),
        getAppConfigJson('watchdog_config', DEFAULT_WATCHDOG_CONFIG),
        db.execute({ sql: "SELECT * FROM substitutions WHERE date = ? AND class_name = ? ORDER BY hour ASC", args: [date, cls] })
    ]);
    const timetableLive = getCurrentTimetableStatus(ttCur || SEED_TIMETABLE, cls);
    const watchdogAlerts = computeClassWatchdogAlerts(students.rows, attendance.rows, bathroomHistory.rows, wdCfg || DEFAULT_WATCHDOG_CONFIG, date);

    const clockInfo = getRomeClockInfo();
    res.json({
        classId: cls,
        timetable: timetableLive,
        substitutions: subsTodayRes.rows,
        watchdog: {
            config: { ...DEFAULT_WATCHDOG_CONFIG, ...(wdCfg || {}) },
            alerts: watchdogAlerts
        },
        seatingAutoMode: Boolean(seatingCfg?.enabled),
        examMode,
        emergencyState,
        dayControl: {
            ...dayControl,
            is_auto_dismissal_now: clockInfo.isAutoDismissal,
            dismissal_threshold: clockInfo.dismissalThreshold,
            effective_dismissal: Boolean(dayControl.simulate_home_exit || (!dayControl.admin_test_mode && clockInfo.isAutoDismissal))
        },
        activeAfternoonSession: isStud
            ? (activeAfternoon && stuCoursesRes.some(c => Number(c.id) === Number(activeAfternoon.course_id)) ? activeAfternoon : null)
            : activeAfternoon,
        enrolledCoursesCount: isStud ? stuCoursesRes.length : null,
        todayDailyReport: todayRepRes.rows[0] || null,
        earlyExitRequests: earlyExitRes.rows,

        cvLastSync: cvMeta?.last_sync || null,
        cvAutoSyncDue,
        cvAutoSyncMinutes: autoIntervalMin,
        openLabTicketsCount: Number(openTicketsRes.rows[0]?.c || 0),
        todayLabBookings: todayLabRes.rows,
        students: students.rows,
        unassignedStudents: students.rows.filter(s => !s.desk_id),
        allUsers: allUsers.rows,
        attendance: attendance.rows,
        bathroomHistory: bathroomHistory.rows,
        bathroomQueue: bathroomQueue.rows,
        signatures: signatures.rows,
        agenda: agenda.rows,
        grades: grades.rows,
        notes: notes.rows,
        notices: (() => {
            const cachedMap = {};
            (noticeAttsRes.rows || []).forEach(a => {
                const nid = Number(a.notice_id);
                if (!cachedMap[nid]) cachedMap[nid] = [];
                cachedMap[nid].push({
                    attachNum: Number(a.attach_num),
                    fileName: a.file_name,
                    mimeType: a.mime_type,
                    sizeBytes: Number(a.size_bytes || 0),
                    cached: true
                });
            });
            return (noticesRes.rows || []).map(n => {
                const nid = Number(n.id);
                const cachedForNotice = cachedMap[nid] || [];
                let list = [];
                try { list = n.attachments_json ? JSON.parse(n.attachments_json) : []; } catch (e) {}
                const byNum = {};
                if (n.source === 'classeviva' && !cvCredsReady) {
                    // Senza credenziali ClasseViva su Vercel, mostra SOLO gli allegati effettivamente in cache su Turso (zero pulsanti rotti!)
                    cachedForNotice.forEach(ca => {
                        byNum[ca.attachNum] = { ...ca, cached: true };
                    });
                } else {
                    list.forEach((a, idx) => {
                        const num = Number(a.attachNum || (idx === 0 ? 101 : idx + 101));
                        byNum[num] = { attachNum: num, fileName: a.fileName || `Allegato_${num}.pdf`, mimeType: a.mimeType || null, cached: false };
                    });
                    cachedForNotice.forEach(ca => {
                        byNum[ca.attachNum] = { ...(byNum[ca.attachNum] || {}), ...ca, cached: true };
                    });
                }
                const merged = Object.values(byNum).sort((a, b) => a.attachNum - b.attachNum);
                return {
                    ...n,
                    attachments_json: merged.length > 0 ? JSON.stringify(merged) : null
                };
            });
        })()
    });
});

// ================= ASSEGNAZIONE POSTI AULA (MANUALE + AUTOMATICA WEB & NFC) =================
app.post('/api/seating/mode', requireStaff, async (req, res) => {
    const cls = String(req.body.class_name || '').trim();
    const enabled = Boolean(req.body.enabled);
    if (!cls) return res.status(400).json({ error: 'Classe mancante' });
    await setAppConfigJson(`seating_mode:${cls}`, { enabled });
    await logAudit(req, 'SEATING_MODE_TOGGLE', cls, enabled ? 'Auto-assegnazione posti ATTIVA' : 'Posti BLOCCATI');
    res.json({ ok: true, enabled });
});

app.post('/api/seating/assign', requireStaff, async (req, res) => {
    const cls = String(req.body.class_name || '').trim();
    const studentId = req.body.student_id ? Number(req.body.student_id) : null;
    const deskId = req.body.desk_id ? String(req.body.desk_id).trim() : null;
    if (!cls) return res.status(400).json({ error: 'Classe mancante' });

    if (!studentId && deskId) {
        // Libera il banco
        await db.execute({ sql: "UPDATE users SET desk_id = NULL WHERE role = 'studente' AND class_name = ? AND desk_id = ? AND COALESCE(archived, 0) = 0", args: [cls, deskId] });
        await logAudit(req, 'SEAT_CLEARED', `${cls}:${deskId}`, 'Banco liberato manualmente');
        return res.json({ ok: true });
    }
    if (!studentId) return res.status(400).json({ error: 'Studente mancante' });

    const stu = (await db.execute({ sql: "SELECT id, full_name, desk_id FROM users WHERE id = ? AND role = 'studente' AND class_name = ? AND COALESCE(archived, 0) = 0", args: [studentId, cls] })).rows[0];
    if (!stu) return res.status(404).json({ error: 'Studente non trovato in questa classe' });

    let swappedWith = null;
    if (deskId) {
        // Se il banco era occupato da un altro alunno, scambia i posti (o lo libera se stu non aveva banco)
        const prevOcc = (await db.execute({ sql: "SELECT id, full_name FROM users WHERE role = 'studente' AND class_name = ? AND desk_id = ? AND id != ? AND COALESCE(archived, 0) = 0", args: [cls, deskId, studentId] })).rows[0];
        if (prevOcc) {
            swappedWith = prevOcc.full_name;
            await db.execute({ sql: 'UPDATE users SET desk_id = ? WHERE id = ?', args: [stu.desk_id || null, prevOcc.id] });
        }
    }
    await db.execute({ sql: 'UPDATE users SET desk_id = ? WHERE id = ?', args: [deskId, studentId] });
    await logAudit(req, 'SEAT_ASSIGNED', `${cls}:${deskId || 'libero'}`, `${stu.full_name}${swappedWith ? ' (scambio con ' + swappedWith + ')' : ''}`);
    res.json({ ok: true, swapped_with: swappedWith });
});

app.post('/api/seating/reset', requireStaff, async (req, res) => {
    const cls = String(req.body.class_name || '').trim();
    if (!cls) return res.status(400).json({ error: 'Classe mancante' });
    await db.execute({ sql: "UPDATE users SET desk_id = NULL WHERE role = 'studente' AND class_name = ? AND COALESCE(archived, 0) = 0", args: [cls] });
    await logAudit(req, 'SEATS_RESET', cls, 'Tutti i posti aula azzerati');
    res.json({ ok: true });
});

app.post('/api/seating/auto-alphabetical', requireStaff, async (req, res) => {
    const cls = String(req.body.class_name || '').trim();
    const onlyUnassigned = Boolean(req.body.only_unassigned);
    if (!cls) return res.status(400).json({ error: 'Classe mancante' });
    const layoutObj = await getAppConfigJson(`layout:${cls}`, buildDefaultLayout(24));
    const orderedDesks = getOrderedDeskIdsFromLayout(layoutObj, 24);
    const studs = (await db.execute({
        sql: "SELECT id, desk_id FROM users WHERE role = 'studente' AND class_name = ? AND COALESCE(archived, 0) = 0 ORDER BY full_name ASC",
        args: [cls]
    })).rows;

    const queries = [];
    let assigned = 0;
    if (onlyUnassigned) {
        const used = new Set(studs.map(s => s.desk_id).filter(Boolean));
        const freeDesks = orderedDesks.filter(d => !used.has(d));
        const waiting = studs.filter(s => !s.desk_id);
        waiting.forEach((s, idx) => {
            if (freeDesks[idx]) {
                queries.push({ sql: 'UPDATE users SET desk_id = ? WHERE id = ?', args: [freeDesks[idx], s.id] });
                assigned++;
            }
        });
    } else {
        queries.push({ sql: "UPDATE users SET desk_id = NULL WHERE role = 'studente' AND class_name = ? AND COALESCE(archived, 0) = 0", args: [cls] });
        studs.forEach((s, idx) => {
            if (orderedDesks[idx]) {
                queries.push({ sql: 'UPDATE users SET desk_id = ? WHERE id = ?', args: [orderedDesks[idx], s.id] });
                assigned++;
            }
        });
    }
    if (queries.length > 0) await db.batch(queries, 'write');
    await logAudit(req, 'SEATS_AUTO_ALPHA', cls, `Assegnati ${assigned} posti (${onlyUnassigned ? 'solo senza banco' : 'tutti A-Z'})`);
    res.json({ ok: true, assigned });
});

app.post('/api/seating/claim', async (req, res) => {
    const isDev = isDevice(req);
    let studentId, cls, requestedDesk;

    if (isDev) {
        const { nfc_uid, student_id, desk_id, class_name } = req.body;
        const q = nfc_uid
            ? { sql: "SELECT id, full_name, class_name, desk_id FROM users WHERE UPPER(nfc_uid) = UPPER(?) AND role = 'studente' AND COALESCE(archived, 0) = 0", args: [String(nfc_uid).trim()] }
            : { sql: "SELECT id, full_name, class_name, desk_id FROM users WHERE id = ? AND role = 'studente' AND COALESCE(archived, 0) = 0", args: [Number(student_id)] };
        const stu = (await db.execute(q)).rows[0];
        if (!stu) return res.status(404).json({ error: 'Alunno / UID NFC non trovato' });
        studentId = Number(stu.id);
        cls = class_name || stu.class_name;
        requestedDesk = desk_id || null;
    } else {
        if (!req.user || req.user.role !== 'studente') return res.status(403).json({ error: 'Solo studenti o lettori hardware' });
        studentId = Number(req.user.id);
        cls = req.user.class_name;
        requestedDesk = String(req.body.desk_id || '').trim();
        const cfg = await getAppConfigJson(`seating_mode:${cls}`, { enabled: false });
        if (!cfg?.enabled) return res.status(403).json({ error: 'Assegnazione automatica posti chiusa dal docente' });
        if (!requestedDesk) return res.status(400).json({ error: 'Seleziona un banco valido' });
    }

    let finalDesk = requestedDesk;
    if (finalDesk) {
        const occ = (await db.execute({
            sql: "SELECT id, full_name FROM users WHERE role = 'studente' AND class_name = ? AND desk_id = ? AND id != ? AND COALESCE(archived, 0) = 0",
            args: [cls, finalDesk, studentId]
        })).rows[0];
        if (occ) return res.status(409).json({ error: `Banco già occupato da ${occ.full_name}` });
    } else {
        const layoutObj = await getAppConfigJson(`layout:${cls}`, buildDefaultLayout(24));
        const orderedDesks = getOrderedDeskIdsFromLayout(layoutObj, 24);
        const occRows = (await db.execute({
            sql: "SELECT desk_id FROM users WHERE role = 'studente' AND class_name = ? AND desk_id IS NOT NULL AND COALESCE(archived, 0) = 0",
            args: [cls]
        })).rows;
        const used = new Set(occRows.map(r => r.desk_id));
        finalDesk = orderedDesks.find(d => !used.has(d)) || null;
        if (!finalDesk) return res.status(409).json({ error: 'Nessun banco libero disponibile' });
    }

    await db.execute({ sql: 'UPDATE users SET desk_id = ? WHERE id = ?', args: [finalDesk, studentId] });
    if (isDev) {
        const date = romeDate(), time = romeTime();
        await applyStatus({ student_id: studentId, class_name: cls, date, status: getAutoEntryStatus(time), time });
    }
    res.json({ ok: true, desk_id: finalDesk, class_name: cls });
});

// Regole: un solo alunno in bagno; una sola uscita aperta per alunno; se il bagno e' occupato si va in coda;
// al rientro entra automaticamente il primo della coda.
async function applyStatus({ student_id, class_name, date, status, time }) {
    const prev = (await db.execute({ sql: "SELECT status FROM attendance WHERE student_id = ? AND date = ?", args: [student_id, date] })).rows[0]?.status;
    if (status === prev) return { ok: true, unchanged: true };

    if (status === 'bagno') {
        const occ = (await db.execute({ sql: "SELECT student_id FROM attendance WHERE class_name = ? AND date = ? AND status = 'bagno' AND student_id != ?", args: [class_name, date, student_id] })).rows[0];
        if (occ) {
            const inQ = await db.execute({ sql: "SELECT id FROM bathroom_queue WHERE student_id = ? AND class_name = ?", args: [student_id, class_name] });
            if (inQ.rows.length === 0) {
                const u = (await db.execute({ sql: "SELECT full_name, desk_id FROM users WHERE id = ?", args: [student_id] })).rows[0] || {};
                await db.execute({ sql: "INSERT INTO bathroom_queue (student_id, student_name, desk_id, class_name, booked_at) VALUES (?, ?, ?, ?, ?)", args: [student_id, u.full_name || '', u.desk_id || null, class_name, time] });
            }
            return { ok: true, queued: true };
        }
    }

    const isExitStatus = ['uscita_anticipata', 'uscita_casa'].includes(status);
    await db.execute({
        sql: `INSERT INTO attendance (student_id, class_name, date, status, time, first_in, exit_time) VALUES (?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(student_id, date) DO UPDATE SET status = excluded.status, time = excluded.time,
                  first_in = COALESCE(attendance.first_in, excluded.first_in),
                  exit_time = CASE WHEN excluded.exit_time IS NOT NULL THEN excluded.exit_time ELSE attendance.exit_time END`,
        args: [student_id, class_name, date, status, time, ['presente', 'ritardo_breve', 'ritardo', 'seconda_ora'].includes(status) ? time : null, isExitStatus ? time : null]
    });

    const open = (await db.execute({ sql: "SELECT id FROM bathroom_history WHERE student_id = ? AND date = ? AND in_time IS NULL ORDER BY id DESC LIMIT 1", args: [student_id, date] })).rows[0];
    let promoted = null;
    if (status === 'bagno') {
        if (!open) await db.execute({ sql: "INSERT INTO bathroom_history (student_id, class_name, date, out_time, in_time) VALUES (?, ?, ?, ?, NULL)", args: [student_id, class_name, date, time] });
        await db.execute({ sql: "DELETE FROM bathroom_queue WHERE student_id = ? AND class_name = ?", args: [student_id, class_name] });
    } else {
        if (open) await db.execute({ sql: "UPDATE bathroom_history SET in_time = ? WHERE id = ?", args: [time, open.id] });
        await db.execute({ sql: "DELETE FROM bathroom_queue WHERE student_id = ? AND class_name = ?", args: [student_id, class_name] });
        if (prev === 'bagno' && date === romeDate()) {
            const next = (await db.execute({ sql: "SELECT student_id FROM bathroom_queue WHERE class_name = ? ORDER BY id ASC LIMIT 1", args: [class_name] })).rows[0];
            if (next) { await applyStatus({ student_id: next.student_id, class_name, date, status: 'bagno', time }); promoted = next.student_id; }
        }
    }
    if (['uscita_anticipata', 'uscita_casa'].includes(status)) {
        await saveStudentDailySummary(student_id, class_name, date, time, status).catch(() => {});
    }
    return { ok: true, promoted };
}

app.post('/api/attendance', requireStaff, async (req, res) => {
    const { student_id, class_id, date, status, time } = req.body;
    if (!ALLOWED_STATUSES.has(status)) return res.status(400).json({ error: 'Stato presenza non valido' });
    const result = await applyStatus({ student_id, class_name: class_id, date, status, time });
    if (!result.unchanged && req.user) {
        await logAudit(req, 'ATTENDANCE_CHANGED', `student:${student_id}`, `${class_id} (${date}) -> ${status}`);
    }
    res.json(result);
});

// Helper interno per creare una richiesta di uscita anticipata dal lettore ESP32 (tasto fisico o doppio tap rapido)
async function createEarlyExitRequestFromReader(req, stu, cls, date, time, now, source, reason) {
    const existing = (await db.execute({
        sql: "SELECT id, status FROM early_exit_requests WHERE student_id = ? AND date = ? AND status IN ('pending', 'approved_wait_badge') ORDER BY id DESC LIMIT 1",
        args: [Number(stu.id), date]
    })).rows[0];
    if (existing) {
        return {
            already_pending: existing.status === 'pending',
            already_approved: existing.status === 'approved_wait_badge',
            request_id: Number(existing.id)
        };
    }
    const ins = await db.execute({
        sql: "INSERT INTO early_exit_requests (student_id, student_name, class_name, date, requested_at, requested_ts, reason, source, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')",
        args: [Number(stu.id), stu.full_name, cls, date, time, now, reason, source]
    });
    await logAudit(req, 'EARLY_EXIT_REQUESTED_ESP32', stu.username, `[${source}] ${stu.full_name} (${cls}): ${reason}`);
    return { created: true, request_id: Number(ins.lastInsertRowid) };
}

// Evento dal lettore NFC (ESP32) — 100% TAP ISTANTANEO + RICHIESTA USCITA ANTICIPATA SENZA BADGE DOCENTE:
// 1. Pairing remoto dal sito
// 2. Corso Pomeridiano attivo (solo studenti iscritti al corso, auto Classe vs Laboratorio)
// 3. Tasto "Richiedi Uscita" su ESP32 (request_early_exit=true) -> invia richiesta live ai Docenti/Admin
// 4. Doppio Tap rapido (< 9s da uscita bagno) -> annulla il bagno appena aperto e invia Richiesta Uscita Anticipata!
// 5. Richiesta pre-approvata ("Autorizza Badge") -> registra subito Uscita Anticipata
// 6. Fascia 13:25 (Lun-Ven) / 12:35 (Sab) -> Uscita a Casa + salvataggio riepilogo
// 7. Flusso normale 1-Tap: Assente -> Presente -> Bagno -> Rientro!
app.post('/api/reader/scan', async (req, res) => {
    if (!isDevice(req)) return res.status(401).json({ error: 'Chiave dispositivo non valida' });
    const { nfc_uid, student_id, desk_id, class_name, device_code, request_early_exit = false, offline_sync = false, scanned_date = null, scanned_time = null } = req.body;
    const uidUpper = nfc_uid ? normalizeNfcUid(nfc_uid) : '';
    const devCodeUpper = device_code ? String(device_code).trim().toUpperCase() : '';
    const isOfflineSync = Boolean(offline_sync);
    const validOfflineDate = (isOfflineSync && typeof scanned_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(scanned_date.trim())) ? scanned_date.trim() : null;
    const validOfflineTime = (isOfflineSync && typeof scanned_time === 'string' && /^\d{2}:\d{2}$/.test(scanned_time.trim())) ? scanned_time.trim() : null;
    const now = Date.now();

    if (devCodeUpper) {
        await db.execute({ sql: "UPDATE esp_devices SET last_seen = ?, status = CASE WHEN is_tampered = 1 THEN 'tamper' ELSE 'online' END, is_dummy = 0 WHERE device_code = ?", args: [now, devCodeUpper] }).catch(() => {});
    }

    // 1. Modalità Associazione (Pairing remoto dal sito)
    if (uidUpper) {
        const pairOutcome = await tryHandlePairingScan(req, uidUpper, devCodeUpper, class_name);
        if (pairOutcome) return res.status(pairOutcome.status).json(pairOutcome.body);
    }

    let userQuery;
    if (uidUpper) {
        userQuery = { sql: "SELECT id, username, full_name, role, class_name, desk_id FROM users WHERE UPPER(nfc_uid) = ? AND COALESCE(archived, 0) = 0", args: [uidUpper] };
    } else if (student_id) {
        userQuery = { sql: "SELECT id, username, full_name, role, class_name, desk_id FROM users WHERE id = ? AND COALESCE(archived, 0) = 0", args: [student_id] };
    } else {
        userQuery = { sql: "SELECT id, username, full_name, role, class_name, desk_id FROM users WHERE desk_id = ? AND class_name = ? AND role = 'studente' AND COALESCE(archived, 0) = 0", args: [desk_id, class_name || '5AEE'] };
    }

    const userRow = (await db.execute(userQuery)).rows[0];
    if (!userRow) {
        if (uidUpper) {
            await recordUnknownNfcScan(uidUpper, devCodeUpper, class_name);
            return res.status(404).json({ error: 'Tessera NFC sconosciuta salvata in Console Admin', captured: true, nfc_uid: uidUpper });
        }
        return res.status(404).json({ error: 'Alunno / tessera NFC non registrata' });
    }

    // Badge docente/admin non richiesto per l'uscita anticipata (approvano comodamente dal sito!)
    if (userRow.role === 'docente' || userRow.role === 'admin') {
        return res.json({ ok: true, ignored: 'staff_tag', status: 'staff_tag', student: userRow.full_name });
    }

    const stu = userRow;
    const cls = stu.class_name || class_name || '5AEE';

    // 2. Se è attivo un Corso Pomeridiano -> registra automaticamente (solo studenti iscritti, auto Classe vs Laboratorio!)
    const afternoonRes = await handleAfternoonScan({ stu, deviceCode: devCodeUpper, defaultClass: cls, forcedLab: false, workbenchId: null });
    if (afternoonRes) return res.json(afternoonRes);

    // 3. Controllo Blocco Giornata ("Tutti a Casa" simulato o giornata chiusa)
    const dayCtrl = await getDayControl(cls);
    const clockInfo = getRomeClockInfo();
    if (dayCtrl.day_locked) {
        return res.json({ ok: true, locked: true, ignored: 'day_locked', status: 'day_locked', student: stu.full_name, class_name: cls });
    }

    const date = validOfflineDate || clockInfo.date;
    const time = validOfflineTime || clockInfo.time;
    const cur = (await db.execute({ sql: "SELECT status FROM attendance WHERE student_id = ? AND date = ?", args: [stu.id, date] })).rows[0]?.status || 'assente';
    const last = (await db.execute({ sql: "SELECT ts FROM scan_log WHERE student_id = ?", args: [stu.id] })).rows[0];
    const elapsedSinceLast = isOfflineSync ? 999999 : (last ? (now - Number(last.ts)) : 999999);

    // 4A. RICHIESTA USCITA ANTICIPATA ESPLICITA DAL TASTO SULL'ESP32 (GPIO 32 / BOOT -> LED Giallo -> Tap Badge!)
    if (request_early_exit) {
        await db.execute({ sql: "INSERT INTO scan_log (student_id, ts) VALUES (?, ?) ON CONFLICT(student_id) DO UPDATE SET ts = excluded.ts", args: [stu.id, now] });
        const out = await createEarlyExitRequestFromReader(req, stu, cls, date, time, now, 'esp32_button', `Richiesta dal lettore ${devCodeUpper || 'ESP32'}`);
        return res.json({
            ok: true,
            early_exit_requested: true,
            already_pending: Boolean(out.already_pending),
            status: out.already_pending ? 'early_exit_pending' : 'early_exit_requested',
            student: stu.full_name,
            class_name: cls
        });
    }

    // 4B. DOPPIO PASSAGGIO RAPIDO SUL LETTORE (1.2s - 9s dopo aver aperto il Bagno o coda bagno)
    //     -> Annulla il bagno appena aperto e invia Richiesta Uscita Anticipata ai Docenti & Admin!
    if (elapsedSinceLast >= 1200 && elapsedSinceLast <= 9000) {
        const inQ = (await db.execute({ sql: "SELECT id FROM bathroom_queue WHERE student_id = ? AND class_name = ?", args: [stu.id, cls] })).rows[0];
        if (cur === 'bagno' || inQ) {
            if (cur === 'bagno') {
                // Elimina il record bagno aperto pochi secondi fa e ripristina 'presente'
                const openBh = (await db.execute({ sql: "SELECT id FROM bathroom_history WHERE student_id = ? AND date = ? AND in_time IS NULL ORDER BY id DESC LIMIT 1", args: [stu.id, date] })).rows[0];
                if (openBh) await db.execute({ sql: "DELETE FROM bathroom_history WHERE id = ?", args: [Number(openBh.id)] });
                await db.execute({ sql: "UPDATE attendance SET status = 'presente', time = ? WHERE student_id = ? AND date = ?", args: [time, stu.id, date] });
            }
            if (inQ) {
                await db.execute({ sql: "DELETE FROM bathroom_queue WHERE id = ?", args: [Number(inQ.id)] });
            }
            await db.execute({ sql: "INSERT INTO scan_log (student_id, ts) VALUES (?, ?) ON CONFLICT(student_id) DO UPDATE SET ts = excluded.ts", args: [stu.id, now] });
            const out = await createEarlyExitRequestFromReader(req, stu, cls, date, time, now, 'esp32_double_tap', `Doppio passaggio su lettore ${devCodeUpper || 'ESP32'}`);
            return res.json({
                ok: true,
                early_exit_requested: true,
                converted_from_bathroom: true,
                already_pending: Boolean(out.already_pending),
                status: out.already_pending ? 'early_exit_pending' : 'early_exit_requested',
                student: stu.full_name,
                class_name: cls
            });
        }
    }

    // Debounce anti-rimbalzo standard (1.5s)
    if (elapsedSinceLast < 1500) return res.json({ ok: true, ignored: 'duplicate' });
    await db.execute({ sql: "INSERT INTO scan_log (student_id, ts) VALUES (?, ?) ON CONFLICT(student_id) DO UPDATE SET ts = excluded.ts", args: [stu.id, now] });

    // Auto-assegnazione posto se attiva sulla classe o se lettore di banco dedicato invia desk_id
    let assignedDesk = stu.desk_id || null;
    const seatingCfg = await getAppConfigJson(`seating_mode:${cls}`, { enabled: false });
    if (seatingCfg?.enabled && (!assignedDesk || (nfc_uid && desk_id))) {
        const targetDesk = desk_id || null;
        if (targetDesk) {
            const occ = (await db.execute({ sql: "SELECT id FROM users WHERE role = 'studente' AND class_name = ? AND desk_id = ? AND id != ? AND COALESCE(archived, 0) = 0", args: [cls, targetDesk, stu.id] })).rows[0];
            if (!occ) {
                await db.execute({ sql: 'UPDATE users SET desk_id = ? WHERE id = ?', args: [targetDesk, stu.id] });
                assignedDesk = targetDesk;
            }
        } else if (!assignedDesk) {
            const layoutObj = await getAppConfigJson(`layout:${cls}`, buildDefaultLayout(24));
            const orderedDesks = getOrderedDeskIdsFromLayout(layoutObj, 24);
            const occRows = (await db.execute({ sql: "SELECT desk_id FROM users WHERE role = 'studente' AND class_name = ? AND desk_id IS NOT NULL AND COALESCE(archived, 0) = 0", args: [cls] })).rows;
            const used = new Set(occRows.map(x => x.desk_id));
            const free = orderedDesks.find(d => !used.has(d));
            if (free) {
                await db.execute({ sql: 'UPDATE users SET desk_id = ? WHERE id = ?', args: [free, stu.id] });
                assignedDesk = free;
            }
        }
    }

    const isDismissalNow = Boolean(dayCtrl.simulate_home_exit || (!dayCtrl.admin_test_mode && clockInfo.isAutoDismissal));

    // 5. USCITA ANTICIPATA PRE-APPROVATA DAL DOCENTE / ADMIN SUL SITO ("Autorizza Badge")
    const preApprovedReq = (await db.execute({
        sql: "SELECT id, decided_by FROM early_exit_requests WHERE student_id = ? AND date = ? AND status = 'approved_wait_badge' ORDER BY id DESC LIMIT 1",
        args: [Number(stu.id), date]
    })).rows[0];
    if (preApprovedReq && cur !== 'uscita_anticipata') {
        await db.execute({
            sql: "UPDATE early_exit_requests SET status = 'approved', used_at = ? WHERE id = ?",
            args: [time, Number(preApprovedReq.id)]
        });
        const r = await applyStatus({ student_id: stu.id, class_name: cls, date, status: 'uscita_anticipata', time });
        await logAudit(req, 'EARLY_EXIT_COMPLETED', stu.username, `Uscita anticipata completata con badge (approvata da ${preApprovedReq.decided_by}) alle ${time}`);
        return res.json({ ...r, student: stu.full_name, class_name: cls, desk_id: assignedDesk, status: 'uscita_anticipata', approved_by: preApprovedReq.decided_by || 'Docente' });
    }

    // 6. FLUSSO NORMALE 1-TAP ISTANTANEO (Ingresso -> Bagno -> Rientro -> Uscita 13:25)
    let target;
    if (isDismissalNow) {
        if (cur === 'uscita_casa') {
            return res.json({ ok: true, ignored: 'already_home', status: 'uscita_casa', student: stu.full_name, desk_id: assignedDesk });
        }
        target = 'uscita_casa';
    } else if (cur === 'bagno') {
        target = 'presente';
    } else if (cur === 'assente') {
        target = dayCtrl.admin_test_mode ? 'presente' : getAutoEntryStatus(time);
    } else if (['presente', 'ritardo_breve', 'ritardo', 'seconda_ora'].includes(cur)) {
        target = 'bagno';
    } else if (['fuori_aula', 'uscita_anticipata', 'uscita_casa'].includes(cur)) {
        target = 'presente';
    } else {
        return res.json({ ok: true, ignored: 'already_present', student: stu.full_name, desk_id: assignedDesk });
    }

    const r = await applyStatus({ student_id: stu.id, class_name: cls, date, status: target, time });
    if (isOfflineSync) {
        await logAudit(req, 'OFFLINE_SYNC_SCAN', stu.username, `Replay coda LittleFS da ${devCodeUpper || 'ESP32'}: ${date} ${time} -> ${target}`);
    }
    res.json({ ...r, offline_synced: isOfflineSync, student: stu.full_name, class_name: cls, desk_id: assignedDesk, status: r.queued ? 'in_coda' : target });
});

// ================= RICHIESTE USCITA ANTICIPATA CON APPROVAZIONE DOCENTI =================
app.get('/api/early-exit/pending', requireStaff, async (req, res) => {
    const today = romeDate();
    const r = await db.execute({
        sql: "SELECT * FROM early_exit_requests WHERE date = ? AND status = 'pending' ORDER BY id DESC LIMIT 30",
        args: [today]
    });
    res.json({ pending: r.rows, count: r.rows.length });
});

app.get('/api/early-exit/list', async (req, res) => {
    const today = req.query.date || romeDate();
    const cls = String(req.query.class_name || '').trim().toUpperCase();
    const isStud = req.user && req.user.role === 'studente';
    if (isStud) {
        const r = await db.execute({
            sql: "SELECT * FROM early_exit_requests WHERE student_id = ? ORDER BY date DESC, id DESC LIMIT 20",
            args: [Number(req.user.id)]
        });
        return res.json({ requests: r.rows, pendingCount: r.rows.filter(x => x.status === 'pending' && x.date === romeDate()).length });
    }
    const r = cls
        ? await db.execute({
            sql: "SELECT * FROM early_exit_requests WHERE date = ? AND (status = 'pending' OR class_name = ?) ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'approved_wait_badge' THEN 1 ELSE 2 END, id DESC LIMIT 50",
            args: [today, cls]
        })
        : await db.execute({
            sql: "SELECT * FROM early_exit_requests WHERE date = ? ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'approved_wait_badge' THEN 1 ELSE 2 END, id DESC LIMIT 60",
            args: [today]
        });
    res.json({
        requests: r.rows,
        pendingCount: r.rows.filter(x => x.status === 'pending').length
    });
});

app.post('/api/early-exit/request', async (req, res) => {
    const isStud = req.user && req.user.role === 'studente';
    const studentId = isStud ? Number(req.user.id) : Number(req.body.student_id || 0);
    if (!studentId) return res.status(400).json({ error: 'Studente non specificato' });

    const stu = (await db.execute({
        sql: "SELECT id, username, full_name, class_name FROM users WHERE id = ? AND role = 'studente' AND COALESCE(archived, 0) = 0",
        args: [studentId]
    })).rows[0];
    if (!stu) return res.status(404).json({ error: 'Studente non trovato' });

    const today = romeDate();
    const time = romeTime();
    const reason = String(req.body.reason || 'Permesso uscita anticipata').trim().slice(0, 160);

    const existing = (await db.execute({
        sql: "SELECT id, status FROM early_exit_requests WHERE student_id = ? AND date = ? AND status IN ('pending', 'approved_wait_badge') LIMIT 1",
        args: [Number(stu.id), today]
    })).rows[0];
    if (existing) {
        return res.status(409).json({
            error: existing.status === 'approved_wait_badge'
                ? 'La tua uscita anticipata è già approvata: passa il badge sul lettore quando esci!'
                : 'Hai già una richiesta di uscita anticipata in attesa di approvazione.'
        });
    }

    const ins = await db.execute({
        sql: "INSERT INTO early_exit_requests (student_id, student_name, class_name, date, requested_at, requested_ts, reason, source, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'web', 'pending')",
        args: [Number(stu.id), stu.full_name, stu.class_name || '5AEE', today, time, Date.now(), reason]
    });
    const created = (await db.execute({ sql: "SELECT * FROM early_exit_requests WHERE id = ?", args: [Number(ins.lastInsertRowid)] })).rows[0];
    await logAudit(req, 'EARLY_EXIT_REQUESTED', stu.username, `${stu.full_name} (${stu.class_name}): ${reason}`);
    res.json({ ok: true, request: created });
});

app.post('/api/early-exit/:id/decide', requireStaff, async (req, res) => {
    const reqId = Number(req.params.id || 0);
    const decision = String(req.body.decision || '').trim().toLowerCase(); // 'approve_now' | 'approve_badge' | 'reject'
    const note = String(req.body.note || '').trim().slice(0, 160) || null;
    if (!reqId || !['approve_now', 'approve_badge', 'reject'].includes(decision)) {
        return res.status(400).json({ error: 'Decisione non valida (approve_now, approve_badge, reject)' });
    }

    const row = (await db.execute({ sql: "SELECT * FROM early_exit_requests WHERE id = ?", args: [reqId] })).rows[0];
    if (!row) return res.status(404).json({ error: 'Richiesta non trovata' });
    if (row.status === 'approved' || row.status === 'rejected') {
        return res.status(409).json({ error: `Richiesta già gestita da ${row.decided_by || 'un altro docente'}` });
    }

    const time = romeTime();
    const teacherName = req.user?.name || 'Docente';

    if (decision === 'reject') {
        await db.execute({
            sql: "UPDATE early_exit_requests SET status = 'rejected', decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?",
            args: [teacherName, time, note || 'Non autorizzata', reqId]
        });
        await logAudit(req, 'EARLY_EXIT_REJECTED', row.student_name, `Rifiutata da ${teacherName}${note ? ': ' + note : ''}`);
        return res.json({ ok: true, status: 'rejected', decided_by: teacherName });
    }

    if (decision === 'approve_badge') {
        await db.execute({
            sql: "UPDATE early_exit_requests SET status = 'approved_wait_badge', decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?",
            args: [teacherName, time, note || "Autorizzata: passare il badge all'uscita", reqId]
        });
        await logAudit(req, 'EARLY_EXIT_APPROVED_BADGE', row.student_name, `Autorizzata per badge da ${teacherName}`);
        return res.json({ ok: true, status: 'approved_wait_badge', decided_by: teacherName });
    }

    // approve_now -> approva e registra subito uscita anticipata + riepilogo giornaliero
    await db.execute({
        sql: "UPDATE early_exit_requests SET status = 'approved', decided_by = ?, decided_at = ?, decision_note = ?, used_at = ? WHERE id = ?",
        args: [teacherName, time, note || 'Approvata e registrata subito', time, reqId]
    });
    await applyStatus({ student_id: Number(row.student_id), class_name: row.class_name, date: row.date, status: 'uscita_anticipata', time });
    await logAudit(req, 'EARLY_EXIT_APPROVED_NOW', row.student_name, `Approvata subito da ${teacherName} alle ${time}`);
    res.json({ ok: true, status: 'approved', decided_by: teacherName, exit_time: time });
});

app.delete('/api/early-exit/:id', async (req, res) => {
    const reqId = Number(req.params.id || 0);
    const row = (await db.execute({ sql: "SELECT * FROM early_exit_requests WHERE id = ?", args: [reqId] })).rows[0];
    if (!row) return res.status(404).json({ error: 'Richiesta non trovata' });
    if (req.user?.role === 'studente') {
        if (Number(row.student_id) !== Number(req.user.id)) return res.status(403).json({ error: 'Non autorizzato' });
        if (row.status !== 'pending') return res.status(400).json({ error: 'Puoi annullare solo richieste ancora in attesa' });
    }
    await db.execute({ sql: "DELETE FROM early_exit_requests WHERE id = ?", args: [reqId] });
    res.json({ ok: true });
});

// ================= ENDPOINT CONTROLLO FINE GIORNATA, RIEPILOGHI & CORSI POMERIDIANI =================
app.get('/api/day-control/:cls', async (req, res) => {
    const cls = req.params.cls;
    const ctrl = await getDayControl(cls);
    const clockInfo = getRomeClockInfo();
    res.json({
        ...ctrl,
        is_auto_dismissal_now: clockInfo.isAutoDismissal,
        dismissal_threshold: clockInfo.dismissalThreshold,
        effective_dismissal: Boolean(ctrl.simulate_home_exit || (!ctrl.admin_test_mode && clockInfo.isAutoDismissal))
    });
});

app.post('/api/day-control/:cls', requireStaff, async (req, res) => {
    const cls = req.params.cls;
    const cur = await getDayControl(cls);
    const next = { ...cur };
    if (req.body.admin_test_mode !== undefined) next.admin_test_mode = Boolean(req.body.admin_test_mode);
    if (req.body.simulate_home_exit !== undefined) next.simulate_home_exit = Boolean(req.body.simulate_home_exit);

    let archivedCount = 0;
    if (req.body.day_locked !== undefined) {
        next.day_locked = Boolean(req.body.day_locked);
        if (next.day_locked) {
            next.locked_at = romeDateTime();
            next.locked_by = req.user.name;
            next.simulate_home_exit = false;
            archivedCount = await saveClassDailySummaries(cls, romeDate(), romeTime(), { source: 'manual', savedBy: req.user.name });
        } else {
            next.locked_at = null;
            next.locked_by = null;
        }
    }

    await setAppConfigJson(`day_control:${cls}`, next);
    await logAudit(req, 'DAY_CONTROL_UPDATED', cls, `test=${next.admin_test_mode}, sim_exit=${next.simulate_home_exit}, locked=${next.day_locked}`);
    const clockInfo = getRomeClockInfo();
    res.json({
        ok: true,
        archivedCount,
        dayControl: {
            ...next,
            is_auto_dismissal_now: clockInfo.isAutoDismissal,
            dismissal_threshold: clockInfo.dismissalThreshold,
            effective_dismissal: Boolean(next.simulate_home_exit || (!next.admin_test_mode && clockInfo.isAutoDismissal))
        }
    });
});

// ================= ARCHIVIO STORICO RESOCONTI GIORNALIERI (AUTO ESP32 + MANUALE + EXPORT) =================
app.post('/api/devices/auto-archive-day', async (req, res) => {
    if (!isDevice(req)) return res.status(401).json({ error: 'Chiave dispositivo non valida' });
    const code = String(req.body.device_code || 'ESP32').trim().toUpperCase();
    const cls = String(req.body.class_name || '5AEE').trim().toUpperCase();
    const force = Boolean(req.body.force);
    const clockInfo = getRomeClockInfo();
    const dayCtrl = await getDayControl(cls);

    if (!force && dayCtrl.admin_test_mode) {
        return res.json({ ok: true, skipped: 'admin_test_mode', archived: false });
    }
    if (!force && !clockInfo.isAutoArchiveTime) {
        return res.json({ ok: true, skipped: 'before_archive_time', archived: false, threshold: clockInfo.archiveThreshold });
    }

    const exists = (await db.execute({
        sql: "SELECT id, saved_at FROM class_daily_reports WHERE class_name = ? AND date = ? LIMIT 1",
        args: [cls, clockInfo.date]
    })).rows[0];
    if (exists && !force) {
        return res.json({ ok: true, already_archived: true, saved_at: exists.saved_at });
    }

    const rep = await buildAndSaveClassDailyReport({
        className: cls,
        date: clockInfo.date,
        lockTime: clockInfo.time,
        source: 'auto_esp32',
        deviceCode: code,
        savedBy: `ESP32 ${code}`,
        markPresentHome: true
    });
    await logAudit(req, 'AUTO_DAILY_REPORT_ESP32', cls, `Resoconto automatico salvato da ${code} (${rep.stats.present_count}/${rep.stats.total_students} presenti)`);
    res.json({ ok: true, archived: true, date: clockInfo.date, stats: rep.stats });
});

app.post('/api/reports/archive-now/:cls', requireStaff, async (req, res) => {
    const cls = req.params.cls;
    const date = req.body.date || romeDate();
    const markHome = req.body.mark_home !== false;
    const rep = await buildAndSaveClassDailyReport({
        className: cls,
        date,
        lockTime: romeTime(),
        source: 'manual',
        deviceCode: null,
        savedBy: req.user?.name || 'Staff',
        markPresentHome: markHome
    });
    await logAudit(req, 'MANUAL_DAILY_REPORT', cls, `Resoconto salvato manualmente per ${date} da ${req.user?.name}`);
    res.json({ ok: true, report: rep });
});

app.get('/api/reports/archive/:cls', requireStaff, async (req, res) => {
    const cls = req.params.cls;
    const limit = Math.max(5, Math.min(120, Number(req.query.limit) || 40));
    const r = await db.execute({
        sql: `SELECT id, class_name, date, saved_at, saved_by, source, device_code,
                     total_students, present_count, absent_count, late_count, early_exit_count, bathroom_trips, report_json
              FROM class_daily_reports
              WHERE class_name = ?
              ORDER BY date DESC LIMIT ?`,
        args: [cls, limit]
    });
    res.json({
        reports: r.rows.map(row => ({
            ...row,
            id: Number(row.id),
            report: (() => { try { return JSON.parse(row.report_json); } catch (e) { return null; } })()
        })),
        webhook_configured: Boolean(String(process.env.ARCHIVE_WEBHOOK_URL || '').trim())
    });
});

app.get('/api/daily-summaries/:cls', async (req, res) => {
    const cls = req.params.cls;
    const date = req.query.date || romeDate();
    const isStud = req.user && req.user.role === 'studente';
    if (isStud && req.user.class_name !== cls) return res.status(403).json({ error: 'Accesso negato' });

    const r = isStud
        ? await db.execute({ sql: "SELECT * FROM daily_summaries WHERE student_id = ? ORDER BY date DESC LIMIT 20", args: [Number(req.user.id)] })
        : await db.execute({ sql: "SELECT * FROM daily_summaries WHERE class_name = ? AND date = ? ORDER BY student_name ASC", args: [cls, date] });
    res.json({ summaries: r.rows, date });
});

// ================= CATALOGO CORSI APPROVATI DALLA DIRIGENTE (SOLO ADMIN CREA & ASSEGNA) =================
app.get('/api/admin/courses', requireAdminOrDirigente, async (req, res) => {
    const [coursesRes, teachersRes, studentsRes] = await Promise.all([
        db.execute("SELECT * FROM courses ORDER BY active DESC, id DESC"),
        db.execute("SELECT id, username, full_name, role, class_name FROM users WHERE role IN ('docente', 'dirigente', 'admin') AND COALESCE(archived, 0) = 0 ORDER BY role ASC, full_name ASC"),
        db.execute("SELECT id, username, full_name, class_name, desk_id FROM users WHERE role = 'studente' AND COALESCE(archived, 0) = 0 ORDER BY class_name ASC, full_name ASC")
    ]);
    const courses = await enrichCoursesWithMembers(coursesRes.rows);
    res.json({
        courses,
        all_teachers: teachersRes.rows.map(t => ({ ...t, id: Number(t.id) })),
        all_students: studentsRes.rows.map(s => ({ ...s, id: Number(s.id) }))
    });
});

app.post('/api/admin/courses', requireAdminOrDirigente, async (req, res) => {
    const title = String(req.body.title || '').trim().slice(0, 120);
    const protocolRef = String(req.body.protocol_ref || '').trim().slice(0, 80) || null;
    const description = String(req.body.description || '').trim().slice(0, 300) || null;
    const defRoom = req.body.default_room_type === 'laboratorio' ? 'laboratorio' : 'classe';
    const teacherIds = [...new Set((Array.isArray(req.body.teacher_ids) ? req.body.teacher_ids : []).map(Number).filter(Boolean))];
    const studentIds = [...new Set((Array.isArray(req.body.student_ids) ? req.body.student_ids : []).map(Number).filter(Boolean))];

    if (!title || title.length < 2) return res.status(400).json({ error: 'Inserisci il nome del corso approvato dalla dirigente' });

    const ins = await db.execute({
        sql: "INSERT INTO courses (title, protocol_ref, description, default_room_type, active, created_by, created_at) VALUES (?, ?, ?, ?, 1, ?, ?)",
        args: [title, protocolRef, description, defRoom, req.user.name, romeDateTime()]
    });
    const courseId = Number(ins.lastInsertRowid);

    const batch = [];
    teacherIds.forEach(tid => batch.push({ sql: "INSERT OR IGNORE INTO course_teachers (course_id, teacher_id) VALUES (?, ?)", args: [courseId, tid] }));
    studentIds.forEach(sid => batch.push({ sql: "INSERT OR IGNORE INTO course_students (course_id, student_id) VALUES (?, ?)", args: [courseId, sid] }));
    if (batch.length > 0) await db.batch(batch, 'write');

    await logAudit(req, 'COURSE_CREATED', title, `docenti=${teacherIds.length}, studenti=${studentIds.length}${protocolRef ? ', prot=' + protocolRef : ''}`);
    res.json({ ok: true, course_id: courseId });
});

app.put('/api/admin/courses/:id', requireAdminOrDirigente, async (req, res) => {
    const courseId = Number(req.params.id || 0);
    const cur = (await db.execute({ sql: "SELECT * FROM courses WHERE id = ?", args: [courseId] })).rows[0];
    if (!cur) return res.status(404).json({ error: 'Corso non trovato' });

    const title = req.body.title !== undefined ? String(req.body.title).trim().slice(0, 120) : cur.title;
    const protocolRef = req.body.protocol_ref !== undefined ? (String(req.body.protocol_ref || '').trim().slice(0, 80) || null) : cur.protocol_ref;
    const description = req.body.description !== undefined ? (String(req.body.description || '').trim().slice(0, 300) || null) : cur.description;
    const defRoom = req.body.default_room_type !== undefined ? (req.body.default_room_type === 'laboratorio' ? 'laboratorio' : 'classe') : cur.default_room_type;
    const active = req.body.active !== undefined ? (req.body.active ? 1 : 0) : Number(cur.active);

    const batch = [{
        sql: "UPDATE courses SET title = ?, protocol_ref = ?, description = ?, default_room_type = ?, active = ? WHERE id = ?",
        args: [title, protocolRef, description, defRoom, active, courseId]
    }];

    if (Array.isArray(req.body.teacher_ids)) {
        const tids = [...new Set(req.body.teacher_ids.map(Number).filter(Boolean))];
        batch.push({ sql: "DELETE FROM course_teachers WHERE course_id = ?", args: [courseId] });
        tids.forEach(tid => batch.push({ sql: "INSERT OR IGNORE INTO course_teachers (course_id, teacher_id) VALUES (?, ?)", args: [courseId, tid] }));
    }
    if (Array.isArray(req.body.student_ids)) {
        const sids = [...new Set(req.body.student_ids.map(Number).filter(Boolean))];
        batch.push({ sql: "DELETE FROM course_students WHERE course_id = ?", args: [courseId] });
        sids.forEach(sid => batch.push({ sql: "INSERT OR IGNORE INTO course_students (course_id, student_id) VALUES (?, ?)", args: [courseId, sid] }));
    }

    await db.batch(batch, 'write');
    await logAudit(req, 'COURSE_UPDATED', title, `corso #${courseId} aggiornato`);
    res.json({ ok: true });
});

app.delete('/api/admin/courses/:id', requireAdminOrDirigente, async (req, res) => {
    const courseId = Number(req.params.id || 0);
    await db.batch([
        { sql: "DELETE FROM course_teachers WHERE course_id = ?", args: [courseId] },
        { sql: "DELETE FROM course_students WHERE course_id = ?", args: [courseId] },
        { sql: "UPDATE afternoon_sessions SET active = 0 WHERE course_id = ?", args: [courseId] },
        { sql: "DELETE FROM courses WHERE id = ?", args: [courseId] }
    ], 'write');
    await logAudit(req, 'COURSE_DELETED', `course:${courseId}`, "Corso rimosso dall'admin");
    res.json({ ok: true });
});

// ================= STATO CORSI POMERIDIANI (STUDENTE VEDE SOLO I SUOI CORSI; DOCENTE I SUOI; ADMIN TUTTO) =================
app.get('/api/afternoon/state/:cls', async (req, res) => {
    const cls = req.params.cls;
    const date = req.query.date || romeDate();
    const isStud = req.user && req.user.role === 'studente';
    const isAdmin = req.user && ['admin', 'dirigente'].includes(req.user.role);
    if (isStud && req.user.class_name !== cls) return res.status(403).json({ error: 'Accesso negato' });

    if (isStud) {
        const enrolledRaw = await getStudentEnrolledCourses(req.user.id);
        const enrolledCourses = await enrichCoursesWithMembers(enrolledRaw);
        if (enrolledCourses.length === 0) {
            return res.json({ role: 'studente', hasCourses: false, courses: [], activeSession: null, sessions: [], records: [], summaries: [] });
        }
        const enrolledIds = new Set(enrolledCourses.map(c => Number(c.id)));
        const activeAll = await getActiveAfternoonSessions(cls);
        const activeForMe = activeAll.find(s => s.course_id && enrolledIds.has(Number(s.course_id))) || null;

        const myRecs = await db.execute({
            sql: `SELECT a.*, s.title as session_title, s.course_id, s.active as session_active, s.opened_by
                  FROM afternoon_attendance a
                  JOIN afternoon_sessions s ON s.id = a.session_id
                  WHERE a.student_id = ?
                  ORDER BY a.date DESC, a.id DESC LIMIT 50`,
            args: [Number(req.user.id)]
        });
        const mySummaries = await db.execute({
            sql: "SELECT * FROM daily_summaries WHERE student_id = ? ORDER BY date DESC LIMIT 14",
            args: [Number(req.user.id)]
        });
        return res.json({
            role: 'studente',
            hasCourses: true,
            courses: enrolledCourses,
            activeSession: activeForMe,
            records: myRecs.rows,
            summaries: mySummaries.rows
        });
    }

    // ADMIN / DOCENTE
    const myCoursesRaw = await getTeacherAssignedCourses(req.user.id, isAdmin);
    const myCourses = await enrichCoursesWithMembers(myCoursesRaw);
    const allowedCourseIds = new Set(myCourses.map(c => Number(c.id)));

    const activeAll = await getActiveAfternoonSessions(cls);
    const visibleActive = isAdmin
        ? (activeAll[0] || null)
        : (activeAll.find(s => !s.course_id || allowedCourseIds.has(Number(s.course_id))) || null);

    const sessionsAllRes = await db.execute("SELECT * FROM afternoon_sessions ORDER BY id DESC LIMIT 40");
    const sessionsVisible = isAdmin
        ? sessionsAllRes.rows
        : sessionsAllRes.rows.filter(s => !s.course_id || allowedCourseIds.has(Number(s.course_id)));

    const sessionIdParam = req.query.session_id
        ? Number(req.query.session_id)
        : (visibleActive ? Number(visibleActive.id) : (sessionsVisible[0] ? Number(sessionsVisible[0].id) : null));

    let recsRes = { rows: [] };
    if (sessionIdParam) {
        recsRes = await db.execute({
            sql: `SELECT a.*, s.title as session_title, s.course_id
                  FROM afternoon_attendance a
                  JOIN afternoon_sessions s ON s.id = a.session_id
                  WHERE a.session_id = ?
                  ORDER BY a.entry_time ASC, a.student_name ASC`,
            args: [sessionIdParam]
        });
    }

    const [summariesRes, reportsRes] = await Promise.all([
        db.execute({ sql: "SELECT * FROM daily_summaries WHERE class_name = ? AND date = ? ORDER BY student_name ASC", args: [cls, date] }),
        db.execute({
            sql: `SELECT id, class_name, date, saved_at, saved_by, source, device_code,
                         total_students, present_count, absent_count, late_count, early_exit_count, bathroom_trips, report_json
                  FROM class_daily_reports WHERE class_name = ? ORDER BY date DESC LIMIT 30`,
            args: [cls]
        })
    ]);

    res.json({
        role: req.user?.role || 'docente',
        isAdmin,
        courses: myCourses,
        activeSession: visibleActive,
        selectedSessionId: sessionIdParam,
        sessions: sessionsVisible,
        records: recsRes.rows,
        summaries: summariesRes.rows,
        courseHours: await computeCoursesHoursMap(myCourses.map(c => Number(c.id))),
        dailyReports: reportsRes.rows.map(row => ({
            ...row,
            id: Number(row.id),
            report: (() => { try { return JSON.parse(row.report_json); } catch (e) { return null; } })()
        })),
        webhookConfigured: Boolean(String(process.env.ARCHIVE_WEBHOOK_URL || '').trim())
    });
});

app.post('/api/afternoon/sessions/start', requireStaff, async (req, res) => {
    const courseId = Number(req.body.course_id || 0);
    if (!courseId) {
        return res.status(400).json({ error: "Seleziona un corso approvato dalla Dirigente (creato dall'Admin)" });
    }
    const course = (await db.execute({ sql: "SELECT * FROM courses WHERE id = ? AND COALESCE(active, 1) = 1", args: [courseId] })).rows[0];
    if (!course) return res.status(404).json({ error: 'Corso non trovato o disattivato' });

    if (!['admin', 'dirigente'].includes(req.user.role)) {
        const assigned = await db.execute({
            sql: "SELECT 1 FROM course_teachers WHERE course_id = ? AND teacher_id = ?",
            args: [courseId, Number(req.user.id)]
        });
        if (assigned.rows.length === 0) {
            return res.status(403).json({ error: "Solo i docenti assegnati a questo corso (o l'Admin) possono avviare l'appello pomeridiano" });
        }
    }

    const today = romeDate();
    const nowTime = romeTime();

    await db.execute({
        sql: "UPDATE afternoon_sessions SET active = 0, closed_at = ? WHERE active = 1 AND date = ? AND course_id = ?",
        args: [nowTime, today, courseId]
    });

    const ins = await db.execute({
        sql: "INSERT INTO afternoon_sessions (class_name, date, title, active, opened_by, opened_at, course_id) VALUES ('ALL', ?, ?, 1, ?, ?, ?)",
        args: [today, course.title, req.user.name, nowTime, courseId]
    });
    const session = (await db.execute({ sql: "SELECT * FROM afternoon_sessions WHERE id = ?", args: [Number(ins.lastInsertRowid)] })).rows[0];
    await logAudit(req, 'AFTERNOON_SESSION_START', course.title, `Aperto appello pomeridiano per corso #${courseId}`);
    res.json({ ok: true, session });
});

app.post('/api/afternoon/sessions/stop', requireStaff, async (req, res) => {
    const sid = Number(req.body.session_id || 0);
    const cls = String(req.body.class_name || '').trim().toUpperCase();
    const nowTime = romeTime();
    if (sid) {
        await db.execute({ sql: "UPDATE afternoon_sessions SET active = 0, closed_at = ? WHERE id = ?", args: [nowTime, sid] });
        await db.execute({ sql: "UPDATE afternoon_attendance SET exit_time = ? WHERE session_id = ? AND exit_time IS NULL", args: [nowTime, sid] });
    } else if (cls) {
        const active = await getActiveAfternoonSession(cls);
        if (active) {
            await db.execute({ sql: "UPDATE afternoon_sessions SET active = 0, closed_at = ? WHERE id = ?", args: [nowTime, Number(active.id)] });
            await db.execute({ sql: "UPDATE afternoon_attendance SET exit_time = ? WHERE session_id = ? AND exit_time IS NULL", args: [nowTime, Number(active.id)] });
        }
    }
    await logAudit(req, 'AFTERNOON_SESSION_STOP', cls || `session:${sid}`, 'Sessione pomeridiana chiusa');
    res.json({ ok: true });
});

app.post('/api/afternoon/manual', requireStaff, async (req, res) => {
    const { session_id, student_id, room_type = 'classe', room_label, action = 'in' } = req.body;
    const sid = Number(session_id || 0);
    const stuId = Number(student_id || 0);
    if (!sid || !stuId) return res.status(400).json({ error: 'session_id e student_id obbligatori' });

    const stu = (await db.execute({ sql: "SELECT id, full_name, class_name FROM users WHERE id = ?", args: [stuId] })).rows[0];
    if (!stu) return res.status(404).json({ error: 'Studente non trovato' });
    const sess = (await db.execute({ sql: "SELECT * FROM afternoon_sessions WHERE id = ?", args: [sid] })).rows[0];
    if (!sess) return res.status(404).json({ error: 'Sessione non trovata' });

    const rType = room_type === 'laboratorio' ? 'laboratorio' : 'classe';
    const rLabel = String(room_label || (rType === 'laboratorio' ? 'Laboratorio' : `Aula ${stu.class_name || ''}`)).trim();
    const nowTime = romeTime();
    const nowMs = Date.now();

    if (action === 'out') {
        await db.execute({ sql: "UPDATE afternoon_attendance SET exit_time = ?, updated_ts = ? WHERE session_id = ? AND student_id = ?", args: [nowTime, nowMs, sid, stuId] });
    } else if (action === 'switch_room') {
        await db.execute({ sql: "UPDATE afternoon_attendance SET room_type = ?, room_label = ?, updated_ts = ? WHERE session_id = ? AND student_id = ?", args: [rType, rLabel, nowMs, sid, stuId] });
    } else {
        await db.execute({
            sql: `INSERT INTO afternoon_attendance (session_id, student_id, student_name, class_name, date, entry_time, exit_time, room_type, room_label, device_code, updated_ts)
                  VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, 'MANUALE', ?)
                  ON CONFLICT(session_id, student_id) DO UPDATE SET
                    exit_time = NULL, room_type = excluded.room_type, room_label = excluded.room_label, updated_ts = excluded.updated_ts`,
            args: [sid, stuId, stu.full_name, stu.class_name || '', sess.date, nowTime, rType, rLabel, nowMs]
        });
    }
    res.json({ ok: true });
});

app.delete('/api/afternoon/records/:id', requireStaff, async (req, res) => {
    await db.execute({ sql: "DELETE FROM afternoon_attendance WHERE id = ?", args: [Number(req.params.id)] });
    res.json({ ok: true });
});

// Configurazione (classi, materie, disposizione banchi) letta dal database, solo dopo il login
app.get('/api/config', async (req, res) => {
    const r = await db.execute("SELECT key, value FROM app_config");
    const out = { schoolYear: '2026/2027', classes: [], subjects: [], layouts: {}, seatingModes: {} };
    for (const row of r.rows) {
        const v = JSON.parse(row.value);
        if (row.key === 'school_year') out.schoolYear = v;
        else if (row.key === 'classes') out.classes = v;
        else if (row.key === 'subjects') out.subjects = v;
        else if (row.key.startsWith('layout:')) out.layouts[row.key.slice(7)] = v;
        else if (row.key.startsWith('seating_mode:')) out.seatingModes[row.key.slice(13)] = Boolean(v?.enabled);
    }
    if (req.user && req.user.role === 'studente') {
        const mine = out.layouts[req.user.class_name];
        const myMode = Boolean(out.seatingModes[req.user.class_name]);
        out.classes = [];
        out.layouts = mine ? { [req.user.class_name]: mine } : {};
        out.seatingModes = { [req.user.class_name]: myMode };
    }
    res.json(out);
});
app.put('/api/config/:key', requireAdmin, async (req, res) => {
    await db.execute({ sql: "INSERT INTO app_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", args: [req.params.key, JSON.stringify(req.body.value)] });
    await logAudit(req, 'CONFIG_UPDATED', req.params.key, 'Aggiornamento app_config');
    res.json({ ok: true });
});

// Cassetta telefoni: 24 slot, il sensore (cella di carico) manda { slot, present }
app.get('/api/phones/:cls', async (req, res) => {
    if (req.user && req.user.role === 'studente' && req.user.class_name !== req.params.cls) {
        return res.status(403).json({ error: 'Accesso negato' });
    }
    const r = await db.execute({ sql: "SELECT slot, present, time FROM phone_slots WHERE class_name = ? AND date = ?", args: [req.params.cls, req.query.date || romeDate()] });
    res.json({ slots: r.rows });
});
app.post('/api/phones', requireStaff, async (req, res) => {
    const { class_name = '5AEE', slot, present } = req.body;
    const n = Number(slot);
    if (!(n >= 1 && n <= 24)) return res.status(400).json({ error: 'Slot non valido (1-24)' });
    await db.execute({
        sql: `INSERT INTO phone_slots (class_name, date, slot, present, time) VALUES (?, ?, ?, ?, ?)
              ON CONFLICT(class_name, date, slot) DO UPDATE SET present = excluded.present, time = excluded.time`,
        args: [class_name, req.body.date || romeDate(), n, present ? 1 : 0, romeTime()]
    });
    res.json({ ok: true });
});

// ================= ROTTE CODA BAGNO =================
app.post('/api/bathroom-queue/join', async (req, res) => {
    const { student_id, student_name, desk_id, class_name, booked_at } = req.body;
    if (req.user.role === 'studente') {
        if (Number(student_id) !== Number(req.user.id) || class_name !== req.user.class_name) {
            return res.status(403).json({ error: 'Puoi prenotare solo per il tuo account nella tua classe' });
        }
        const ex = await getAppConfigJson(`exam_mode:${class_name}`, { active: false, block_bathroom: false });
        if (ex?.active && ex?.block_bathroom) {
            return res.status(403).json({ error: 'Coda bagno sospesa dal docente durante la verifica in corso' });
        }
    }
    const exists = await db.execute({
        sql: "SELECT id FROM bathroom_queue WHERE student_id = ? AND class_name = ?",
        args: [student_id, class_name]
    });
    if (exists.rows.length > 0) return res.status(400).json({ error: 'Sei già in coda' });
    const inWc = await db.execute({ sql: "SELECT 1 FROM attendance WHERE student_id = ? AND date = ? AND status = 'bagno'", args: [student_id, romeDate()] });
    if (inWc.rows.length > 0) return res.status(400).json({ error: 'Sei già in bagno' });

    await db.execute({
        sql: "INSERT INTO bathroom_queue (student_id, student_name, desk_id, class_name, booked_at) VALUES (?, ?, ?, ?, ?)",
        args: [student_id, student_name, desk_id, class_name, booked_at || romeTime()]
    });
    res.json({ ok: true });
});

app.post('/api/bathroom-queue/remove', async (req, res) => {
    const { identifier, class_name } = req.body;
    if (req.user.role === 'studente') {
        await db.execute({
            sql: "DELETE FROM bathroom_queue WHERE student_id = ? AND class_name = ?",
            args: [req.user.id, class_name]
        });
        return res.json({ ok: true });
    }
    await db.execute({
        sql: "DELETE FROM bathroom_queue WHERE (id = ? OR student_id = ?) AND class_name = ?",
        args: [identifier, identifier, class_name]
    });
    res.json({ ok: true });
});

app.post('/api/bathroom-queue/clear', requireStaff, async (req, res) => {
    await db.execute({
        sql: "DELETE FROM bathroom_queue WHERE class_name = ?",
        args: [req.body.class_name]
    });
    res.json({ ok: true });
});

// Avvio uscita bagno per lo studente che è 1° in coda con bagno libero
app.post('/api/bathroom-queue/start', async (req, res) => {
    const cls = req.user.role === 'studente' ? req.user.class_name : req.body.class_name;
    const studentId = req.user.role === 'studente' ? req.user.id : Number(req.body.student_id);
    if (!cls || !studentId) return res.status(400).json({ error: 'Dati mancanti' });

    const date = romeDate();
    const time = romeTime();

    if (req.user.role === 'studente') {
        const occ = (await db.execute({
            sql: "SELECT student_id FROM attendance WHERE class_name = ? AND date = ? AND status = 'bagno'",
            args: [cls, date]
        })).rows[0];
        if (occ) return res.status(409).json({ error: 'Il bagno è attualmente occupato' });

        const first = (await db.execute({
            sql: "SELECT student_id FROM bathroom_queue WHERE class_name = ? ORDER BY id ASC LIMIT 1",
            args: [cls]
        })).rows[0];
        if (!first || Number(first.student_id) !== Number(studentId)) {
            return res.status(403).json({ error: 'Non è ancora il tuo turno nella coda del bagno' });
        }
    }

    res.json(await applyStatus({ student_id: studentId, class_name: cls, date, status: 'bagno', time }));
});

// Conferma rientro dal bagno da parte dello studente attualmente uscito
app.post('/api/bathroom-queue/return', async (req, res) => {
    const cls = req.user.role === 'studente' ? req.user.class_name : req.body.class_name;
    const studentId = req.user.role === 'studente' ? req.user.id : Number(req.body.student_id);
    if (!cls || !studentId) return res.status(400).json({ error: 'Dati mancanti' });

    const date = romeDate();
    const time = romeTime();

    const cur = (await db.execute({
        sql: "SELECT status FROM attendance WHERE student_id = ? AND class_name = ? AND date = ?",
        args: [studentId, cls, date]
    })).rows[0];
    if (!cur || cur.status !== 'bagno') {
        return res.status(400).json({ error: 'Non risulti attualmente al bagno' });
    }

    res.json(await applyStatus({ student_id: studentId, class_name: cls, date, status: 'presente', time }));
});

// ================= ROTTE LABORATORIO & ARMADIO =================
app.get('/api/lab/state/:cls', async (req, res) => {
    const cls = req.params.cls;
    if (req.user && req.user.role === 'studente' && req.user.class_name !== cls) return res.status(403).json({ error: 'Accesso negato' });
    const today = romeDate();
    const [workbenches, students, inventory, activeLoans, historyLoans, benchLogs, labNodes, ticketsRes, bookingsRes] = await Promise.all([
        db.execute("SELECT * FROM lab_workbenches WHERE COALESCE(lab_id, 'misure') != 'legacy' ORDER BY CASE station_type WHEN 'bench' THEN 1 WHEN 'table' THEN 2 WHEN 'pc' THEN 3 ELSE 4 END, id ASC"),
        db.execute({ sql: "SELECT id, full_name, workbench_id, desk_id FROM users WHERE role = 'studente' AND class_name = ? AND COALESCE(archived, 0) = 0 ORDER BY full_name ASC", args: [cls] }),
        db.execute("SELECT * FROM lab_inventory ORDER BY id ASC"),
        db.execute({
            sql: `SELECT l.*, i.name as item_name 
                  FROM lab_loans l JOIN lab_inventory i ON l.item_id = i.id 
                  WHERE l.status = 'out' AND l.class_name = ? ORDER BY l.id DESC`,
            args: [cls]
        }),
        db.execute({ sql: "SELECT * FROM lab_loans WHERE class_name = ? ORDER BY id DESC LIMIT 30", args: [cls] }),
        db.execute({ sql: "SELECT * FROM lab_bench_logs WHERE class_name = ? AND date = ? ORDER BY id DESC LIMIT 40", args: [cls, today] }),
        db.execute("SELECT device_code, device_name, location, status, last_seen, is_dummy, device_type FROM esp_devices WHERE device_type IN ('lab_bench', 'lab_cabinet')"),
        db.execute("SELECT * FROM lab_tickets ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, id DESC LIMIT 50"),
        db.execute({ sql: "SELECT * FROM lab_bookings WHERE date >= ? ORDER BY date ASC, hour ASC LIMIT 40", args: [today] })
    ]);

    res.json({
        labs: LAB_CATALOG,
        workbenches: workbenches.rows,
        students: students.rows,
        inventory: inventory.rows,
        activeLoans: activeLoans.rows,
        historyLoans: historyLoans.rows,
        benchLogs: benchLogs.rows,
        labNodes: labNodes.rows,
        tickets: ticketsRes.rows,
        bookings: bookingsRes.rows
    });
});

// Assegnazione manuale gruppi ai banchi di laboratorio: SOLO DOCENTI & ADMIN
app.post('/api/lab/assign-bench', requireLabOperator, async (req, res) => {
    const studentId = Number(req.body.student_id);
    const workbenchId = req.body.workbench_id ? String(req.body.workbench_id).trim() : null;
    if (!studentId) return res.status(400).json({ error: 'Studente non specificato' });

    const stu = (await db.execute({ sql: "SELECT id, full_name, class_name FROM users WHERE id = ? AND role = 'studente'", args: [studentId] })).rows[0];
    if (!stu) return res.status(404).json({ error: 'Studente non trovato' });

    await db.execute({ sql: 'UPDATE users SET workbench_id = ? WHERE id = ?', args: [workbenchId, studentId] });
    await db.execute({
        sql: 'INSERT INTO lab_bench_logs (student_id, student_name, workbench_id, class_name, date, scanned_at, source) VALUES (?, ?, ?, ?, ?, ?, ?)',
        args: [stu.id, stu.full_name, workbenchId, stu.class_name, romeDate(), romeTime(), `manual:${req.user?.username || 'staff'}`]
    });
    res.json({ ok: true });
});

app.post('/api/lab/clear-benches', requireLabOperator, async (req, res) => {
    const cls = String(req.body.class_name || '').trim();
    if (!cls) return res.status(400).json({ error: 'Classe mancante' });
    await db.execute({ sql: "UPDATE users SET workbench_id = NULL WHERE role = 'studente' AND class_name = ? AND COALESCE(archived, 0) = 0", args: [cls] });
    await logAudit(req, 'LAB_BENCHES_CLEARED', cls, 'Tutti i banchi di laboratorio svuotati');
    res.json({ ok: true });
});

// Rilevamento automatico hardware (ESP32 + NFC sul singolo banco di laboratorio)
app.post('/api/lab/bench-scan', async (req, res) => {
    if (!isDevice(req)) return res.status(401).json({ error: 'Chiave dispositivo non valida' });
    const { nfc_uid, student_id, workbench_id, device_code, action = 'toggle' } = req.body;
    const uidUpper = nfc_uid ? normalizeNfcUid(nfc_uid) : '';
    if (uidUpper) {
        const pairOutcome = await tryHandlePairingScan(req, uidUpper, device_code, 'LAB');
        if (pairOutcome) return res.status(pairOutcome.status).json(pairOutcome.body);
    }
    if (!workbench_id) return res.status(400).json({ error: 'workbench_id richiesto (es. lab_banco_01)' });

    const q = uidUpper
        ? { sql: "SELECT id, full_name, class_name, workbench_id FROM users WHERE UPPER(nfc_uid) = ? AND role = 'studente' AND COALESCE(archived, 0) = 0", args: [uidUpper] }
        : { sql: "SELECT id, full_name, class_name, workbench_id FROM users WHERE id = ? AND role = 'studente' AND COALESCE(archived, 0) = 0", args: [Number(student_id)] };
    const stu = (await db.execute(q)).rows[0];
    if (!stu) {
        if (uidUpper) {
            await recordUnknownNfcScan(uidUpper, device_code, 'LAB');
            return res.status(404).json({ error: 'Tessera NFC sconosciuta salvata in Console Admin', captured: true, nfc_uid: uidUpper });
        }
        return res.status(404).json({ error: 'Studente / UID NFC non trovato' });
    }

    // Se è attivo un corso/rientro pomeridiano, registra automaticamente presenza in LABORATORIO!
    const afternoonLabRes = await handleAfternoonScan({ stu, deviceCode: device_code, defaultClass: stu.class_name || '5AEE', forcedLab: true, workbenchId: workbench_id });
    if (afternoonLabRes) return res.json(afternoonLabRes);

    const nextBench = (action === 'checkout' || (action === 'toggle' && stu.workbench_id === workbench_id)) ? null : workbench_id;
    await db.execute({ sql: 'UPDATE users SET workbench_id = ? WHERE id = ?', args: [nextBench, stu.id] });
    await db.execute({
        sql: 'INSERT INTO lab_bench_logs (student_id, student_name, workbench_id, class_name, date, scanned_at, source) VALUES (?, ?, ?, ?, ?, ?, ?)',
        args: [stu.id, stu.full_name, nextBench, stu.class_name, romeDate(), romeTime(), `nfc:${device_code || 'esp32'}`]
    });
    if (device_code) {
        await db.execute({ sql: "UPDATE esp_devices SET last_seen = ?, is_dummy = 0 WHERE device_code = ?", args: [Date.now(), String(device_code)] }).catch(() => {});
    }
    res.json({ ok: true, student: stu.full_name, class_name: stu.class_name, workbench_id: nextBench });
});

app.post('/api/lab/checkout', async (req, res) => {
    const { item_id, workbench_id } = req.body;
    const cls = req.user?.role === 'studente' ? req.user.class_name : (req.body.class_name || '5AEE');
    if (req.user?.role === 'studente' && req.body.class_name && req.body.class_name !== req.user.class_name) {
        return res.status(403).json({ error: 'Puoi operare solo sulla tua classe' });
    }

    const r = await db.execute({ sql: "SELECT * FROM lab_inventory WHERE id = ?", args: [item_id] });
    const item = r.rows[0];
    if (!item) return res.status(404).json({ error: 'Componente non trovato' });

    // Decremento atomico: impedisce scorte negative in caso di richieste concorrenti
    const dec = await db.execute({
        sql: "UPDATE lab_inventory SET available_qty = available_qty - 1 WHERE id = ? AND available_qty > 0",
        args: [item_id]
    });
    if (!dec.rowsAffected) {
        return res.status(409).json({ error: 'Componente esaurito nell\'armadio' });
    }

    // Trova il primo numero di unità libero (evita etichette duplicate)
    const active = await db.execute({
        sql: "SELECT unit_label FROM lab_loans WHERE item_id = ? AND status = 'out'",
        args: [item_id]
    });
    const usedNums = new Set(
        active.rows.map(row => {
            const m = String(row.unit_label || '').match(/#(\d+)\)$/);
            return m ? Number(m[1]) : 0;
        })
    );
    let unitNum = 1;
    while (usedNums.has(unitNum)) unitNum++;

    const unitLabel = `${item.name} (#${unitNum})`;
    const nowTime = romeTime();
    const studentName = req.user ? req.user.name : 'Operatore';

    await db.execute({
        sql: "INSERT INTO lab_loans (item_id, unit_label, workbench_id, student_name, class_name, taken_at, status) VALUES (?, ?, ?, ?, ?, ?, 'out')",
        args: [item_id, unitLabel, workbench_id, studentName, cls, nowTime]
    });

    res.json({ ok: true, unitLabel, benchId: workbench_id });
});

app.post('/api/lab/checkin', async (req, res) => {
    const { loan_id } = req.body;
    const r = await db.execute({ sql: "SELECT * FROM lab_loans WHERE id = ? AND status = 'out'", args: [loan_id] });
    const loan = r.rows[0];
    if (!loan) return res.status(404).json({ error: 'Prestito già rientrato' });
    if (req.user?.role === 'studente' && loan.class_name !== req.user.class_name) {
        return res.status(403).json({ error: 'Puoi restituire solo componenti della tua classe' });
    }

    const nowTime = romeTime();
    // Chiusura atomica: impedisce doppio incremento di available_qty su click simultanei
    const upd = await db.execute({
        sql: "UPDATE lab_loans SET status = 'returned', returned_at = ? WHERE id = ? AND status = 'out'",
        args: [nowTime, loan_id]
    });
    if (!upd.rowsAffected) {
        return res.status(409).json({ error: 'Prestito già chiuso' });
    }
    await db.execute({
        sql: "UPDATE lab_inventory SET available_qty = MIN(MAX(0, total_qty - COALESCE(broken_qty, 0)), available_qty + 1) WHERE id = ?",
        args: [loan.item_id]
    });

    res.json({ ok: true, unitLabel: loan.unit_label });
});

app.post('/api/lab/inventory', requireLabOperator, async (req, res) => {
    const name = String(req.body.name || '').trim();
    const model = String(req.body.model || '').trim() || null;
    const shelf = String(req.body.shelf_position || 'Ripiano A1').trim();
    const total = Math.max(1, Math.min(200, Number(req.body.total_qty) || 1));
    let code = String(req.body.item_code || '').trim().toUpperCase();
    if (!name || name.length < 2) return res.status(400).json({ error: 'Inserisci il nome dello strumento/componente' });
    if (!code) {
        const clean = name.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 5) || 'ITEM';
        code = `${clean}-${String(Date.now()).slice(-3)}`;
    }
    try {
        await db.execute({
            sql: 'INSERT INTO lab_inventory (item_code, name, model, shelf_position, total_qty, available_qty) VALUES (?, ?, ?, ?, ?, ?)',
            args: [code, name, model, shelf, total, total]
        });
        await logAudit(req, 'LAB_INVENTORY_ADDED', code, `${name}${model ? ' (' + model + ')' : ''} x${total}`);
        res.json({ ok: true, item_code: code });
    } catch (e) {
        return res.status(409).json({ error: `Codice ${code} già presente in inventario` });
    }
});

// Proxy same-origin strettamente limitato al visualizzatore Orbitvu 360 del multimetro UNI-T UT-890C
const ORBITVU_UPSTREAM = 'https://shopdelta.eu';
const ORBITVU_REFERER = 'https://shopdelta.eu/multimetro-ut-890c-uni-t_l5_p16657.html';

function sanitizeOrbitvuPath(raw) {
    const clean = String(raw || '').replace(/^\/+/, '');
    if (!clean || clean.length > 180 || clean.includes('..') || clean.includes('\\') || !/^[a-zA-Z0-9._\/-]+$/.test(clean)) {
        return null;
    }
    return clean;
}

function guessOrbitvuMime(pathStr) {
    const low = pathStr.toLowerCase();
    if (low.endsWith('.js')) return 'application/javascript; charset=utf-8';
    if (low.endsWith('.css')) return 'text/css; charset=utf-8';
    if (low.endsWith('.xml')) return 'application/xml; charset=utf-8';
    if (low.endsWith('.json')) return 'application/json; charset=utf-8';
    if (low.endsWith('.jpg') || low.endsWith('.jpeg')) return 'image/jpeg';
    if (low.endsWith('.png')) return 'image/png';
    if (low.endsWith('.gif')) return 'image/gif';
    if (low.endsWith('.svg')) return 'image/svg+xml';
    if (low.endsWith('.webp')) return 'image/webp';
    return 'application/octet-stream';
}

async function proxyOrbitvuResource(upstreamPath, res) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    try {
        const up = await fetch(`${ORBITVU_UPSTREAM}/${upstreamPath}`, {
            method: 'GET',
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                'Referer': ORBITVU_REFERER,
                'Accept': '*/*'
            },
            signal: ctrl.signal
        });
        if (!up.ok) return res.status(up.status).end();
        const buf = Buffer.from(await up.arrayBuffer());
        res.setHeader('Content-Type', up.headers.get('content-type') || guessOrbitvuMime(upstreamPath));
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.send(buf);
    } catch (e) {
        res.status(502).end();
    } finally {
        clearTimeout(timer);
    }
}

app.get('/api/lab/orbitvu/probe/ut-890c', async (req, res) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    try {
        const up = await fetch(`${ORBITVU_UPSTREAM}/360viewer_html5/orbitvu.js`, {
            method: 'GET',
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                'Referer': ORBITVU_REFERER
            },
            signal: ctrl.signal
        });
        const ct = String(up.headers.get('content-type') || '').toLowerCase();
        const ok = Boolean(up.ok && !ct.includes('text/html'));
        res.json({ ok });
    } catch (e) {
        res.json({ ok: false });
    } finally {
        clearTimeout(timer);
    }
});

app.get(/^\/api\/lab\/orbitvu\/asset\/(.+)$/, async (req, res) => {
    const sub = sanitizeOrbitvuPath(req.params[0]);
    if (!sub) return res.status(400).end();
    await proxyOrbitvuResource(`360viewer_html5/${sub}`, res);
});

app.get(/^\/api\/lab\/orbitvu\/ut-890c\/(.+)$/, async (req, res) => {
    const sub = sanitizeOrbitvuPath(req.params[0]);
    if (!sub) return res.status(400).end();
    await proxyOrbitvuResource(`shop_image/360view/ut-890c/${sub}`, res);
});

// ================= ROTTE FIRME, AGENDA, VOTI, NOTE & ESP32 =================
app.post('/api/signatures', requireStaff, async (req, res) => {
    const { date, hour, subject, topic, class_name } = req.body;
    await db.execute({
        sql: "INSERT INTO signatures (class_name, date, hour, subject, topic, teacher) VALUES (?, ?, ?, ?, ?, ?)",
        args: [class_name, date, hour, subject, topic, req.user ? req.user.name : 'Docente']
    });
    res.json({ ok: true });
});

app.delete('/api/signatures/:id', requireStaff, async (req, res) => {
    await db.execute({ sql: "DELETE FROM signatures WHERE id = ?", args: [req.params.id] });
    res.json({ ok: true });
});

app.post('/api/agenda', requireStaff, async (req, res) => {
    const { date, subject, type, description, class_name } = req.body;
    const finalType = ALLOWED_AGENDA_TYPES.has(type) ? type : classifyAgendaHeuristic(description, subject);
    await db.execute({
        sql: "INSERT INTO agenda (class_name, date, subject, type, description, source) VALUES (?, ?, ?, ?, ?, 'local')",
        args: [class_name, date, subject, finalType, description]
    });
    res.json({ ok: true, type: finalType });
});

app.put('/api/agenda/:id', requireStaff, async (req, res) => {
    const nextType = String(req.body.type || '').trim().toLowerCase();
    if (!ALLOWED_AGENDA_TYPES.has(nextType)) return res.status(400).json({ error: 'Categoria agenda non valida' });
    await db.execute({ sql: 'UPDATE agenda SET type = ? WHERE id = ?', args: [nextType, req.params.id] });
    res.json({ ok: true, type: nextType });
});

app.post('/api/agenda/reclassify', requireStaff, async (req, res) => {
    const cls = String(req.body.class_name || '').trim();
    const r = cls
        ? await db.execute({ sql: 'SELECT id, subject, description, type FROM agenda WHERE class_name = ?', args: [cls] })
        : await db.execute('SELECT id, subject, description, type FROM agenda');

    const rows = r.rows;
    if (rows.length === 0) return res.json({ ok: true, updated: 0, total: 0, ai_used: false });

    const predicted = await classifyAgendaWithOptionalAI(rows.map((x, idx) => ({
        idx,
        subject: x.subject,
        description: x.description,
        evtCode: ''
    })));

    let updated = 0;
    const queries = [];
    rows.forEach((row, i) => {
        const nextT = predicted[i];
        if (nextT && nextT !== row.type) {
            queries.push({ sql: 'UPDATE agenda SET type = ? WHERE id = ?', args: [nextT, row.id] });
            updated++;
        }
    });
    if (queries.length > 0) await db.batch(queries, 'write');
    const aiUsed = Boolean((process.env.GEMINI_API_KEY || '').trim() || (process.env.LLM_API_URL || '').trim());
    await logAudit(req, 'AGENDA_RECLASSIFIED', cls || 'ALL', `riclassificati=${updated}/${rows.length}, llm=${aiUsed}`);
    res.json({ ok: true, updated, total: rows.length, ai_used: aiUsed });
});

app.delete('/api/agenda/:id', requireStaff, async (req, res) => {
    await db.execute({ sql: "DELETE FROM agenda WHERE id = ?", args: [req.params.id] });
    res.json({ ok: true });
});

app.post('/api/grades', requireStaff, async (req, res) => {
    const { student_id, subject, value, type, date, class_id } = req.body;
    await db.execute({
        sql: "INSERT INTO grades (student_id, class_name, subject, value, type, date) VALUES (?, ?, ?, ?, ?, ?)",
        args: [student_id, class_id, subject, value, type, date]
    });
    res.json({ ok: true });
});

app.delete('/api/grades/:id', requireStaff, async (req, res) => {
    await db.execute({ sql: "DELETE FROM grades WHERE id = ?", args: [req.params.id] });
    res.json({ ok: true });
});

app.post('/api/notes', requireStaff, async (req, res) => {
    const { student_id, text, type, date, class_id } = req.body;
    await db.execute({
        sql: "INSERT INTO notes (student_id, class_name, text, type, date, teacher) VALUES (?, ?, ?, ?, ?, ?)",
        args: [student_id, class_id, text, type, date, req.user ? req.user.name : 'Docente']
    });
    res.json({ ok: true });
});

app.delete('/api/notes/:id', requireStaff, async (req, res) => {
    await db.execute({ sql: "DELETE FROM notes WHERE id = ?", args: [req.params.id] });
    res.json({ ok: true });
});

// ================= MULTI-FLOTTA ESP32 REALE (HEARTBEAT, PROVISIONING, COMANDI) =================
const STALE_THRESHOLD_MS = 8 * 1000;   // 8 secondi senza heartbeat -> segnale in ritardo
const OFFLINE_THRESHOLD_MS = 14 * 1000; // 14 secondi senza heartbeat -> OFFLINE immediato

app.post('/api/devices/heartbeat', async (req, res) => {
    if (!isDevice(req)) return res.status(401).json({ error: 'Chiave dispositivo non valida' });
    const code = String(req.body.device_code || '').trim().toUpperCase();
    if (!code) return res.status(400).json({ error: 'device_code obbligatorio' });

    const now = Date.now();
    const cur = (await db.execute({ sql: 'SELECT * FROM esp_devices WHERE device_code = ?', args: [code] })).rows[0];
    const pendingCmd = cur?.pending_command || null;
    const reqTampered = req.body.is_tampered ? 1 : 0;
    const wasTampered = Boolean(cur && Number(cur.is_tampered) === 1);
    const tampered = pendingCmd === 'CLEAR_TAMPER' ? 0 : (reqTampered || wasTampered ? 1 : 0);
    const status = tampered ? 'tamper' : 'online';

    const name = String(req.body.device_name || cur?.device_name || code).trim();
    const location = String(req.body.location || cur?.location || 'Da assegnare').trim();
    const fleetId = String(req.body.fleet_id || cur?.fleet_id || 'FLOTTA-AULE').trim().toUpperCase();
    const devType = String(req.body.device_type || cur?.device_type || 'door_nfc').trim();
    const clsName = req.body.class_name !== undefined ? String(req.body.class_name || '').trim() : (cur?.class_name || '5AEE');
    const battLvl = req.body.battery_level !== undefined ? Number(req.body.battery_level) : Number(cur?.battery_level ?? 100);
    const battV = req.body.battery_voltage !== undefined ? Number(req.body.battery_voltage) : Number(cur?.battery_voltage ?? 4.15);
    const rssi = req.body.rssi !== undefined ? Number(req.body.rssi) : Number(cur?.rssi ?? -60);
    const fw = String(req.body.fw_version || cur?.fw_version || '1.0.0').trim();
    const ip = String(req.body.ip_address || getClientIp(req)).trim().slice(0, 64);
    const uptime = req.body.uptime_sec !== undefined ? Number(req.body.uptime_sec) : Number(cur?.uptime_sec ?? 0);
    const heap = req.body.free_heap !== undefined ? Number(req.body.free_heap) : Number(cur?.free_heap ?? 0);

    let prevTelem = {};
    try { prevTelem = cur?.telemetry_json ? JSON.parse(cur.telemetry_json) : {}; } catch (e) { prevTelem = {}; }

    const chipTempC = (req.body.chip_temp_c !== undefined && req.body.chip_temp_c !== null) ? Number(req.body.chip_temp_c) : (cur?.chip_temp_c ?? null);
    const hallValue = (req.body.hall_value !== undefined && req.body.hall_value !== null) ? Number(req.body.hall_value) : (cur?.hall_value ?? null);
    const resetReason = req.body.reset_reason !== undefined ? String(req.body.reset_reason).slice(0, 40) : (cur?.reset_reason || null);
    const tamperReason = tampered
        ? (String(req.body.tamper_reason || cur?.tamper_reason || 'MANOMISSIONE_RILEVATA').slice(0, 80))
        : null;

    const powerSource = String(
        req.body.power_source || prevTelem.power_source || (battV >= 4.45 ? 'USB' : 'BATTERY')
    ).trim().toUpperCase().slice(0, 16);
    const adcSenseEnabled = req.body.adc_sense_enabled !== undefined ? Boolean(req.body.adc_sense_enabled) : Boolean(prevTelem.adc_sense_enabled);
    const heapSize = req.body.heap_size !== undefined ? Number(req.body.heap_size) : (prevTelem.heap_size ?? null);
    const maxAllocHeap = req.body.max_alloc_heap !== undefined ? Number(req.body.max_alloc_heap) : (prevTelem.max_alloc_heap ?? null);
    const httpLatencyMs = req.body.http_latency_ms !== undefined ? Number(req.body.http_latency_ms) : (prevTelem.http_latency_ms ?? null);

    // Rolling history degli ultimi 24 campioni per grafici sparkline in tempo reale
    const prevHist = Array.isArray(prevTelem.history) ? prevTelem.history : [];
    const sampleTime = new Date().toLocaleTimeString('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const nextHist = [...prevHist.slice(-23), {
        t: sampleTime,
        temp: chipTempC !== null ? Math.round(chipTempC * 10) / 10 : null,
        rssi: Number.isFinite(rssi) ? rssi : null,
        v: Number.isFinite(battV) ? Math.round(battV * 100) / 100 : null,
        heap_kb: heap > 0 ? Math.round(heap / 1024) : null,
        lat: httpLatencyMs !== null && Number.isFinite(httpLatencyMs) ? Math.round(httpLatencyMs) : null
    }];

    const telemetryObj = {
        chip_temp_c: chipTempC,
        hall_value: hallValue,
        reset_reason: resetReason,
        power_source: powerSource,
        adc_sense_enabled: adcSenseEnabled,
        battery_voltage: battV,
        battery_level: battLvl,
        rssi_delta: req.body.rssi_delta !== undefined ? Number(req.body.rssi_delta) : (prevTelem.rssi_delta ?? null),
        wifi_ssid: req.body.wifi_ssid !== undefined ? String(req.body.wifi_ssid).slice(0, 48) : (prevTelem.wifi_ssid || null),
        wifi_channel: req.body.wifi_channel !== undefined ? Number(req.body.wifi_channel) : (prevTelem.wifi_channel ?? null),
        mac_addr: req.body.mac_addr !== undefined ? String(req.body.mac_addr).slice(0, 24) : (prevTelem.mac_addr || null),
        local_ip: req.body.local_ip !== undefined ? String(req.body.local_ip).slice(0, 32) : (prevTelem.local_ip || null),
        wifi_reconnects: req.body.wifi_reconnects !== undefined ? Number(req.body.wifi_reconnects) : (prevTelem.wifi_reconnects ?? 0),
        http_latency_ms: httpLatencyMs,
        pn532_ok: req.body.pn532_ok !== undefined ? Boolean(req.body.pn532_ok) : (prevTelem.pn532_ok ?? null),
        pn532_fw: req.body.pn532_fw !== undefined ? String(req.body.pn532_fw).slice(0, 24) : (prevTelem.pn532_fw || null),
        nfc_scans: req.body.nfc_scans !== undefined ? Number(req.body.nfc_scans) : (prevTelem.nfc_scans ?? 0),
        cpu_mhz: req.body.cpu_mhz !== undefined ? Number(req.body.cpu_mhz) : (prevTelem.cpu_mhz ?? null),
        heap_size: heapSize,
        free_heap: heap,
        min_free_heap: req.body.min_free_heap !== undefined ? Number(req.body.min_free_heap) : (prevTelem.min_free_heap ?? null),
        max_alloc_heap: maxAllocHeap,
        flash_mb: req.body.flash_mb !== undefined ? Number(req.body.flash_mb) : (prevTelem.flash_mb ?? null),
        chip_model: req.body.chip_model !== undefined ? String(req.body.chip_model).slice(0, 32) : (prevTelem.chip_model || null),
        chip_rev: req.body.chip_rev !== undefined ? Number(req.body.chip_rev) : (prevTelem.chip_rev ?? null),
        sdk_ver: req.body.sdk_ver !== undefined ? String(req.body.sdk_ver).slice(0, 32) : (prevTelem.sdk_ver || null),
        touch_val: req.body.touch_val !== undefined ? Number(req.body.touch_val) : (prevTelem.touch_val ?? null),
        offline_queue_count: req.body.offline_queue_count !== undefined ? Number(req.body.offline_queue_count) : (prevTelem.offline_queue_count ?? 0),
        fs_used_kb: req.body.fs_used_kb !== undefined ? Number(req.body.fs_used_kb) : (prevTelem.fs_used_kb ?? null),
        fs_total_kb: req.body.fs_total_kb !== undefined ? Number(req.body.fs_total_kb) : (prevTelem.fs_total_kb ?? null),
        tamper_reason: tamperReason,
        history: nextHist
    };

    await db.execute({
        sql: `INSERT INTO esp_devices
              (device_code, device_name, location, status, battery_level, battery_voltage, rssi, is_tampered, fleet_id, device_type, class_name, ip_address, fw_version, last_seen, uptime_sec, free_heap, chip_temp_c, hall_value, reset_reason, tamper_reason, telemetry_json, pending_command, is_dummy)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0)
              ON CONFLICT(device_code) DO UPDATE SET
                device_name = excluded.device_name,
                location = excluded.location,
                status = excluded.status,
                battery_level = excluded.battery_level,
                battery_voltage = excluded.battery_voltage,
                rssi = excluded.rssi,
                is_tampered = excluded.is_tampered,
                fleet_id = excluded.fleet_id,
                device_type = excluded.device_type,
                class_name = excluded.class_name,
                ip_address = excluded.ip_address,
                fw_version = excluded.fw_version,
                last_seen = excluded.last_seen,
                uptime_sec = excluded.uptime_sec,
                free_heap = excluded.free_heap,
                chip_temp_c = excluded.chip_temp_c,
                hall_value = excluded.hall_value,
                reset_reason = excluded.reset_reason,
                tamper_reason = excluded.tamper_reason,
                telemetry_json = excluded.telemetry_json,
                pending_command = NULL,
                is_dummy = 0`,
        args: [code, name, location, status, battLvl, battV, rssi, tampered, fleetId, devType, clsName, ip, fw, now, uptime, heap, chipTempC, hallValue, resetReason, tamperReason, JSON.stringify(telemetryObj)]
    });

    if (tampered && !wasTampered) {
        await logAudit(req, 'DEVICE_TAMPER_REAL', code, `ALLARME ANTIFURTO su ${name} (${location}) — Motivo: ${tamperReason || 'manomissione'}`);
    }
    if (tampered && !wasTampered) {
        await db.execute({
            sql: "INSERT INTO emergency_incidents (incident_type, class_name, source, triggered_at, triggered_ts, status, summary) VALUES ('tamper', ?, ?, ?, ?, 'active', ?)",
            args: [clsName || '5AEE', `ESP32 ${code}`, romeDateTime(), now, `Manomissione ${name} (${location}): ${tamperReason || 'rimozione rilevata'}`]
        }).catch(() => {});
    }

    // Feedback fisico live da mostrare su LED RGB / OLED / Buzzer dell'ESP32
    const today = romeDate();
    const targetCls = clsName || '5AEE';
    const [exMode, emMode, wcOcc, wcQ, labOut, nfcPair, dayCtrl, activeAf, pendExitRes, todayRepRes] = await Promise.all([
        getAppConfigJson(`exam_mode:${targetCls}`, { active: false }),
        getEffectiveEmergencyState(targetCls),
        db.execute({ sql: "SELECT u.full_name FROM attendance a JOIN users u ON a.student_id = u.id WHERE a.class_name = ? AND a.date = ? AND a.status = 'bagno' LIMIT 1", args: [targetCls, today] }),
        db.execute({ sql: "SELECT COUNT(*) as c FROM bathroom_queue WHERE class_name = ?", args: [targetCls] }),
        db.execute({ sql: "SELECT COUNT(*) as c FROM lab_loans WHERE class_name = ? AND status = 'out'", args: [targetCls] }),
        getActiveNfcPairing(),
        getDayControl(targetCls),
        getActiveAfternoonSession(targetCls),
        db.execute({ sql: "SELECT COUNT(*) as c FROM early_exit_requests WHERE date = ? AND status = 'pending'", args: [today] }),
        db.execute({ sql: "SELECT id FROM class_daily_reports WHERE class_name = ? AND date = ? LIMIT 1", args: [targetCls, today] })
    ]);
    const clockInfo = getRomeClockInfo();
    const isDismissalNow = Boolean(dayCtrl.simulate_home_exit || (!dayCtrl.admin_test_mode && clockInfo.isAutoDismissal));

    // SALVATAGGIO AUTOMATICO AUTONOMO STORICO GIORNATA DA ESP32 (Lun-Ven >= 13:35, Sab >= 12:45, fuori da Modalita' Test Admin)
    let dayArchivedToday = todayRepRes.rows.length > 0;
    let autoArchivedNow = false;
    if (!dayArchivedToday && !dayCtrl.admin_test_mode && clockInfo.isAutoArchiveTime && ['door_nfc', 'desk_nfc'].includes(devType)) {
        try {
            await buildAndSaveClassDailyReport({
                className: targetCls,
                date: today,
                lockTime: clockInfo.time,
                source: 'auto_esp32',
                deviceCode: code,
                savedBy: `ESP32 ${code}`,
                markPresentHome: true
            });
            await logAudit(req, 'AUTO_DAILY_REPORT_ESP32', targetCls, `Archiviazione automatica completata dal nodo ${code}`);
            dayArchivedToday = true;
            autoArchivedNow = true;
        } catch (e) {
            console.error('[AUTO ARCHIVE ESP32]', e);
        }
    }
    // Se il resoconto classe era gia' stato salvato ma le chat del giorno no (es. messaggi arrivati dopo), salva in autonomia!
    if (!dayCtrl.admin_test_mode && clockInfo.isAutoArchiveTime) {
        const chatArch = (await db.execute({ sql: "SELECT id FROM chat_daily_archives WHERE date = ? LIMIT 1", args: [today] })).rows[0];
        if (!chatArch) {
            await archiveDailyChats({ date: today, savedBy: `ESP32 ${code}`, source: 'auto_esp32' }).catch(() => {});
        }
    }

    const wcBusy = wcOcc.rows.length > 0;
    const emKind = emMode?.active ? (emMode.mode === 'drill' ? 'drill' : 'real') : null;
    const pairingForThis = Boolean(nfcPair && (!nfcPair.device_code || String(nfcPair.device_code).toUpperCase() === code));

    let scanMode = 'normal';
    if (pairingForThis) scanMode = 'pairing';
    else if (activeAf) scanMode = 'afternoon';
    else if (dayCtrl.day_locked) scanMode = 'locked';
    else if (isDismissalNow) scanMode = 'dismissal';

    const ledMode = emKind === 'real'
        ? 'RED_BLINK'
        : (emKind === 'drill'
            ? 'AMBER_BLINK'
            : (pairingForThis
                ? 'PAIRING_BLUE'
                : (activeAf
                    ? 'AFTERNOON_CYAN'
                    : (dayCtrl.day_locked
                        ? 'DAY_LOCKED'
                        : (isDismissalNow
                            ? 'DISMISSAL_AMBER'
                            : (exMode?.active ? 'AMBER_SOLID' : (wcBusy ? 'CYAN_PULSE' : 'GREEN_READY')))))));

    const otaCfg = pendingCmd === 'OTA_UPDATE' ? await getAppConfigJson('ota_config', null) : null;
    res.json({
        ok: true,
        command: pendingCmd,
        ota_url: (pendingCmd === 'OTA_UPDATE' && otaCfg?.url) ? String(otaCfg.url) : null,
        ota_version: (pendingCmd === 'OTA_UPDATE' && otaCfg?.version) ? String(otaCfg.version) : null,
        server_time: romeDateTime(),
        feedback: {
            class_name: targetCls,
            led_mode: ledMode,
            scan_mode: scanMode,
            pairing_active: pairingForThis,
            pairing_target: pairingForThis ? (nfcPair.target_name || '') : null,
            pending_exit_requests: Number(pendExitRes.rows[0]?.c || 0),
            afternoon_active: Boolean(activeAf),
            afternoon_title: activeAf ? activeAf.title : null,
            day_locked: Boolean(dayCtrl.day_locked),
            dismissal_active: isDismissalNow,
            day_archived_today: dayArchivedToday,
            auto_archived_now: autoArchivedNow,
            wc_occupied: wcBusy,
            wc_student: wcBusy ? wcOcc.rows[0].full_name : null,
            wc_queue_len: Number(wcQ.rows[0]?.c || 0),
            exam_active: Boolean(exMode?.active),
            emergency_active: Boolean(emMode?.active),
            emergency_mode: emKind,
            lab_out_count: Number(labOut.rows[0]?.c || 0)
        }
    });
});

app.get('/api/devices', requireAdmin, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const r = await db.execute("SELECT * FROM esp_devices WHERE COALESCE(is_dummy, 0) = 0 ORDER BY fleet_id ASC, device_code ASC");
    const now = Date.now();
    const devices = r.rows.map(d => {
        const lastSeen = d.last_seen ? Number(d.last_seen) : null;
        const ageMs = lastSeen ? Math.max(0, now - lastSeen) : null;
        const tampered = Number(d.is_tampered) === 1;
        let connection_state = 'offline';
        if (lastSeen && ageMs <= STALE_THRESHOLD_MS) connection_state = 'online';
        else if (lastSeen && ageMs <= OFFLINE_THRESHOLD_MS) connection_state = 'stale';
        const status = tampered ? 'tamper' : connection_state;
        let telemetry = {};
        try { telemetry = d.telemetry_json ? JSON.parse(d.telemetry_json) : {}; } catch (e) { telemetry = {}; }
        const lastSeenTime = lastSeen
            ? new Date(lastSeen).toLocaleTimeString('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit', second: '2-digit' })
            : null;
        return {
            ...d,
            is_dummy: false,
            is_tampered: tampered ? 1 : 0,
            last_seen: lastSeen,
            last_seen_time: lastSeenTime,
            seconds_ago: lastSeen ? Math.floor(ageMs / 1000) : null,
            connection_state,
            status,
            telemetry
        };
    });
    const fleets = [...new Set(devices.map(d => d.fleet_id || 'FLOTTA-AULE'))].sort();
    res.json({
        devices,
        fleets,
        server_time: romeDateTime(),
        stale_threshold_sec: Math.round(STALE_THRESHOLD_MS / 1000),
        offline_threshold_sec: Math.round(OFFLINE_THRESHOLD_MS / 1000)
    });
});

app.post('/api/devices/register', requireAdmin, async (req, res) => {
    const code = String(req.body.device_code || '').trim().toUpperCase();
    const name = String(req.body.device_name || '').trim();
    const fleetId = String(req.body.fleet_id || 'FLOTTA-AULE').trim().toUpperCase();
    const devType = String(req.body.device_type || 'door_nfc').trim();
    const className = String(req.body.class_name || '').trim();
    const location = String(req.body.location || 'Da posizionare').trim();
    if (!code || !name) return res.status(400).json({ error: 'Codice dispositivo e nome sono obbligatori' });

    await db.execute({
        sql: `INSERT INTO esp_devices (device_code, device_name, location, status, battery_level, battery_voltage, rssi, is_tampered, fleet_id, device_type, class_name, fw_version, last_seen, is_dummy)
              VALUES (?, ?, ?, 'offline', 100, 4.15, 0, 0, ?, ?, ?, '1.0.0', NULL, 0)
              ON CONFLICT(device_code) DO UPDATE SET
                device_name = excluded.device_name,
                location = excluded.location,
                fleet_id = excluded.fleet_id,
                device_type = excluded.device_type,
                class_name = excluded.class_name,
                is_dummy = 0`,
        args: [code, name, location, fleetId, devType, className]
    });
    await logAudit(req, 'DEVICE_REGISTERED', code, `${name} (${fleetId} · ${devType})`);
    res.json({ ok: true });
});

app.post('/api/devices/command', requireAdmin, async (req, res) => {
    const code = String(req.body.device_code || '').trim().toUpperCase();
    const command = String(req.body.command || '').trim().toUpperCase();
    if (!code || !['PING', 'REBOOT', 'BUZZER_TEST', 'CLEAR_TAMPER', 'TEST_TAMPER', 'OTA_UPDATE'].includes(command)) {
        return res.status(400).json({ error: 'Comando non valido' });
    }
    if (command === 'OTA_UPDATE') {
        const otaCfg = await getAppConfigJson('ota_config', null);
        if (!otaCfg || !otaCfg.url) {
            return res.status(400).json({ error: 'Configura prima URL e versione del firmware .bin nel pannello Aggiornamento OTA!' });
        }
        if (code === 'ALL') {
            await db.execute("UPDATE esp_devices SET pending_command = 'OTA_UPDATE' WHERE COALESCE(is_dummy, 0) = 0");
            await logAudit(req, 'DEVICE_OTA_ALL', 'ALL_ESP32', `OTA v${otaCfg.version || '?'} accodato su tutti i nodi`);
            return res.json({ ok: true, command, ota_version: otaCfg.version });
        }
    }
    if (command === 'CLEAR_TAMPER') {
        await db.execute({ sql: "UPDATE esp_devices SET is_tampered = 0, tamper_reason = NULL, status = 'online', pending_command = ? WHERE device_code = ?", args: [command, code] });
    } else if (command === 'TEST_TAMPER') {
        await db.execute({ sql: "UPDATE esp_devices SET is_tampered = 1, tamper_reason = 'TEST_ALLARME_ADMIN', status = 'tamper', pending_command = ? WHERE device_code = ?", args: [command, code] });
        await db.execute({
            sql: "INSERT INTO emergency_incidents (incident_type, class_name, source, triggered_at, triggered_ts, status, summary) VALUES ('tamper', '5AEE', ?, ?, ?, 'active', ?)",
            args: [`ESP32 ${code}`, romeDateTime(), Date.now(), `Test allarme antifurto su ${code}`]
        }).catch(() => {});
    } else {
        await db.execute({ sql: 'UPDATE esp_devices SET pending_command = ? WHERE device_code = ?', args: [command, code] });
    }
    await logAudit(req, 'DEVICE_COMMAND', code, `Comando accodato: ${command}`);
    res.json({ ok: true, command });
});

app.delete('/api/devices/:code', requireAdmin, async (req, res) => {
    const code = decodeURIComponent(req.params.code).toUpperCase();
    await db.execute({ sql: 'DELETE FROM esp_devices WHERE device_code = ?', args: [code] });
    await logAudit(req, 'DEVICE_DELETED', code, 'Nodo rimosso dalla flotta');
    res.json({ ok: true });
});

app.post('/api/devices/tamper', requireAdminOrDirigente, async (req, res) => {
    const code = String(req.body.device_code || '').trim().toUpperCase();
    const r = await db.execute({ sql: "SELECT is_tampered FROM esp_devices WHERE device_code = ?", args: [code] });
    if (r.rows[0]) {
        const next = Number(r.rows[0].is_tampered) ? 0 : 1;
        await db.execute({
            sql: "UPDATE esp_devices SET is_tampered = ?, tamper_reason = ?, status = ?, pending_command = ? WHERE device_code = ?",
            args: [next, next ? 'TEST_ALLARME_WEB' : null, next ? 'tamper' : 'online', next ? 'TEST_TAMPER' : 'CLEAR_TAMPER', code]
        });
        await logAudit(req, 'TAMPER_TOGGLE', code, next ? 'Allarme antifurto attivato (test)' : 'Allarme antifurto resettato');
    }
    res.json({ ok: true });
});

// ================= ALLARMI ANTIFURTO / TAMPER LIVE (SOLO ADMIN & DIRIGENTE) =================
app.get('/api/security/tamper-status', requireStaff, async (req, res) => {
    const [r, tScheds] = await Promise.all([
        db.execute("SELECT device_code, device_name, location, class_name, fleet_id, tamper_reason, chip_temp_c, hall_value, rssi, reset_reason, last_seen, telemetry_json FROM esp_devices WHERE is_tampered = 1 ORDER BY last_seen DESC"),
        getAppConfigJson('teacher_schedules', SEED_TEACHER_SCHEDULES)
    ]);
    const duty = evaluateTeacherDuty(req.user, tScheds);
    const alerts = r.rows.map(d => {
        let telem = null;
        try { telem = d.telemetry_json ? JSON.parse(d.telemetry_json) : null; } catch (e) {}
        return {
            device_code: d.device_code,
            device_name: d.device_name,
            location: d.location,
            class_name: d.class_name,
            fleet_id: d.fleet_id,
            tamper_reason: d.tamper_reason || 'MANOMISSIONE_RILEVATA',
            chip_temp_c: d.chip_temp_c,
            hall_value: d.hall_value,
            rssi: d.rssi,
            reset_reason: d.reset_reason,
            last_seen: d.last_seen ? Number(d.last_seen) : null,
            telemetry: telem
        };
    });
    const isAdminOrDir = req.user.role === 'admin' || req.user.role === 'dirigente';
    res.json({
        active: alerts.length > 0,
        count: alerts.length,
        alerts,
        on_duty_now: isAdminOrDir ? true : duty.on_duty_now,
        should_sound_siren: alerts.length > 0 && (isAdminOrDir || duty.on_duty_now),
        can_reset: isAdminOrDir
    });
});

app.post('/api/security/tamper-reset', requireAdminOrDirigente, async (req, res) => {
    const code = String(req.body.device_code || 'ALL').trim().toUpperCase();
    const nowStr = romeDateTime();
    if (code === 'ALL') {
        await db.execute("UPDATE esp_devices SET is_tampered = 0, tamper_reason = NULL, status = 'online', pending_command = 'CLEAR_TAMPER' WHERE is_tampered = 1");
        await db.execute({
            sql: "UPDATE emergency_incidents SET status = 'resolved', resolved_at = ?, declared_by = ? WHERE incident_type = 'tamper' AND status = 'active'",
            args: [nowStr, req.user.name]
        });
        await logAudit(req, 'TAMPER_ALARM_RESET_ALL', 'ALL_ESP32', `Tutti gli allarmi antifurto resettati da ${req.user.role} (${req.user.name})`);
    } else {
        await db.execute({
            sql: "UPDATE esp_devices SET is_tampered = 0, tamper_reason = NULL, status = 'online', pending_command = 'CLEAR_TAMPER' WHERE device_code = ?",
            args: [code]
        });
        await db.execute({
            sql: "UPDATE emergency_incidents SET status = 'resolved', resolved_at = ?, declared_by = ? WHERE incident_type = 'tamper' AND status = 'active' AND source LIKE ?",
            args: [nowStr, req.user.name, `%${code}%`]
        });
        await logAudit(req, 'TAMPER_ALARM_RESET', code, `Allarme antifurto resettato da ${req.user.role} (${req.user.name})`);
    }
    res.json({ ok: true });
});

// ================= CONTROLLO & RIAVVIO REMOTO ESP32 (ADMIN, DIRIGENTE & SOLI DOCENTI AUTORIZZATI) =================
app.get('/api/remote-devices', requireRemoteReboot, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const r = await db.execute("SELECT * FROM esp_devices WHERE COALESCE(is_dummy, 0) = 0 ORDER BY fleet_id ASC, device_code ASC");
    const now = Date.now();
    const devices = r.rows.map(d => {
        const isDummy = false;
        const lastSeen = d.last_seen ? Number(d.last_seen) : null;
        const ageMs = lastSeen ? Math.max(0, now - lastSeen) : null;
        const tampered = Number(d.is_tampered) === 1;
        let status = 'offline';
        if (tampered) status = 'tamper';
        else if (lastSeen && ageMs <= STALE_THRESHOLD_MS) status = 'online';
        else if (lastSeen && ageMs <= OFFLINE_THRESHOLD_MS) status = 'stale';
        return {
            device_code: d.device_code,
            device_name: d.device_name,
            fleet_id: d.fleet_id || 'FLOTTA-AULE',
            device_type: d.device_type || 'door_nfc',
            class_name: d.class_name || '',
            location: d.location || '',
            status,
            rssi: Number(d.rssi || 0),
            fw_version: d.fw_version || '--',
            pending_command: d.pending_command || null,
            last_seen: lastSeen,
            seconds_ago: lastSeen ? Math.max(0, Math.floor((now - lastSeen) / 1000)) : null,
            is_dummy: isDummy
        };
    });
    res.json({ devices });
});

app.post('/api/remote-devices/command', requireRemoteReboot, async (req, res) => {
    const code = String(req.body.device_code || '').trim().toUpperCase();
    const command = String(req.body.command || 'REBOOT').trim().toUpperCase();
    const allowed = (req.user.role === 'admin' || req.user.role === 'dirigente')
        ? ['REBOOT', 'PING', 'BUZZER_TEST', 'CLEAR_TAMPER']
        : ['REBOOT', 'PING', 'BUZZER_TEST'];
    if (!code || !allowed.includes(command)) {
        return res.status(400).json({ error: 'Comando non valido o non autorizzato per il tuo ruolo' });
    }
    const dev = (await db.execute({ sql: 'SELECT device_code, device_name, class_name FROM esp_devices WHERE device_code = ?', args: [code] })).rows[0];
    if (!dev) return res.status(404).json({ error: 'Dispositivo ESP32 non trovato' });

    if (command === 'CLEAR_TAMPER') {
        await db.execute({ sql: "UPDATE esp_devices SET is_tampered = 0, tamper_reason = NULL, status = 'online', pending_command = ? WHERE device_code = ?", args: [command, code] });
    } else {
        await db.execute({ sql: 'UPDATE esp_devices SET pending_command = ? WHERE device_code = ?', args: [command, code] });
    }
    await logAudit(req, `REMOTE_DEVICE_${command}`, code, `Comando ${command} inviato da ${req.user.role} (${req.user.name}) su ${dev.device_name}`);
    res.json({ ok: true, device_code: code, command });
});


// ================= MODALITÀ VERIFICA, EMERGENZA & BACHECA CIRCOLARI =================
app.post('/api/exam-mode', requireStaff, async (req, res) => {
    const cls = String(req.body.class_name || '').trim();
    if (!cls) return res.status(400).json({ error: 'Classe mancante' });
    const active = Boolean(req.body.active);
    const durationMin = Math.max(5, Math.min(240, Number(req.body.duration_min) || 60));
    const endsAt = active ? (Date.now() + durationMin * 60 * 1000) : null;
    const payload = {
        active,
        title: String(req.body.title || 'Verifica in Classe').trim().slice(0, 80),
        duration_min: durationMin,
        ends_at: endsAt,
        block_bathroom: Boolean(req.body.block_bathroom),
        started_by: req.user?.name || 'Docente'
    };
    await setAppConfigJson(`exam_mode:${cls}`, payload);
    await logAudit(req, active ? 'EXAM_MODE_ON' : 'EXAM_MODE_OFF', cls, active ? `${payload.title} (${durationMin}m, bloccoWC=${payload.block_bathroom})` : 'Modalità verifica terminata');
    res.json({ ok: true, examMode: payload });
});

async function getAllSchoolClassesList() {
    const depts = await getAppConfigJson('classes', SEED_CONFIG.classes);
    const list = [];
    for (const d of (depts || [])) {
        for (const c of (d.classes || [])) list.push(String(c).trim());
    }
    return list;
}

async function getEffectiveEmergencyState(cls = null) {
    const [globalEm, allClasses] = await Promise.all([
        getAppConfigJson('emergency_mode:ALL', null),
        getAllSchoolClassesList()
    ]);
    if (globalEm && globalEm.active) {
        const reports = (globalEm.class_reports && typeof globalEm.class_reports === 'object') ? globalEm.class_reports : {};
        return {
            ...globalEm,
            active: true,
            scope: 'school',
            class_name: 'ALL',
            class_reports: reports,
            reported_classes_count: Object.keys(reports).length,
            total_classes_count: allClasses.length,
            all_classes: allClasses,
            this_class_report: (cls && reports[cls]) ? reports[cls] : null
        };
    }
    if (cls && cls !== 'ALL') {
        const clsEm = await getAppConfigJson(`emergency_mode:${cls}`, null);
        if (clsEm && clsEm.active) {
            return {
                ...clsEm,
                active: true,
                scope: 'class',
                class_name: cls,
                class_reports: {},
                reported_classes_count: 0,
                total_classes_count: allClasses.length,
                all_classes: allClasses,
                this_class_report: null
            };
        }
    }
    return {
        active: false,
        scope: 'school',
        mode: null,
        triggered_at: null,
        started_ts: null,
        source: null,
        class_reports: {},
        reported_classes_count: 0,
        total_classes_count: allClasses.length,
        all_classes: allClasses,
        this_class_report: null
    };
}

app.post('/api/emergency/state', requireStaff, async (req, res) => {
    const cls = String(req.body.class_name || 'ALL').trim() || 'ALL';
    const active = Boolean(req.body.active);
    const actionReq = String(req.body.action || '').trim().toLowerCase(); // 'start_school' | 'class_report' | 'close_school'
    const isAdminOrDir = Boolean(isDevice(req) || (req.user && ['admin', 'dirigente'].includes(req.user.role)));

    if (active && !isAdminOrDir) {
        return res.status(403).json({ error: 'Le emergenze e le prove di istituto si attivano in automatico (EN54 / sensori) oppure dalla Dirigenza.' });
    }

    const curGlobal = await getAppConfigJson('emergency_mode:ALL', { active: false, mode: 'real', class_reports: {} });
    const nowTs = Date.now();
    const nowStr = romeDateTime();
    const nowTimeStr = romeTime();

    // 1. AVVIO EMERGENZA / PROVA DI EVACUAZIONE DELL'INTERO ISTITUTO
    if (active) {
        const mode = req.body.mode === 'drill' ? 'drill' : 'real';
        const isDrill = mode === 'drill';
        const srcLabel = String(req.body.source || (req.user?.role === 'dirigente' ? 'Dirigenza' : (req.user ? `web:${req.user.username}` : 'EN54'))).slice(0, 80);
        const ins = await db.execute({
            sql: "INSERT INTO emergency_incidents (incident_type, class_name, source, triggered_at, triggered_ts, status, summary) VALUES (?, 'INTERO ISTITUTO', ?, ?, ?, 'active', ?)",
            args: [
                isDrill ? 'emergency_drill' : 'emergency_real',
                srcLabel,
                nowStr,
                nowTs,
                isDrill ? `Prova di evacuazione — Intero Istituto (${srcLabel})` : `Evacuazione reale — Intero Istituto (${srcLabel})`
            ]
        });
        const incidentId = Number(ins.lastInsertRowid);
        const payload = {
            active: true,
            scope: 'school',
            class_name: 'ALL',
            origin_class: cls !== 'ALL' ? cls : 'ISTITUTO',
            mode,
            incident_id: incidentId,
            triggered_at: nowStr,
            started_ts: nowTs,
            source: srcLabel,
            class_reports: {}
        };
        await setAppConfigJson('emergency_mode:ALL', payload);
        await logAudit(req, isDrill ? 'EMERGENCY_DRILL_START' : 'EMERGENCY_REAL_START', 'INTERO ISTITUTO', isDrill ? `PROVA DI EVACUAZIONE INTERO ISTITUTO avviata (${srcLabel})` : `EVACUAZIONE REALE INTERO ISTITUTO avviata (${srcLabel})`);
        const fullState = await getEffectiveEmergencyState(cls !== 'ALL' ? cls : null);
        return res.json({ ok: true, emergencyState: fullState });
    }

    // 2. INVIO VERBALE CLASSE E/O CESSATO ALLARME INTERO ISTITUTO
    const closeSchool = Boolean(actionReq === 'close_school' || (cls === 'ALL' && actionReq !== 'class_report'));
    if (closeSchool && !isAdminOrDir) {
        return res.status(403).json({ error: 'Solo Admin o Dirigente possono dichiarare il Cessato Allarme per l\'intero istituto.' });
    }

    const mode = req.body.mode === 'drill' ? 'drill' : (req.body.mode === 'real' ? 'real' : (curGlobal?.mode || 'real'));
    const isDrill = mode === 'drill';
    const reportCls = String(req.body.report_class || (cls !== 'ALL' ? cls : '')).trim();
    const declaration = (req.body.declaration && typeof req.body.declaration === 'object') ? req.body.declaration : null;
    const missingList = Array.isArray(declaration?.missing_students) ? declaration.missing_students : [];
    const safeCnt = Number(req.body.safe_count || 0);
    const totalPresent = Number(req.body.total_present || 0);
    const elapsedSec = curGlobal?.started_ts ? Math.max(0, Math.round((nowTs - Number(curGlobal.started_ts)) / 1000)) : 0;

    // Se è stato inviato un verbale di classe, registralo dentro class_reports e nell'archivio incidenti
    const nextReports = { ...(curGlobal?.class_reports || {}) };
    if (reportCls && reportCls !== 'ALL' && (declaration || totalPresent > 0 || safeCnt > 0)) {
        nextReports[reportCls] = {
            class_name: reportCls,
            safe_count: safeCnt,
            total_present: totalPresent,
            missing_count: missingList.length,
            missing_students: missingList,
            flags: Array.isArray(declaration?.flags) ? declaration.flags : [],
            assembly_point: declaration?.assembly_point || 'Cortile Nord — Zona A',
            notes: declaration?.notes || '',
            declared_by: req.user?.name || 'Docente',
            declared_at: nowTimeStr,
            elapsed_sec: elapsedSec
        };
        const clsSummary = `Verbale ${reportCls}: ${safeCnt}/${totalPresent} al sicuro`
            + (missingList.length > 0 ? ` · ${missingList.length} DISPERSI` : ' · Tutti al sicuro')
            + (declaration?.assembly_point ? ` · ${declaration.assembly_point}` : '')
            + (declaration?.flags?.length ? ` · CRITICITÀ: ${declaration.flags.join(', ')}` : '');
        await db.execute({
            sql: `INSERT INTO emergency_incidents (incident_type, class_name, source, triggered_at, triggered_ts, resolved_at, status, summary, present_total, safe_count, missing_json, declaration_json, declared_by)
                  VALUES (?, ?, ?, ?, ?, ?, 'resolved', ?, ?, ?, ?, ?, ?)`,
            args: [
                isDrill ? 'emergency_drill' : 'emergency_real',
                reportCls,
                curGlobal?.source || 'Istituto',
                curGlobal?.triggered_at || nowStr,
                Number(curGlobal?.started_ts || nowTs),
                nowStr,
                clsSummary,
                totalPresent,
                safeCnt,
                missingList.length ? JSON.stringify(missingList) : null,
                declaration ? JSON.stringify(declaration) : null,
                req.user?.name || 'Docente'
            ]
        });
        await logAudit(req, isDrill ? 'EMERGENCY_DRILL_CLASS_REPORT' : 'EMERGENCY_REAL_CLASS_REPORT', reportCls, `${clsSummary} (${elapsedSec}s)`);
    }

    if (closeSchool || !curGlobal?.active) {
        // Chiudi l'emergenza per TUTTA la scuola (+ eventuali chiavi legacy per singola classe)
        const reportedCnt = Object.keys(nextReports).length;
        const totalSafeAll = Object.values(nextReports).reduce((a, r) => a + Number(r.safe_count || 0), 0);
        const totalPresAll = Object.values(nextReports).reduce((a, r) => a + Number(r.total_present || 0), 0);
        const totalMissAll = Object.values(nextReports).reduce((a, r) => a + Number(r.missing_count || 0), 0);
        const schoolCloseSummary = `${isDrill ? 'Prova Istituto' : 'Evacuazione Istituto'} conclusa in ${elapsedSec}s · ${reportedCnt} classi verificate`
            + (totalPresAll > 0 ? ` (${totalSafeAll}/${totalPresAll} al sicuro${totalMissAll ? `, ${totalMissAll} dispersi` : ''})` : '');

        await setAppConfigJson('emergency_mode:ALL', {
            active: false,
            scope: 'school',
            mode: null,
            incident_id: null,
            triggered_at: null,
            started_ts: null,
            source: null,
            last_elapsed_sec: elapsedSec,
            class_reports: nextReports
        });
        // Pulisce anche eventuali vecchi record emergency_mode:<cls>
        const legacyRows = (await db.execute("SELECT key FROM app_config WHERE key LIKE 'emergency_mode:%' AND key != 'emergency_mode:ALL'")).rows;
        for (const lr of legacyRows) {
            await setAppConfigJson(lr.key, { active: false, mode: null, last_elapsed_sec: elapsedSec });
        }
        if (curGlobal?.incident_id) {
            await db.execute({
                sql: "UPDATE emergency_incidents SET status = 'resolved', resolved_at = ?, summary = ?, present_total = ?, safe_count = ?, declared_by = ? WHERE id = ?",
                args: [nowStr, schoolCloseSummary, totalPresAll, totalSafeAll, req.user?.name || 'Dirigenza', Number(curGlobal.incident_id)]
            });
        } else {
            await db.execute({
                sql: "UPDATE emergency_incidents SET status = 'resolved', resolved_at = ?, declared_by = ? WHERE status = 'active' AND incident_type IN ('emergency_real', 'emergency_drill')",
                args: [nowStr, req.user?.name || 'Dirigenza']
            });
        }
        await logAudit(req, isDrill ? 'EMERGENCY_DRILL_END' : 'EMERGENCY_REAL_END', 'INTERO ISTITUTO', schoolCloseSummary);
        const closedState = await getEffectiveEmergencyState(reportCls || null);
        return res.json({ ok: true, school_closed: true, emergencyState: { ...closedState, last_elapsed_sec: elapsedSec } });
    }

    // Solo salvataggio verbale classe: l'emergenza di istituto resta attiva per le altre classi
    const updatedGlobal = { ...curGlobal, class_reports: nextReports };
    await setAppConfigJson('emergency_mode:ALL', updatedGlobal);
    const fullState = await getEffectiveEmergencyState(reportCls || null);
    res.json({ ok: true, school_closed: false, class_reported: reportCls, emergencyState: { ...fullState, last_elapsed_sec: elapsedSec } });
});

// Stato emergenze attive cross-classe / INTERO ISTITUTO (studenti sempre avvisati, docenti solo se in orario!)
app.get('/api/emergencies/active', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const [schoolEm, tScheds] = await Promise.all([
        getEffectiveEmergencyState(req.user.role === 'studente' ? req.user.class_name : null),
        getAppConfigJson('teacher_schedules', SEED_TEACHER_SCHEDULES)
    ]);
    const isStud = req.user.role === 'studente';
    const isAdminOrDir = req.user.role === 'admin' || req.user.role === 'dirigente';
    const duty = evaluateTeacherDuty(req.user, tScheds);

    const activeList = [];
    if (schoolEm && schoolEm.active) {
        activeList.push(schoolEm);
    } else {
        // Fallback eventuali record legacy per singola classe
        const cfgRows = await db.execute("SELECT key, value FROM app_config WHERE key LIKE 'emergency_mode:%' AND key != 'emergency_mode:ALL'");
        for (const row of cfgRows.rows) {
            try {
                const c = row.key.slice('emergency_mode:'.length);
                const val = JSON.parse(row.value);
                if (!val?.active) continue;
                if (isStud && c !== req.user.class_name) continue;
                activeList.push({ class_name: c, scope: 'class', ...val });
            } catch (e) {}
        }
    }

    const shouldSoundSiren = activeList.length > 0 && (isStud || isAdminOrDir || duty.on_duty_now);
    res.json({
        active: activeList.length > 0,
        school_emergency: activeList[0] || null,
        emergencies: activeList,
        on_duty_now: (isStud || isAdminOrDir) ? true : duty.on_duty_now,
        should_sound_siren: shouldSoundSiren
    });
});

// Archivio storico completo di tutte le emergenze e allarmi tamper (Docenti, Dirigente, Admin)
app.get('/api/emergencies/history', requireStaff, async (req, res) => {
    const [incRes, tScheds] = await Promise.all([
        db.execute("SELECT * FROM emergency_incidents ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END, id DESC LIMIT 60"),
        getAppConfigJson('teacher_schedules', SEED_TEACHER_SCHEDULES)
    ]);
    const duty = evaluateTeacherDuty(req.user, tScheds);
    const isAdminOrDir = req.user.role === 'admin' || req.user.role === 'dirigente';
    const incidents = incRes.rows.map(r => ({
        ...r,
        id: Number(r.id),
        present_total: Number(r.present_total || 0),
        safe_count: Number(r.safe_count || 0),
        missing: (() => { try { return r.missing_json ? JSON.parse(r.missing_json) : []; } catch (e) { return []; } })(),
        declaration: (() => { try { return r.declaration_json ? JSON.parse(r.declaration_json) : null; } catch (e) { return null; } })()
    }));
    res.json({
        incidents,
        active_count: incidents.filter(i => i.status === 'active').length,
        on_duty_now: isAdminOrDir ? true : duty.on_duty_now,
        duty
    });
});

// Orario personale e stato turno live del Docente autenticato
app.get('/api/teacher/my-schedule', requireStaff, async (req, res) => {
    const today = romeDate();
    const [tScheds, attRes, stuRes, subsRes] = await Promise.all([
        getAppConfigJson('teacher_schedules', SEED_TEACHER_SCHEDULES),
        db.execute({ sql: "SELECT class_name, status FROM attendance WHERE date = ?", args: [today] }),
        db.execute("SELECT class_name, COUNT(*) as total FROM users WHERE role = 'studente' AND COALESCE(archived, 0) = 0 GROUP BY class_name"),
        db.execute({ sql: "SELECT * FROM substitutions WHERE date = ? ORDER BY hour ASC", args: [today] })
    ]);
    const duty = evaluateTeacherDuty(req.user, tScheds);
    const uname = String(req.user.username || '').toLowerCase();
    const mySubs = (subsRes.rows || []).filter(s => String(s.substitute_teacher_username || '').toLowerCase() === uname);
    if (mySubs.length > 0 && Array.isArray(duty.today_slots)) {
        mySubs.forEach(s => {
            const idx = Number(s.hour) - 1;
            if (idx >= 0 && idx < duty.today_slots.length) {
                duty.today_slots[idx] = {
                    ...duty.today_slots[idx],
                    cls: s.class_name,
                    subject: `SUPPLENZA · ${s.subject || s.absent_teacher_name}`,
                    is_substitution: true,
                    absent_teacher_name: s.absent_teacher_name
                };
                if (duty.current_hour === Number(s.hour)) {
                    duty.current_slot = duty.today_slots[idx];
                    duty.on_duty_now = true;
                }
            }
        });
    }
    const classStats = {};
    stuRes.rows.forEach(r => { classStats[r.class_name] = { total: Number(r.total || 0), present: 0 }; });
    attRes.rows.forEach(r => {
        if (!classStats[r.class_name]) classStats[r.class_name] = { total: 0, present: 0 };
        if (['presente', 'bagno', 'ritardo_breve', 'ritardo', 'seconda_ora', 'fuori_aula'].includes(r.status)) {
            classStats[r.class_name].present++;
        }
    });
    res.json({
        username: req.user.username,
        full_name: req.user.name,
        role: req.user.role,
        ...duty,
        substitutions_today: subsRes.rows || [],
        my_substitutions: mySubs,
        class_stats: classStats
    });
});

// Rubrica completa Docenti + ITP + Orario 22 classi per "Trova Prof Live" (Sito Web + App Android)
app.get('/api/teachers/directory', async (req, res) => {
    const today = romeDate();
    const [tScheds, ttCur, subsRes] = await Promise.all([
        getAppConfigJson('teacher_schedules', SEED_TEACHER_SCHEDULES),
        getAppConfigJson('timetable_current', SEED_TIMETABLE),
        db.execute({ sql: "SELECT * FROM substitutions WHERE date = ? ORDER BY hour ASC, class_name ASC", args: [today] })
    ]);
    const clock = getRomeClockInfo();
    const dayMap = { Mon: 'lun', Tue: 'mar', Wed: 'mer', Thu: 'gio', Fri: 'ven', Sat: 'sab', Sun: 'dom' };
    const dayKey = dayMap[clock.weekday] || 'lun';
    const ranges = [[505, 585], [585, 645], [645, 705], [705, 765], [765, 815]];
    let curIdx = -1;
    for (let i = 0; i < ranges.length; i++) {
        if (clock.totalMin >= ranges[i][0] && clock.totalMin < ranges[i][1]) { curIdx = i; break; }
    }
    const mergedTeachers = { ...SEED_TEACHER_SCHEDULES, ...(tScheds || {}) };
    delete mergedTeachers['docente.a037'];
    res.json({
        ok: true,
        day_key: dayKey,
        current_hour: curIdx >= 0 ? (curIdx + 1) : null,
        time: clock.time,
        slots: (ttCur && Array.isArray(ttCur.slots) && ttCur.slots.length === 5) ? ttCur.slots : SEED_TIMETABLE.slots,
        effective_date: ttCur?.effective_date || SEED_TIMETABLE.effective_date,
        version_label: ttCur?.version_label || SEED_TIMETABLE.version_label,
        teachers: mergedTeachers,
        substitutions: subsRes.rows || [],
        classes: (ttCur && ttCur.classes) ? ttCur.classes : SEED_TIMETABLE.classes
    });
});

const MAX_NOTICE_ATTACH_BYTES = Math.floor(3.2 * 1024 * 1024); // 3.2 MB binari max

function sanitizeAttachFileName(raw, fallback = 'Allegato.pdf') {
    const clean = String(raw || '').trim().replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 120);
    return clean || fallback;
}

async function saveNoticeAttachmentRecord(noticeId, attachNum, fileName, mimeType, buf) {
    if (!buf || buf.length === 0 || buf.length > MAX_NOTICE_ATTACH_BYTES) return false;
    const safeName = sanitizeAttachFileName(fileName, `Allegato_${attachNum}.pdf`);
    const finalMime = guessNoticeMime(safeName, mimeType, buf);
    await db.execute({
        sql: `INSERT INTO notice_attachments (notice_id, attach_num, file_name, mime_type, size_bytes, data_base64, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(notice_id, attach_num) DO UPDATE SET
                file_name = excluded.file_name,
                mime_type = excluded.mime_type,
                size_bytes = excluded.size_bytes,
                data_base64 = excluded.data_base64,
                created_at = excluded.created_at`,
        args: [Number(noticeId), Number(attachNum), safeName, finalMime, buf.length, buf.toString('base64'), romeDateTime()]
    });

    // Sincronizza anche notices.attachments_json
    const row = (await db.execute({ sql: 'SELECT attachments_json FROM notices WHERE id = ?', args: [Number(noticeId)] })).rows[0];
    let list = [];
    try { list = row?.attachments_json ? JSON.parse(row.attachments_json) : []; } catch (e) {}
    const idx = list.findIndex(a => Number(a.attachNum) === Number(attachNum));
    const meta = { attachNum: Number(attachNum), fileName: safeName, mimeType: finalMime, sizeBytes: buf.length, cached: true };
    if (idx >= 0) list[idx] = { ...list[idx], ...meta };
    else list.push(meta);
    await db.execute({
        sql: 'UPDATE notices SET attachments_json = ? WHERE id = ?',
        args: [JSON.stringify(list), Number(noticeId)]
    });
    return true;
}

app.post('/api/notices', requireStaff, async (req, res) => {
    const title = String(req.body.title || '').trim();
    const body = String(req.body.body || '').trim();
    const category = String(req.body.category || 'Circolare').trim();
    const cls = String(req.body.class_name || 'ALL').trim();
    if (!title || !body) return res.status(400).json({ error: 'Titolo e testo obbligatori' });

    const incomingAtts = [];
    if (req.body.attachment && req.body.attachment.data_base64) incomingAtts.push(req.body.attachment);
    if (Array.isArray(req.body.attachments)) {
        req.body.attachments.forEach(a => { if (a && a.data_base64) incomingAtts.push(a); });
    }

    const decodedAtts = [];
    for (let i = 0; i < incomingAtts.slice(0, 3).length; i++) {
        const a = incomingAtts[i];
        const b64 = String(a.data_base64 || '').replace(/^data:[^;]+;base64,/, '').trim();
        const buf = Buffer.from(b64, 'base64');
        if (buf.length === 0) continue;
        if (buf.length > MAX_NOTICE_ATTACH_BYTES) {
            return res.status(413).json({ error: `Allegato "${a.file_name || 'file'}" troppo grande (massimo 3 MB)` });
        }
        decodedAtts.push({
            attachNum: i + 1,
            fileName: sanitizeAttachFileName(a.file_name || a.fileName, `Allegato_${i + 1}.pdf`),
            mimeType: a.mime_type || a.mimeType || '',
            buf
        });
    }

    const ins = await db.execute({
        sql: "INSERT INTO notices (class_name, title, body, category, date, author, source) VALUES (?, ?, ?, ?, ?, ?, 'local')",
        args: [cls, title, body, category, romeDate(), req.user?.name || 'Docente']
    });
    const noticeId = Number(ins.lastInsertRowid);

    for (const d of decodedAtts) {
        await saveNoticeAttachmentRecord(noticeId, d.attachNum, d.fileName, d.mimeType, d.buf);
    }
    let timetableAutoUpdated = null;
    if (looksLikeTimetableNotice(title, body)) {
        timetableAutoUpdated = await tryAutoUpdateTimetableFromNotice(req, noticeId, req.user).catch(() => null);
    }
    res.json({ ok: true, id: noticeId, attachments_saved: decodedAtts.length, timetable_auto_updated: Boolean(timetableAutoUpdated?.updated) });
});

app.delete('/api/notices/:id', requireStaff, async (req, res) => {
    await db.batch([
        { sql: 'DELETE FROM notice_attachments WHERE notice_id = ?', args: [req.params.id] },
        { sql: 'DELETE FROM notices WHERE id = ?', args: [req.params.id] }
    ], 'write');
    res.json({ ok: true });
});

app.get('/api/notices/:id/attachment/:attachNum', async (req, res) => {
    const noticeId = Number(req.params.id || 0);
    const attachNum = Math.max(1, Number(req.params.attachNum || 1));
    const isInline = req.query.inline === '1';

    const row = (await db.execute({ sql: 'SELECT * FROM notices WHERE id = ?', args: [noticeId] })).rows[0];
    if (!row) return res.status(404).json({ error: 'Circolare non trovata' });

    // 1. Cerca PRIMA l'allegato già salvato/cachato in Turso (funziona sia per circolari locali sia per ClasseViva!)
    let cached = (await db.execute({
        sql: 'SELECT file_name, mime_type, data_base64 FROM notice_attachments WHERE notice_id = ? AND attach_num = ? LIMIT 1',
        args: [noticeId, attachNum]
    })).rows[0];

    if (!cached) {
        // Fallback compatibilità tra attachNum=1 e attachNum=101 (o primo allegato disponibile)
        const altNum = attachNum === 1 ? 101 : (attachNum === 101 ? 1 : null);
        if (altNum) {
            cached = (await db.execute({
                sql: 'SELECT file_name, mime_type, data_base64 FROM notice_attachments WHERE notice_id = ? AND attach_num = ? LIMIT 1',
                args: [noticeId, altNum]
            })).rows[0];
        }
        if (!cached) {
            cached = (await db.execute({
                sql: 'SELECT file_name, mime_type, data_base64 FROM notice_attachments WHERE notice_id = ? ORDER BY attach_num ASC LIMIT 1',
                args: [noticeId]
            })).rows[0];
        }
    }

    if (cached && cached.data_base64) {
        const buf = Buffer.from(String(cached.data_base64), 'base64');
        const safeName = sanitizeAttachFileName(cached.file_name, `Circolare_${noticeId}.pdf`);
        const ct = guessNoticeMime(safeName, cached.mime_type, buf);
        res.setHeader('Content-Type', ct);
        res.setHeader('Content-Length', String(buf.length));
        res.setHeader('Content-Disposition', `${isInline ? 'inline' : 'attachment'}; filename="${safeName}"`);
        res.setHeader('Cache-Control', 'private, max-age=3600');
        return res.send(buf);
    }

    // 2. Se non ancora in cache e la circolare proviene da ClasseViva, scarica live da Spaggiari e salva in cache
    if (row.source !== 'classeviva') {
        return res.status(404).json({ error: 'Nessun file allegato trovato per questa circolare' });
    }

    const pubId = String(row.cv_pub_id || String(row.external_id || '').replace(/^cv_nb_/, '')).trim();
    const evtCode = String(row.cv_evt_code || 'CF').trim();
    if (!pubId) return res.status(400).json({ error: 'ID pubblicazione ClasseViva mancante' });

    const creds = await getCvCredentials();
    if (!creds) {
        return res.status(503).json({ error: 'Allegato non ancora in cache su Turso. Avvia classeviva_bridge_v5.3.py dal PC (o attendi il prossimo sync orario).' });
    }

    let fileName = `Circolare_${pubId}_all${attachNum}.pdf`;
    try {
        const list = JSON.parse(row.attachments_json || '[]');
        const found = list.find(a => Number(a.attachNum) === attachNum) || list[0];
        if (found?.fileName) fileName = sanitizeAttachFileName(found.fileName, fileName);
    } catch (e) {}

    try {
        const auth = await cvLogin(creds.uid, creds.pass);
        const dl = await cvDownloadNoticeAttachment(auth, evtCode, pubId, attachNum, fileName);
        if (!dl.ok || !dl.buffer || dl.buffer.length === 0) {
            return res.status(502).json({ error: `Allegato non scaricabile direttamente da ClasseViva (HTTP ${dl.status || 502}). Riprova dopo il prossimo sync automatico da GitHub Actions.` });
        }
        const safeName = sanitizeAttachFileName(dl.fileName || fileName, fileName);
        // Salva in cache Turso così i prossimi download saranno istantanei per tutta la scuola!
        if (dl.buffer.length <= MAX_NOTICE_ATTACH_BYTES) {
            await saveNoticeAttachmentRecord(noticeId, attachNum, safeName, dl.mimeType, dl.buffer).catch(() => {});
        }
        res.setHeader('Content-Type', dl.mimeType || 'application/pdf');
        res.setHeader('Content-Length', String(dl.buffer.length));
        res.setHeader('Content-Disposition', `${isInline ? 'inline' : 'attachment'}; filename="${safeName}"`);
        res.send(dl.buffer);
    } catch (e) {
        res.status(502).json({
            error: e.wafBlocked
                ? 'Spaggiari blocca il download diretto dall\'IP di Vercel (403 WAF). Aggiorna ed esegui il workflow GitHub Actions (classeviva-autosync.yml) per salvare automaticamente gli allegati in cache.'
                : (e.message || 'Errore download allegato ClasseViva')
        });
    }
});

// ================= TICKET GUASTI & PRENOTAZIONI LABORATORIO =================
app.post('/api/lab/tickets', async (req, res) => {
    const targetType = ['bench', 'item'].includes(req.body.target_type) ? req.body.target_type : 'bench';
    const targetId = String(req.body.target_id || '').trim();
    const targetName = String(req.body.target_name || targetId).trim();
    const issue = String(req.body.issue || '').trim();
    const severity = ['low', 'medium', 'critical'].includes(req.body.severity) ? req.body.severity : 'medium';
    const disableUnit = targetType === 'item' && Boolean(req.body.disable_unit) && req.user?.role !== 'studente';
    const cls = String(req.body.class_name || req.user?.class_name || '5AEE');

    if (!targetId || !issue) return res.status(400).json({ error: 'Specifica elemento e descrizione del guasto' });

    if (disableUnit) {
        await db.execute({
            sql: 'UPDATE lab_inventory SET broken_qty = MIN(total_qty, COALESCE(broken_qty, 0) + 1), available_qty = MAX(0, available_qty - 1) WHERE id = ?',
            args: [Number(targetId)]
        });
    }

    await db.execute({
        sql: `INSERT INTO lab_tickets (target_type, target_id, target_name, class_name, issue, severity, disable_unit, status, reported_by, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
        args: [targetType, targetId, targetName, cls, issue, severity, disableUnit ? 1 : 0, req.user?.name || 'Utente', romeDateTime()]
    });
    await logAudit(req, 'LAB_TICKET_OPENED', `${targetType}:${targetName}`, `[${severity}] ${issue}`);
    res.json({ ok: true });
});

app.post('/api/lab/tickets/:id/resolve', requireStaff, async (req, res) => {
    const id = Number(req.params.id);
    const t = (await db.execute({ sql: "SELECT * FROM lab_tickets WHERE id = ? AND status = 'open'", args: [id] })).rows[0];
    if (!t) return res.status(404).json({ error: 'Ticket non trovato o già chiuso' });

    await db.execute({
        sql: "UPDATE lab_tickets SET status = 'resolved', resolved_at = ?, resolved_by = ? WHERE id = ?",
        args: [romeDateTime(), req.user?.name || 'Staff', id]
    });
    if (t.target_type === 'item' && Number(t.disable_unit) === 1) {
        await db.execute({
            sql: 'UPDATE lab_inventory SET broken_qty = MAX(0, COALESCE(broken_qty, 0) - 1), available_qty = MIN(total_qty, available_qty + 1) WHERE id = ?',
            args: [Number(t.target_id)]
        });
    }
    await logAudit(req, 'LAB_TICKET_RESOLVED', `${t.target_type}:${t.target_name}`, `Riparato da ${req.user?.name || 'Staff'}`);
    res.json({ ok: true });
});

app.get('/api/lab/bookings', async (req, res) => {
    const from = String(req.query.from || romeDate());
    const r = await db.execute({
        sql: 'SELECT * FROM lab_bookings WHERE date >= ? ORDER BY date ASC, hour ASC LIMIT 60',
        args: [from]
    });
    res.json({ bookings: r.rows });
});

app.post('/api/lab/bookings', requireStaff, async (req, res) => {
    const date = String(req.body.date || '').trim();
    const hour = Number(req.body.hour);
    const cls = String(req.body.class_name || '').trim().toUpperCase();
    const labName = String(req.body.lab_name || 'Lab. Misure').trim();
    const activity = String(req.body.activity || '').trim();
    if (!date || !(hour >= 1 && hour <= 5) || !cls) {
        return res.status(400).json({ error: 'Data, ora (1-5) e classe sono obbligatori' });
    }
    try {
        await db.execute({
            sql: 'INSERT INTO lab_bookings (date, hour, lab_name, class_name, teacher, activity, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
            args: [date, hour, labName, cls, req.user?.name || 'Docente', activity, romeDateTime()]
        });
        await logAudit(req, 'LAB_BOOKED', `${cls} (${date} ${hour}°h)`, `${labName}: ${activity || '-'}`);
        res.json({ ok: true });
    } catch (e) {
        return res.status(409).json({ error: `Slot già prenotato per ${labName} in data ${date} (${hour}° ora)` });
    }
});

app.delete('/api/lab/bookings/:id', requireStaff, async (req, res) => {
    await db.execute({ sql: 'DELETE FROM lab_bookings WHERE id = ?', args: [req.params.id] });
    res.json({ ok: true });
});

// ================= ANALYTICS & EXPORT REPORT =================
app.get('/api/analytics/:cls', requireStaff, async (req, res) => {
    const cls = req.params.cls;
    const days = Math.max(1, Math.min(365, Number(req.query.days) || 30));
    const sinceDateObj = new Date();
    sinceDateObj.setDate(sinceDateObj.getDate() - days);
    const sinceIso = sinceDateObj.toISOString().slice(0, 10);

    const [studs, att, bath, phones] = await Promise.all([
        db.execute({ sql: "SELECT id, full_name, desk_id FROM users WHERE role = 'studente' AND class_name = ? AND COALESCE(archived, 0) = 0 ORDER BY full_name ASC", args: [cls] }),
        db.execute({ sql: 'SELECT student_id, date, status FROM attendance WHERE class_name = ? AND date >= ?', args: [cls, sinceIso] }),
        db.execute({ sql: 'SELECT student_id, date, out_time, in_time FROM bathroom_history WHERE class_name = ? AND date >= ?', args: [cls, sinceIso] }),
        db.execute({ sql: 'SELECT slot, present, date FROM phone_slots WHERE class_name = ? AND date >= ?', args: [cls, sinceIso] })
    ]);

    const statsMap = {};
    studs.rows.forEach((s, idx) => {
        const slotNum = idx + 1;
        statsMap[Number(s.id)] = {
            id: Number(s.id),
            full_name: s.full_name,
            desk_id: s.desk_id,
            slot: slotNum,
            presenti: 0,
            assenti: 0,
            ritardi_brevi: 0,
            ritardi: 0,
            seconde_ore: 0,
            uscite_anticipate: 0,
            wc_count: 0,
            wc_minutes: 0,
            phones_delivered: 0
        };
    });

    const daysTracked = new Set();
    att.rows.forEach(a => {
        daysTracked.add(a.date);
        const row = statsMap[Number(a.student_id)];
        if (!row) return;
        if (a.status === 'presente' || a.status === 'bagno' || a.status === 'fuori_aula') row.presenti++;
        else if (a.status === 'assente') row.assenti++;
        else if (a.status === 'ritardo_breve') { row.ritardi_brevi = (row.ritardi_brevi || 0) + 1; row.ritardi++; row.presenti++; }
        else if (a.status === 'ritardo') { row.ritardi++; row.presenti++; }
        else if (a.status === 'seconda_ora') { row.seconde_ore++; row.presenti++; }
        else if (a.status === 'uscita_anticipata') { row.uscite_anticipate++; row.presenti++; }
    });

    bath.rows.forEach(b => {
        const row = statsMap[Number(b.student_id)];
        if (!row) return;
        row.wc_count++;
        row.wc_minutes += calcMinutesBetween(b.out_time, b.in_time);
    });

    const slotToId = {};
    Object.values(statsMap).forEach(r => { if (r.slot) slotToId[r.slot] = r.id; });
    phones.rows.forEach(p => {
        if (Number(p.present) === 1) {
            const sid = slotToId[Number(p.slot)];
            if (sid && statsMap[sid]) statsMap[sid].phones_delivered++;
        }
    });

    const rows = Object.values(statsMap);
    const totalWc = rows.reduce((a, r) => a + r.wc_count, 0);
    const totalWcMin = rows.reduce((a, r) => a + r.wc_minutes, 0);
    const totalLates = rows.reduce((a, r) => a + r.ritardi + r.seconde_ore, 0);

    res.json({
        class_name: cls,
        days,
        since: sinceIso,
        school_days_recorded: daysTracked.size,
        summary: {
            total_students: rows.length,
            total_wc_trips: totalWc,
            avg_wc_minutes: totalWc > 0 ? Math.round((totalWcMin / totalWc) * 10) / 10 : 0,
            total_lates: totalLates
        },
        students: rows
    });
});

// ================= INTEGRAZIONE CLASSEVIVA (SPAGGIARI PROXY + CACHE TURSO) =================
async function getCvCredentials() {
    if (process.env.CV_UID && process.env.CV_PASS) {
        return {
            uid: String(process.env.CV_UID).trim(),
            pass: String(process.env.CV_PASS),
            target_class: String(process.env.CV_CLASS || '5AEE').trim().toUpperCase(),
            from_env: true
        };
    }
    const cfg = await getAppConfigJson('cv_config', null);
    if (!cfg || !cfg.uid || !cfg.pass_enc) return null;
    const pass = decryptSecret(cfg.pass_enc);
    if (!pass) return null;
    return {
        uid: cfg.uid,
        pass,
        target_class: cfg.target_class || '5AEE',
        from_env: false
    };
}

async function performClasseVivaSync(req, requestedClass = null, triggerSource = 'manual') {
    const creds = await getCvCredentials();
    if (!creds) {
        const err = new Error('ClasseViva non configurato: inserisci le credenziali nella Console Admin → ClasseViva');
        err.statusCode = 400;
        throw err;
    }
    const targetCls = String(requestedClass || creds.target_class || '5AEE').trim().toUpperCase();
    const prevMeta = await getAppConfigJson('cv_meta', {});

    // Segna subito il timestamp del tentativo per evitare sync paralleli o loop ravvicinati
    await setAppConfigJson('cv_meta', {
        ...prevMeta,
        last_attempt_ts: Date.now(),
        configured: true
    });

    try {
        const auth = await cvLogin(creds.uid, creds.pass);
        const now = new Date();
        const startD = new Date(now); startD.setDate(now.getDate() - 7);
        const endD = new Date(now); endD.setDate(now.getDate() + 45);

        const [agendaItems, noticeItems] = await Promise.all([
            cvFetchAgenda(auth.token, auth.studentId, formatYmdCompact(startD), formatYmdCompact(endD), auth.headers),
            cvFetchNoticeboard(auth.token, auth.studentId, auth.headers)
        ]);

        let agendaAdded = 0, noticesAdded = 0;

        const validAg = agendaItems.filter(ev => String(ev.notes || '').trim());
        const predictedTypes = await classifyAgendaWithOptionalAI(validAg.map((ev, idx) => ({
            idx,
            subject: String(ev.subjectDesc || ev.authorName || 'ClasseViva').trim(),
            description: String(ev.notes || '').trim(),
            evtCode: ev.evtCode || ''
        })));

        for (let i = 0; i < validAg.length; i++) {
            const ev = validAg[i];
            const extId = `cv_ag_${ev.evtId}`;
            const rawDate = String(ev.evtDatetimeBegin || '').slice(0, 10);
            const dateParts = rawDate.split('-');
            const displayDate = dateParts.length === 3 ? `${dateParts[2]}/${dateParts[1]}` : rawDate;
            const subject = String(ev.subjectDesc || ev.authorName || 'ClasseViva').trim();
            const notesTxt = String(ev.notes || '').trim();
            const type = predictedTypes[i] || classifyAgendaHeuristic(notesTxt, subject, ev.evtCode);

            const exists = await db.execute({ sql: 'SELECT id FROM agenda WHERE external_id = ?', args: [extId] });
            if (exists.rows.length === 0) {
                await db.execute({
                    sql: "INSERT INTO agenda (class_name, date, subject, type, description, source, external_id) VALUES (?, ?, ?, ?, ?, 'classeviva', ?)",
                    args: [targetCls, displayDate, subject, type, notesTxt, extId]
                });
                agendaAdded++;
            } else {
                await db.execute({
                    sql: 'UPDATE agenda SET date = ?, subject = ?, type = ?, description = ? WHERE external_id = ?',
                    args: [displayDate, subject, type, notesTxt, extId]
                });
            }
        }

        let detailFetches = 0;
        let attachDownloads = 0;
        for (const nb of noticeItems.slice(0, 30)) {
            const extId = `cv_nb_${nb.pubId}`;
            const evtCode = String(nb.evtCode || 'CF').trim();
            const pubId = String(nb.pubId || '').trim();
            const title = String(nb.cntTitle || 'Comunicazione ClasseViva').trim();
            const pubDate = String(nb.pubDT || '').slice(0, 10) || romeDate();
            const category = String(nb.cntCategory || 'Circolare CV').trim();
            const rawAtt = Array.isArray(nb.attachments) ? nb.attachments : [];
            let attList = rawAtt.map((a, idx) => ({
                attachNum: Number(a.attachNum || (101 + idx)),
                fileName: String(a.fileName || `Allegato_${idx + 1}.pdf`).trim()
            }));
            if (attList.length === 0 && nb.cntHasAttach) {
                attList = [{ attachNum: 101, fileName: `Circolare_${pubId}.pdf` }];
            }

            const exists = (await db.execute({ sql: 'SELECT id, body, attachments_json FROM notices WHERE external_id = ?', args: [extId] })).rows[0];
            let body = `Comunicazione ufficiale pubblicata su ClasseViva (Cod. ${evtCode} · #${pubId}).${attList.length > 0 ? ' Allegati: ' + attList.map(a => a.fileName).join(', ') + '.' : ''}`;

            if ((!exists || !exists.attachments_json) && detailFetches < 8) {
                detailFetches++;
                const det = await cvFetchNoticeDetail(auth.token, auth.studentId, evtCode, pubId, auth.headers);
                const detText = String(det?.text || det?.cntText || '').trim();
                if (detText) body = detText.slice(0, 4000);
                if (Array.isArray(det?.attachments) && det.attachments.length > 0) {
                    attList = det.attachments.map((a, idx) => ({
                        attachNum: Number(a.attachNum || (101 + idx)),
                        fileName: String(a.fileName || `Allegato_${idx + 1}.pdf`).trim()
                    }));
                }
            }

            const attJson = attList.length > 0 ? JSON.stringify(attList) : null;
            let noticeId = exists ? Number(exists.id) : 0;
            if (!exists) {
                const insNb = await db.execute({
                    sql: "INSERT INTO notices (class_name, title, body, category, date, author, source, external_id, cv_evt_code, cv_pub_id, attachments_json) VALUES ('ALL', ?, ?, ?, ?, 'ClasseViva', 'classeviva', ?, ?, ?, ?)",
                    args: [title, body, category, pubDate, extId, evtCode, pubId, attJson]
                });
                noticeId = Number(insNb.lastInsertRowid);
                noticesAdded++;
            } else {
                await db.execute({
                    sql: "UPDATE notices SET title = ?, body = CASE WHEN LENGTH(?) > LENGTH(COALESCE(body,'')) THEN ? ELSE body END, category = ?, date = ?, cv_evt_code = ?, cv_pub_id = ?, attachments_json = COALESCE(?, attachments_json) WHERE id = ?",
                    args: [title, body, body, category, pubDate, evtCode, pubId, attJson, noticeId]
                });
            }

            // Pre-scarica e salva in cache su Turso i primi allegati PDF/immagini (fino a 6 per sync)
            if (noticeId && attList.length > 0 && attachDownloads < 6) {
                for (const att of attList.slice(0, 2)) {
                    if (attachDownloads >= 6) break;
                    const already = (await db.execute({
                        sql: 'SELECT 1 FROM notice_attachments WHERE notice_id = ? AND attach_num = ? LIMIT 1',
                        args: [noticeId, Number(att.attachNum)]
                    })).rows[0];
                    if (!already) {
                        attachDownloads++;
                        try {
                            const dl = await cvDownloadNoticeAttachment(auth, evtCode, pubId, Number(att.attachNum), att.fileName);
                            if (dl.ok && dl.buffer && dl.buffer.length <= MAX_NOTICE_ATTACH_BYTES) {
                                await saveNoticeAttachmentRecord(noticeId, Number(att.attachNum), dl.fileName || att.fileName, dl.mimeType, dl.buffer);
                            }
                        } catch (e) {}
                    }
                }
            }
        }

        const nowTs = Date.now();
        await setAppConfigJson('cv_meta', {
            last_sync: romeDateTime(),
            last_sync_ts: nowTs,
            last_attempt_ts: nowTs,
            last_error: null,
            source: triggerSource,
            last_agenda_count: agendaItems.length,
            last_notices_count: noticeItems.length,
            configured: true
        });
        await logAudit(req, 'CV_SYNC_OK', targetCls, `[${triggerSource}] agenda=${agendaItems.length} (+${agendaAdded}), bacheca=${noticeItems.length} (+${noticesAdded})`);

        return {
            ok: true,
            synced_at: romeDateTime(),
            source: triggerSource,
            agenda_total: agendaItems.length,
            agenda_added: agendaAdded,
            notices_total: noticeItems.length,
            notices_added: noticesAdded
        };
    } catch (e) {
        await setAppConfigJson('cv_meta', {
            ...prevMeta,
            last_attempt_ts: Date.now(),
            last_error: String(e.message || 'Errore sync').slice(0, 240),
            configured: true
        });
        await logAudit(req, 'CV_SYNC_ERROR', targetCls, `[${triggerSource}] ${e.message}`);
        throw e;
    }
}

app.get('/api/admin/classeviva/status', requireAdmin, async (req, res) => {
    const [creds, meta, autoMin] = await Promise.all([
        getCvCredentials(),
        getAppConfigJson('cv_meta', { last_sync: null, last_agenda_count: 0, last_notices_count: 0 }),
        getAppConfigJson('cv_auto_sync_min', 60)
    ]);
    res.json({
        configured: Boolean(creds),
        from_env: Boolean(creds?.from_env),
        uid_masked: creds ? `${creds.uid.slice(0, 3)}***${creds.uid.slice(-2)}` : null,
        target_class: creds?.target_class || '5AEE',
        server_region: process.env.VERCEL_REGION || 'local',
        auto_sync_minutes: Number(autoMin || 0),
        last_sync: meta?.last_sync || null,
        last_sync_source: meta?.source || 'direct',
        last_error: meta?.last_error || null,
        last_agenda_count: meta?.last_agenda_count || 0,
        last_notices_count: meta?.last_notices_count || 0
    });
});

app.post('/api/admin/classeviva/config', requireAdmin, async (req, res) => {
    if (req.body.clear) {
        await db.execute("DELETE FROM app_config WHERE key IN ('cv_config', 'cv_meta')");
        await logAudit(req, 'CV_CONFIG_CLEARED', 'ClasseViva', 'Credenziali ClasseViva rimosse');
        return res.json({ ok: true, cleared: true });
    }

    if (req.body.auto_sync_minutes !== undefined) {
        const allowed = new Set([0, 30, 60, 120, 360]);
        const mins = allowed.has(Number(req.body.auto_sync_minutes)) ? Number(req.body.auto_sync_minutes) : 60;
        await setAppConfigJson('cv_auto_sync_min', mins);
        if (req.body.only_schedule) {
            await logAudit(req, 'CV_AUTOSYNC_SET', 'ClasseViva', mins === 0 ? 'Auto-sync disattivato' : `Ogni ${mins} minuti`);
            return res.json({ ok: true, auto_sync_minutes: mins });
        }
    }

    const uid = String(req.body.uid || '').trim();
    const pass = String(req.body.pass || '');
    const targetClass = String(req.body.target_class || '5AEE').trim().toUpperCase();
    if (!uid || !pass) return res.status(400).json({ error: 'Inserisci Codice Utente (es. S1234567) e Password ClasseViva' });

    await setAppConfigJson('cv_config', {
        uid,
        pass_enc: encryptSecret(pass),
        target_class: targetClass,
        updated_at: romeDateTime()
    });
    await logAudit(req, 'CV_CONFIG_SAVED', targetClass, `Credenziali cifrate salvate per ${uid.slice(0, 3)}***`);
    res.json({ ok: true });
});

app.post('/api/admin/classeviva/test', requireAdmin, async (req, res) => {
    let uid = String(req.body.uid || '').trim();
    let pass = String(req.body.pass || '');
    if (!uid || !pass) {
        const saved = await getCvCredentials();
        if (!saved) return res.status(400).json({ error: 'Nessuna credenziale ClasseViva configurata' });
        uid = saved.uid;
        pass = saved.pass;
    }
    try {
        const auth = await cvLogin(uid, pass);
        res.json({
            ok: true,
            ident: auth.ident,
            full_name: `${auth.firstName} ${auth.lastName}`.trim(),
            profile: auth.profile,
            server_region: process.env.VERCEL_REGION || 'local'
        });
    } catch (e) {
        res.status(502).json({
            error: e.message || 'Connessione ClasseViva non riuscita',
            waf_blocked: Boolean(e.wafBlocked),
            server_region: process.env.VERCEL_REGION || 'local'
        });
    }
});

app.post('/api/classeviva/sync', requireStaff, async (req, res) => {
    try {
        const out = await performClasseVivaSync(req, req.body.class_name, 'manual');
        res.json(out);
    } catch (e) {
        res.status(e.statusCode || 502).json({ error: e.message || 'Errore sincronizzazione ClasseViva', waf_blocked: Boolean(e.wafBlocked) });
    }
});

// Auto-sync silenzioso invocato automaticamente quando l'intervallo configurato scade
app.post('/api/classeviva/auto-sync', async (req, res) => {
    const [meta, autoMin] = await Promise.all([
        getAppConfigJson('cv_meta', { last_sync_ts: 0, last_attempt_ts: 0 }),
        getAppConfigJson('cv_auto_sync_min', 60)
    ]);
    const intervalMin = Number(autoMin || 0);
    const nowMs = Date.now();
    if (intervalMin <= 0) return res.json({ ok: true, skipped: 'disabled' });
    if ((nowMs - Number(meta?.last_sync_ts || 0)) < intervalMin * 60 * 1000) return res.json({ ok: true, skipped: 'fresh' });
    if ((nowMs - Number(meta?.last_attempt_ts || 0)) < 15 * 60 * 1000) return res.json({ ok: true, skipped: 'cooldown' });

    try {
        const out = await performClasseVivaSync(req, req.body.class_name, 'auto_ttl');
        res.json(out);
    } catch (e) {
        res.json({ ok: false, skipped: 'upstream_error', error: e.message, waf_blocked: Boolean(e.wafBlocked) });
    }
});

// Cron giornaliero automatico Vercel (0 6 * * * = ogni mattina prima della scuola, compatibile piano Hobby)
app.get('/api/cron/classeviva', async (req, res) => {
    const cronSecret = (process.env.CRON_SECRET || '').trim();
    const authHdr = String(req.get('authorization') || '');
    const isVercelCron = Boolean(req.get('x-vercel-cron'));
    const okAuth = isDevice(req) || (cronSecret && authHdr === `Bearer ${cronSecret}`) || (!cronSecret && isVercelCron);
    if (!okAuth) return res.status(401).json({ error: 'Non autorizzato' });

    try {
        const out = await performClasseVivaSync(req, null, 'vercel_cron');
        res.json(out);
    } catch (e) {
        res.status(200).json({ ok: false, error: e.message, waf_blocked: Boolean(e.wafBlocked) });
    }
});

// Stato cache allegati & testi per il Bridge Python (evita di riscaricare PDF gia' salvati su Turso!)
app.get('/api/classeviva/cached-status', async (req, res) => {
    const devOk = isDevice(req);
    const u = devOk ? null : await getSessionUser(req);
    if (!devOk && (!u || u.role !== 'admin')) {
        return res.status(401).json({ error: 'Richiesta x-device-key valida oppure sessione Admin' });
    }
    const [attRes, nbRes] = await Promise.all([
        db.execute(`SELECT n.external_id, a.attach_num
                    FROM notice_attachments a
                    JOIN notices n ON n.id = a.notice_id
                    WHERE n.external_id IS NOT NULL`),
        db.execute(`SELECT external_id, body FROM notices WHERE source = 'classeviva' AND external_id IS NOT NULL`)
    ]);
    const cached = {};
    for (const r of (attRes.rows || [])) {
        const ext = String(r.external_id);
        if (!cached[ext]) cached[ext] = [];
        cached[ext].push(Number(r.attach_num));
    }
    const hasText = {};
    for (const r of (nbRes.rows || [])) {
        const b = String(r.body || '').trim();
        const isPlaceholder = !b || b.startsWith('Comunicazione ufficiale pubblicata su ClasseViva') || b.startsWith('Circolare pubblicata su ClasseViva');
        hasText[String(r.external_id)] = !isPlaceholder;
    }
    res.json({ ok: true, cached, has_text: hasText });
});

// Endpoint Push per Bridge Locale (PC / Raspberry Pi in Italia con IP residenziale — bypassa blocchi WAF su IP cloud)
app.post('/api/classeviva/push', async (req, res) => {
    const devOk = isDevice(req);
    const u = devOk ? null : await getSessionUser(req);
    if (!devOk && (!u || u.role !== 'admin')) {
        return res.status(401).json({ error: 'Richiesta x-device-key valida oppure sessione Admin' });
    }
    const targetCls = String(req.body.class_name || '5AEE').trim().toUpperCase();
    const agendaItems = Array.isArray(req.body.agenda) ? req.body.agenda : [];
    const noticeItems = Array.isArray(req.body.notices) ? req.body.notices : [];

    let agendaAdded = 0, noticesAdded = 0, attachmentsCached = 0;

    const pushValid = agendaItems.filter(ev => {
        const extId = String(ev.external_id || `cv_ag_${ev.evtId || ''}`).trim();
        return extId && extId !== 'cv_ag_' && String(ev.description || '').trim();
    });
    const pushPredicted = await classifyAgendaWithOptionalAI(pushValid.map((ev, idx) => ({
        idx,
        subject: String(ev.subject || 'ClasseViva').trim(),
        description: String(ev.description || '').trim(),
        evtCode: ev.evtCode || ''
    })));

    for (let i = 0; i < pushValid.length; i++) {
        const ev = pushValid[i];
        const extId = String(ev.external_id || `cv_ag_${ev.evtId || ''}`).trim();
        const displayDate = String(ev.date || '').trim();
        const subject = String(ev.subject || 'ClasseViva').trim();
        const desc = String(ev.description || '').trim();
        const provided = String(ev.type || '').trim().toLowerCase();
        const type = (ev.ai_classified && ALLOWED_AGENDA_TYPES.has(provided))
            ? provided
            : (pushPredicted[i] || classifyAgendaHeuristic(desc, subject, ev.evtCode));

        const exists = await db.execute({ sql: 'SELECT id FROM agenda WHERE external_id = ?', args: [extId] });
        if (exists.rows.length === 0) {
            await db.execute({
                sql: "INSERT INTO agenda (class_name, date, subject, type, description, source, external_id) VALUES (?, ?, ?, ?, ?, 'classeviva', ?)",
                args: [targetCls, displayDate, subject, type, desc, extId]
            });
            agendaAdded++;
        } else {
            await db.execute({
                sql: 'UPDATE agenda SET date = ?, subject = ?, type = ?, description = ? WHERE external_id = ?',
                args: [displayDate, subject, type, desc, extId]
            });
        }
    }

    for (const nb of noticeItems.slice(0, 60)) {
        const extId = String(nb.external_id || `cv_nb_${nb.pubId || ''}`).trim();
        if (!extId || extId === 'cv_nb_') continue;
        const evtCode = String(nb.evtCode || nb.cv_evt_code || 'CF').trim();
        const pubId = String(nb.pubId || nb.cv_pub_id || extId.replace(/^cv_nb_/, '')).trim();
        const title = String(nb.title || 'Comunicazione ClasseViva').trim();
        const body = String(nb.body || '').trim();
        const hasFullText = Boolean(nb.has_full_text) || (
            body.length > 0 &&
            !body.startsWith('Comunicazione ufficiale pubblicata su ClasseViva') &&
            !body.startsWith('Circolare pubblicata su ClasseViva')
        );
        const category = String(nb.category || 'Circolare CV').trim();
        const pubDate = String(nb.date || romeDate()).trim();

        const hasAttsField = Array.isArray(nb.attachments);
        const rawAtts = hasAttsField ? nb.attachments : [];
        const cleanAttMeta = rawAtts.map((a, idx) => ({
            attachNum: Number(a.attachNum || (101 + idx)),
            fileName: sanitizeAttachFileName(a.fileName || a.file_name, `Allegato_${idx + 1}.pdf`),
            mimeType: a.mimeType || a.mime_type || null
        }));
        const attJson = cleanAttMeta.length > 0 ? JSON.stringify(cleanAttMeta) : null;

        const exists = (await db.execute({ sql: 'SELECT id FROM notices WHERE external_id = ?', args: [extId] })).rows[0];
        let noticeId = exists ? Number(exists.id) : 0;
        if (!exists) {
            const insNb = await db.execute({
                sql: "INSERT INTO notices (class_name, title, body, category, date, author, source, external_id, cv_evt_code, cv_pub_id, attachments_json) VALUES ('ALL', ?, ?, ?, ?, 'ClasseViva', 'classeviva', ?, ?, ?, ?)",
                args: [title, body, category, pubDate, extId, evtCode, pubId, attJson]
            });
            noticeId = Number(insNb.lastInsertRowid);
            noticesAdded++;
        } else {
            await db.execute({
                sql: `UPDATE notices
                      SET title = CASE WHEN LENGTH(?) > 0 THEN ? ELSE title END,
                          body = CASE
                              WHEN ? = 1 THEN ?
                              WHEN body IS NULL OR body = '' OR body LIKE 'Comunicazione ufficiale pubblicata su ClasseViva%' OR body LIKE 'Circolare pubblicata su ClasseViva%' THEN ?
                              ELSE body
                          END,
                          category = CASE WHEN LENGTH(?) > 0 THEN ? ELSE category END,
                          date = CASE WHEN LENGTH(?) > 0 THEN ? ELSE date END,
                          cv_evt_code = ?,
                          cv_pub_id = ?,
                          attachments_json = CASE WHEN ? = 1 THEN ? ELSE attachments_json END
                      WHERE id = ?`,
                args: [title, title, hasFullText ? 1 : 0, body, body, category, category, pubDate, pubDate, evtCode, pubId, hasAttsField ? 1 : 0, attJson, noticeId]
            });
            if (hasAttsField && cleanAttMeta.length === 0) {
                await db.execute({ sql: 'DELETE FROM notice_attachments WHERE notice_id = ?', args: [noticeId] });
            }
        }

        // Se il bridge/GitHub Actions ha inviato anche i file in base64, salvali subito su Turso!
        for (let idx = 0; idx < rawAtts.length; idx++) {
            const a = rawAtts[idx];
            if (noticeId && a && a.data_base64) {
                try {
                    const b64 = String(a.data_base64).replace(/^data:[^;]+;base64,/, '').trim();
                    const buf = Buffer.from(b64, 'base64');
                    if (buf.length > 0 && buf.length <= MAX_NOTICE_ATTACH_BYTES) {
                        if (await saveNoticeAttachmentRecord(noticeId, Number(a.attachNum || (101 + idx)), a.fileName || a.file_name, a.mimeType || a.mime_type || '', buf)) attachmentsCached++;
                    }
                } catch (e) {}
            }
        }
    }

    const pushNow = Date.now();
    await setAppConfigJson('cv_meta', {
        last_sync: romeDateTime(),
        last_sync_ts: pushNow,
        last_attempt_ts: pushNow,
        last_error: null,
        source: String(req.body.source || 'cloud_bridge'),
        last_agenda_count: agendaItems.length,
        last_notices_count: noticeItems.length,
        configured: true
    });
    await logAudit(req, 'CV_BRIDGE_PUSH', targetCls, `agenda=${agendaItems.length} (+${agendaAdded}), bacheca=${noticeItems.length} (+${noticesAdded})`, u);
    res.json({ ok: true, synced_at: romeDateTime(), agenda_added: agendaAdded, notices_added: noticesAdded, attachments_cached: attachmentsCached });
});

// ================= HARDWARE PHYSICAL EVENT BUS (AZIONE FISICA -> EFFETTO SOFTWARE) =================
app.post('/api/hardware/event', async (req, res) => {
    if (!isDevice(req)) return res.status(401).json({ error: 'Chiave dispositivo non valida' });
    const deviceCode = String(req.body.device_code || 'ESP32-UNKNOWN').trim().toUpperCase();
    const eventType = String(req.body.event_type || '').trim().toLowerCase();
    const cls = String(req.body.class_name || '5AEE').trim().toUpperCase();
    const state = req.body.state;

    await db.execute({
        sql: 'INSERT INTO hardware_events (created_at, device_code, event_type, class_name, payload) VALUES (?, ?, ?, ?, ?)',
        args: [romeDateTime(), deviceCode, eventType, cls, JSON.stringify(req.body).slice(0, 300)]
    });

    if (eventType === 'exam_toggle') {
        const cur = await getAppConfigJson(`exam_mode:${cls}`, { active: false, block_bathroom: true, duration_min: 60 });
        const nextActive = state !== undefined ? Boolean(state) : !cur.active;
        const durationMin = Number(req.body.duration_min) || cur.duration_min || 60;
        const nextPayload = {
            active: nextActive,
            title: String(req.body.title || 'Verifica (Interruttore Fisico)'),
            duration_min: durationMin,
            ends_at: nextActive ? (Date.now() + durationMin * 60 * 1000) : null,
            block_bathroom: req.body.block_bathroom !== undefined ? Boolean(req.body.block_bathroom) : true,
            started_by: `HW:${deviceCode}`
        };
        await setAppConfigJson(`exam_mode:${cls}`, nextPayload);
        await logAudit(req, nextActive ? 'HW_EXAM_ON' : 'HW_EXAM_OFF', cls, `Attivato fisicamente da ${deviceCode}`);
        return res.json({ ok: true, examMode: nextPayload });
    }

    if (eventType === 'emergency_button') {
        const active = state !== undefined ? Boolean(state) : true;
        const mode = req.body.mode === 'drill' ? 'drill' : 'real';
        const nowTs = Date.now();
        const nowStr = romeDateTime();
        const payload = {
            active,
            scope: 'school',
            class_name: 'ALL',
            origin_class: cls || 'ISTITUTO',
            mode: active ? mode : null,
            triggered_at: active ? nowStr : null,
            started_ts: active ? nowTs : null,
            source: `HW:${deviceCode}`,
            class_reports: {}
        };
        if (active) {
            const insHw = await db.execute({
                sql: "INSERT INTO emergency_incidents (incident_type, class_name, source, triggered_at, triggered_ts, status, summary) VALUES (?, 'INTERO ISTITUTO', ?, ?, ?, 'active', ?)",
                args: [mode === 'drill' ? 'emergency_drill' : 'emergency_real', `HW:${deviceCode}`, nowStr, nowTs, `Allarme hardware EN54/ESP32 (${mode}) — Intero Istituto da ${deviceCode}`]
            }).catch(() => null);
            if (insHw?.lastInsertRowid) payload.incident_id = Number(insHw.lastInsertRowid);
        } else {
            await db.execute({
                sql: "UPDATE emergency_incidents SET status = 'resolved', resolved_at = ? WHERE status = 'active' AND incident_type IN ('emergency_real', 'emergency_drill')",
                args: [nowStr]
            }).catch(() => {});
        }
        await setAppConfigJson('emergency_mode:ALL', payload);
        await logAudit(req, active ? (mode === 'drill' ? 'HW_DRILL_TRIGGERED' : 'HW_EMERGENCY_TRIGGERED') : 'HW_EMERGENCY_CLEARED', 'INTERO ISTITUTO', `Allarme hardware (${mode}) su ${deviceCode}`);
        return res.json({ ok: true, emergencyState: payload });
    }

    if (eventType === 'cabinet_door') {
        const isOpen = Boolean(state);
        await db.execute({
            sql: "UPDATE esp_devices SET is_tampered = ?, status = ?, last_seen = ?, is_dummy = 0 WHERE device_code = ?",
            args: [isOpen ? 1 : 0, isOpen ? 'tamper' : 'online', Date.now(), deviceCode]
        }).catch(() => {});
        await logAudit(req, isOpen ? 'CABINET_DOOR_OPEN' : 'CABINET_DOOR_CLOSED', deviceCode, `Sportello armadio ${isOpen ? 'APERTO' : 'CHIUSO'}`);
        return res.json({ ok: true, cabinet_open: isOpen });
    }

    res.json({ ok: true, logged: true });
});


// ================= MOTORE AI GEMINI 3-TIER (PRO / BILANCIATO / VELOCE-GUARD) + AI STUDENTI SCOLASTICA =================
async function getAiDailyUsage(date = romeDate()) {
    const u = await getAppConfigJson(`ai_usage:${date}`, { count: 0, last_at: null });
    return { count: Number(u?.count || 0), last_at: u?.last_at || null, date };
}

async function incrementAiDailyUsage(date = romeDate()) {
    const cur = await getAiDailyUsage(date);
    const next = { count: cur.count + 1, last_at: romeTime(), date };
    await setAppConfigJson(`ai_usage:${date}`, next);
    return next;
}

async function getGeminiConfig() {
    const envKey = String(process.env.GEMINI_API_KEY || '').trim();
    const envModelPro = String(process.env.GEMINI_MODEL_PRO || process.env.GEMINI_MODEL || '').trim();
    const envModelBalanced = String(process.env.GEMINI_MODEL_BALANCED || '').trim();
    const envModelFast = String(process.env.GEMINI_MODEL_FAST || '').trim();
    const saved = await getAppConfigJson('ai_config', null);
    const dbKey = saved?.api_key_enc ? decryptSecret(saved.api_key_enc) : '';
    const apiKey = envKey || dbKey;

    const modelPro = envModelPro || saved?.model_pro || saved?.model_smart || saved?.model || 'gemini-4-neon';
    const modelBalanced = envModelBalanced || saved?.model_balanced || 'gemini-4-helium';
    const modelFast = envModelFast || saved?.model_fast || 'gemini-3.5-flash-lite';
    const modelGuard = saved?.model_guard || modelFast;
    const enabled = saved?.enabled !== undefined ? Boolean(saved.enabled) : true;
    const onlyAdmin = saved?.only_admin !== undefined ? Boolean(saved.only_admin) : !Boolean(envKey);
    const kioskAiEnabled = saved?.kiosk_ai_enabled !== undefined ? Boolean(saved.kiosk_ai_enabled) : true;
    const studentAiMode = ['off', 'whitelist', 'all'].includes(saved?.student_ai_mode) ? saved.student_ai_mode : 'whitelist';
    const allowedStudents = Array.isArray(saved?.allowed_student_usernames)
        ? saved.allowed_student_usernames.map(s => String(s).trim().toLowerCase()).filter(Boolean)
        : ['navarroli.antonio'];
    const dailyLimit = Math.max(5, Math.min(5000, Number(saved?.daily_limit ?? 100)));
    const privacyPseudonymize = saved?.privacy_pseudonymize !== undefined ? Boolean(saved.privacy_pseudonymize) : true;
    const cachedModels = Array.isArray(saved?.cached_models) ? saved.cached_models : [];

    return {
        apiKey,
        model: modelBalanced,
        modelPro,
        modelBalanced,
        modelFast,
        modelGuard,
        enabled,
        onlyAdmin,
        kioskAiEnabled,
        studentAiMode,
        allowedStudents,
        dailyLimit,
        privacyPseudonymize,
        cachedModels,
        configured: Boolean(apiKey),
        fromEnv: Boolean(envKey),
        llmUrl: String(process.env.LLM_API_URL || '').trim()
    };
}

function canUserUseAi(user, cfg, isKioskReq = false) {
    if (!cfg || !cfg.configured || !cfg.enabled) return false;
    if (isKioskReq) {
        if (!cfg.kioskAiEnabled) return false;
        if (!user || user.role === 'kiosk') return true; // Account dedicato Kiosk Laboratorio o x-device-key
        if (user.role === 'admin') return true;
        if (user.role === 'dirigente' || user.role === 'docente') return !cfg.onlyAdmin;
        if (cfg.studentAiMode === 'off') return false;
        if (cfg.studentAiMode === 'all') return !cfg.onlyAdmin;
        return cfg.allowedStudents.includes(String(user.username || '').toLowerCase());
    }
    if (!user) return false;
    if (user.role === 'admin') return true;
    if (user.role === 'studente') {
        if (cfg.studentAiMode === 'off') return false;
        if (cfg.studentAiMode === 'all') return !cfg.onlyAdmin;
        return cfg.allowedStudents.includes(String(user.username || '').toLowerCase());
    }
    return !cfg.onlyAdmin;
}

function sanitizeModelId(raw) {
    return String(raw || '').trim().replace(/^models\//i, '').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 80);
}

async function fetchAvailableGeminiModels(apiKey) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models?pageSize=100&key=${encodeURIComponent(apiKey)}`;
        const resp = await fetch(url, { method: 'GET', signal: ctrl.signal });
        clearTimeout(timer);
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
            return { ok: false, error: data?.error?.message || `HTTP ${resp.status}` };
        }
        const rawList = Array.isArray(data.models) ? data.models : [];
        const usable = rawList
            .filter(m => {
                const methods = Array.isArray(m.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
                const id = String(m.name || '').replace(/^models\//, '').toLowerCase();
                if (!methods.includes('generateContent')) return false;
                if (/(embedding|imagen|veo|lyria|aqa|tts|audio-only|robotics|transcribe|-image)/i.test(id)) return false;
                return true;
            })
            .map(m => ({
                id: String(m.name || '').replace(/^models\//, ''),
                display_name: String(m.displayName || m.name || '').replace(/^models\//, ''),
                input_limit: Number(m.inputTokenLimit || 0),
                output_limit: Number(m.outputTokenLimit || 0)
            }));

        usable.sort((a, b) => {
            const score = (id) => {
                const m = id.match(/gemini-(\d+)(?:\.(\d+))?/i);
                const maj = m ? Number(m[1]) : 0;
                const min = m && m[2] ? Number(m[2]) : 0;
                const boost = /neon|pro/i.test(id) ? 0.5 : (/flash-lite/i.test(id) ? 0.2 : (/flash/i.test(id) ? 0.35 : 0.4));
                return maj * 100 + min * 10 + boost;
            };
            return score(b.id) - score(a.id) || a.id.localeCompare(b.id);
        });
        return { ok: true, models: usable };
    } catch (e) {
        clearTimeout(timer);
        return { ok: false, error: e.name === 'AbortError' ? 'Timeout lettura modelli Google' : e.message };
    }
}

async function callGeminiText({
    systemInstruction,
    contents = null,
    userPrompt = '',
    jsonMode = false,
    temperature = 0.25,
    timeoutMs = 24000,
    apiKeyOverride = null,
    modelOverride = null,
    tier = 'balanced',
    requester = null,
    isKiosk = false,
    bypassGuards = false
}) {
    const cfg = await getGeminiConfig();
    const apiKey = String(apiKeyOverride || cfg.apiKey || '').trim();
    if (!apiKey) return { ok: false, error: 'Chiave API Gemini non configurata' };

    if (!bypassGuards) {
        if (!cfg.enabled) {
            return { ok: false, blocked: 'disabled', error: "Motore AI momentaneamente spento dall'Amministratore (Kill-Switch attivo)" };
        }
        if (!canUserUseAi(requester, cfg, isKiosk)) {
            return { ok: false, blocked: 'not_allowed', error: 'Accesso AI non ancora abilitato per questo account (Modalità Test Privata)' };
        }
        const usage = await getAiDailyUsage();
        if (usage.count >= cfg.dailyLimit) {
            return { ok: false, blocked: 'daily_limit', error: `Limite giornaliero di sicurezza raggiunto (${usage.count}/${cfg.dailyLimit} richieste)` };
        }
    }

    const baseModel = tier === 'guard'
        ? cfg.modelGuard
        : (tier === 'fast' ? cfg.modelFast : (tier === 'pro' ? cfg.modelPro : cfg.modelBalanced));
    const chosen = sanitizeModelId(modelOverride || baseModel) || 'gemini-4-helium';

    const fallbackPool = [chosen, cfg.modelBalanced, cfg.modelFast, 'gemini-2.5-flash', 'gemini-2.5-flash-lite']
        .map(sanitizeModelId)
        .filter(Boolean);
    const modelsToTry = [...new Set(fallbackPool)];
    let lastErr = 'Errore sconosciuto Gemini API';
    let firstFailedInfo = null;

    const finalContents = Array.isArray(contents) && contents.length > 0
        ? contents
        : [{ role: 'user', parts: [{ text: userPrompt }] }];

    for (const model of modelsToTry) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
            const payload = {
                contents: finalContents,
                generationConfig: {
                    temperature,
                    ...(jsonMode ? { responseMimeType: 'application/json' } : {})
                }
            };
            if (systemInstruction) {
                payload.systemInstruction = { parts: [{ text: systemInstruction }] };
            }
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
            const resp = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                signal: ctrl.signal
            });
            clearTimeout(timer);
            const data = await resp.json().catch(() => ({}));
            if (!resp.ok) {
                const msg = data?.error?.message || `HTTP ${resp.status}`;
                lastErr = `${model}: ${msg}`;
                if (!firstFailedInfo && model === chosen) firstFailedInfo = `${model} (${resp.status === 429 ? 'quota Free 0/esaurita' : 'non disponibile'})`;
                if ([404, 429, 503].includes(resp.status) || /not found|not supported|quota|limit:\s*0|resource_exhausted/i.test(msg)) {
                    continue;
                }
                return { ok: false, error: lastErr, status: resp.status };
            }
            const text = (data?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
            if (text) {
                if (!bypassGuards) await incrementAiDailyUsage().catch(() => {});
                return {
                    ok: true,
                    text,
                    model,
                    fallback_notice: (model !== chosen && firstFailedInfo) ? `Auto-fallback da ${firstFailedInfo} → ${model}` : null
                };
            }
            lastErr = `${model}: risposta vuota`;
        } catch (e) {
            clearTimeout(timer);
            lastErr = `${model}: ${e.name === 'AbortError' ? 'Timeout' : e.message}`;
        }
    }
    return { ok: false, error: lastErr };
}

async function detectRequestedClassFromQuery(query, fallbackCls) {
    const fallback = String(fallbackCls || '5AEE').trim().toUpperCase();
    try {
        const depts = await getAppConfigJson('classes', SEED_CONFIG.classes);
        const allCls = [];
        for (const d of (depts || [])) {
            for (const c of (d.classes || [])) allCls.push(String(c).trim());
        }
        const qUpper = String(query || '').toUpperCase();
        // Ordina per lunghezza decrescente per evitare match parziali (es. "5 MA/R" prima di "5A")
        allCls.sort((a, b) => b.length - a.length);
        for (const c of allCls) {
            const escaped = c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const re = new RegExp(`(^|[^A-Z0-9])${escaped}([^A-Z0-9]|$)`, 'i');
            if (re.test(qUpper)) return c.toUpperCase();
        }
    } catch (e) {}
    return fallback;
}

async function buildClassAttendanceSnapshotForAi(cls, date = romeDate()) {
    const [studsRes, attRes] = await Promise.all([
        db.execute({
            sql: "SELECT id, full_name, desk_id, workbench_id FROM users WHERE role = 'studente' AND class_name = ? AND COALESCE(archived, 0) = 0 ORDER BY full_name ASC",
            args: [cls]
        }),
        db.execute({
            sql: "SELECT student_id, status, time, first_in, exit_time FROM attendance WHERE class_name = ? AND date = ?",
            args: [cls, date]
        })
    ]);
    const attMap = {};
    attRes.rows.forEach(r => { attMap[Number(r.student_id)] = r; });

    const presenti = [], inBagno = [], ritardi = [], uscite = [], fuoriAula = [], assenti = [];
    for (const s of studsRes.rows) {
        const a = attMap[Number(s.id)];
        const st = a?.status || 'assente';
        const entry = a?.first_in || a?.time || null;
        if (st === 'presente') presenti.push({ nome: s.full_name, ingresso: entry });
        else if (st === 'bagno') inBagno.push({ nome: s.full_name, uscito_alle: a?.time || null });
        else if (st === 'ritardo' || st === 'seconda_ora') ritardi.push({ nome: s.full_name, stato: st, ingresso: entry });
        else if (st === 'uscita_anticipata' || st === 'uscita_casa') uscite.push({ nome: s.full_name, stato: st, uscita: a?.exit_time || a?.time || null });
        else if (st === 'fuori_aula') fuoriAula.push({ nome: s.full_name, ora: a?.time || null });
        else assenti.push(s.full_name);
    }
    return {
        classe: cls,
        data: date,
        totale_studenti: studsRes.rows.length,
        conteggio_presenti_effettivi: presenti.length + inBagno.length + ritardi.length + fuoriAula.length,
        presenti_in_aula: presenti,
        in_bagno_ora: inBagno,
        ritardi_e_seconde_ore: ritardi,
        fuori_aula: fuoriAula,
        uscite_anticipate_o_a_casa: uscite,
        assenti
    };
}

async function buildLiveTelemetryForAi(cls) {
    const today = romeDate();
    const [attSnap, devs, invRes, loans, tickets, wcQ, resetReqs, noticesRes, agRes, sigsRes] = await Promise.all([
        buildClassAttendanceSnapshotForAi(cls, today),
        db.execute('SELECT device_code, device_name, fleet_id, class_name, status, battery_level, rssi, fw_version, is_tampered, tamper_reason, chip_temp_c, reset_reason FROM esp_devices'),
        db.execute('SELECT item_code, name, model, shelf_position, total_qty, available_qty, COALESCE(broken_qty, 0) as broken_qty FROM lab_inventory ORDER BY id ASC'),
        db.execute({ sql: "SELECT unit_label, workbench_id, student_name, taken_at FROM lab_loans WHERE status = 'out' AND class_name = ?", args: [cls] }),
        db.execute("SELECT target_name, issue, severity, created_at FROM lab_tickets WHERE status = 'open' LIMIT 15"),
        db.execute({ sql: 'SELECT student_name, booked_at FROM bathroom_queue WHERE class_name = ? ORDER BY id ASC', args: [cls] }),
        db.execute("SELECT COUNT(*) as c FROM password_reset_requests WHERE status = 'pending'"),
        db.execute({ sql: "SELECT id, date, category, title, body, source, attachments_json FROM notices WHERE class_name IN ('ALL', ?) ORDER BY date DESC, id DESC LIMIT 25", args: [cls] }),
        db.execute({ sql: "SELECT date, subject, type, description FROM agenda WHERE class_name = ? ORDER BY id DESC LIMIT 15", args: [cls] }),
        db.execute({ sql: "SELECT hour, subject, topic, teacher FROM signatures WHERE class_name = ? AND date = ? ORDER BY hour ASC", args: [cls, today] })
    ]);
    return {
        classe_corrente: cls,
        data: today,
        ora: romeTime(),
        presenze_oggi: attSnap,
        coda_bagno: wcQ.rows,
        firme_registro_oggi: sigsRes.rows,
        agenda_classe: agRes.rows,
        circolari_bacheca: noticesRes.rows.map(n => ({
            data: n.date,
            categoria: n.category,
            titolo: n.title,
            testo: String(n.body || '').slice(0, 450),
            allegati: (() => { try { return JSON.parse(n.attachments_json || '[]').map(a => a.fileName); } catch (e) { return []; } })()
        })),
        inventario_laboratorio: invRes.rows,
        strumenti_lab_fuori_count: loans.rows.length,
        strumenti_lab_fuori: loans.rows,
        ticket_guasti_aperti: tickets.rows,
        richieste_reset_password_pendenti: Number(resetReqs.rows[0]?.c || 0),
        dispositivi_esp32: devs.rows
    };
}

async function buildStudentSchoolContextForAi(cls, studentName) {
    const today = romeDate();
    const [attSnap, noticesRes, agRes, invRes, loansRes, wcQ] = await Promise.all([
        buildClassAttendanceSnapshotForAi(cls, today),
        db.execute({ sql: "SELECT date, category, title, body, attachments_json FROM notices WHERE class_name IN ('ALL', ?) ORDER BY date DESC, id DESC LIMIT 25", args: [cls] }),
        db.execute({ sql: "SELECT date, subject, type, description FROM agenda WHERE class_name = ? ORDER BY id DESC LIMIT 20", args: [cls] }),
        db.execute('SELECT item_code, name, model, shelf_position, total_qty, available_qty FROM lab_inventory ORDER BY id ASC'),
        db.execute({ sql: "SELECT unit_label, workbench_id, taken_at FROM lab_loans WHERE status = 'out' AND class_name = ?", args: [cls] }),
        db.execute({ sql: 'SELECT COUNT(*) as c FROM bathroom_queue WHERE class_name = ?', args: [cls] })
    ]);
    return {
        studente: studentName,
        classe: cls,
        data_oggi: today,
        ora: romeTime(),
        presenze_classe_oggi: attSnap,
        studenti_in_coda_bagno: Number(wcQ.rows[0]?.c || 0),
        agenda_classe: agRes.rows,
        inventario_laboratorio: invRes.rows,
        strumenti_lab_fuori_classe: loansRes.rows,
        circolari_scuola: noticesRes.rows.map(n => ({
            data: n.date,
            categoria: n.category,
            titolo: n.title,
            testo: String(n.body || '').slice(0, 500),
            allegati: (() => { try { return JSON.parse(n.attachments_json || '[]').map(a => a.fileName); } catch (e) { return []; } })()
        }))
    };
}

app.get('/api/admin/ai/config', requireAdmin, async (req, res) => {
    const [cfg, usage] = await Promise.all([getGeminiConfig(), getAiDailyUsage()]);
    res.json({
        configured: cfg.configured,
        from_env: cfg.fromEnv,
        model_pro: cfg.modelPro,
        model_balanced: cfg.modelBalanced,
        model_fast: cfg.modelFast,
        model_guard: cfg.modelGuard,
        enabled: cfg.enabled,
        only_admin: cfg.onlyAdmin,
        kiosk_ai_enabled: cfg.kioskAiEnabled,
        student_ai_mode: cfg.studentAiMode,
        allowed_student_usernames: cfg.allowedStudents,
        daily_limit: cfg.dailyLimit,
        privacy_pseudonymize: cfg.privacyPseudonymize,
        usage_today: usage.count,
        cached_models: cfg.cachedModels,
        key_masked: cfg.apiKey ? `${cfg.apiKey.slice(0, 6)}...${cfg.apiKey.slice(-4)}` : null
    });
});

app.post('/api/admin/ai/models', requireAdmin, async (req, res) => {
    const cfg = await getGeminiConfig();
    const apiKey = String(req.body.api_key || cfg.apiKey || '').trim();
    if (!apiKey) return res.status(400).json({ error: 'Inserisci o salva prima una chiave API Gemini per elencare i modelli del tuo account' });

    const out = await fetchAvailableGeminiModels(apiKey);
    if (!out.ok) return res.status(502).json({ error: out.error });

    const cur = await getAppConfigJson('ai_config', {});
    await setAppConfigJson('ai_config', {
        ...cur,
        cached_models: out.models,
        models_synced_at: romeDateTime()
    });
    res.json({ ok: true, count: out.models.length, models: out.models });
});

app.post('/api/admin/ai/config', requireAdmin, async (req, res) => {
    if (req.body.clear) {
        await db.execute("DELETE FROM app_config WHERE key = 'ai_config'");
        await logAudit(req, 'AI_GEMINI_CONFIG_CLEARED', 'Gemini API', 'Chiave API e configurazione rimosse dal database');
        return res.json({ ok: true, cleared: true });
    }
    const cur = await getAppConfigJson('ai_config', {});
    const rawKey = String(req.body.api_key || '').trim();
    const modelPro = sanitizeModelId(req.body.model_pro || cur?.model_pro || 'gemini-4-neon') || 'gemini-4-neon';
    const modelBalanced = sanitizeModelId(req.body.model_balanced || cur?.model_balanced || 'gemini-4-helium') || 'gemini-4-helium';
    const modelFast = sanitizeModelId(req.body.model_fast || cur?.model_fast || 'gemini-3.5-flash-lite') || 'gemini-3.5-flash-lite';
    const enabled = req.body.enabled !== undefined ? Boolean(req.body.enabled) : (cur?.enabled !== false);
    const onlyAdmin = req.body.only_admin !== undefined ? Boolean(req.body.only_admin) : (cur?.only_admin !== undefined ? Boolean(cur.only_admin) : true);
    const kioskAiEnabled = req.body.kiosk_ai_enabled !== undefined ? Boolean(req.body.kiosk_ai_enabled) : (cur?.kiosk_ai_enabled !== false);
    const studentAiMode = ['off', 'whitelist', 'all'].includes(req.body.student_ai_mode)
        ? req.body.student_ai_mode
        : (cur?.student_ai_mode || 'whitelist');
    let allowedStudents = Array.isArray(cur?.allowed_student_usernames) ? cur.allowed_student_usernames : ['navarroli.antonio'];
    if (req.body.allowed_student_usernames !== undefined) {
        const rawList = Array.isArray(req.body.allowed_student_usernames)
            ? req.body.allowed_student_usernames
            : String(req.body.allowed_student_usernames || '').split(/[\s,;]+/);
        allowedStudents = [...new Set(rawList.map(x => String(x || '').trim().toLowerCase()).filter(Boolean))];
    }
    const dailyLimit = Math.max(5, Math.min(5000, Number(req.body.daily_limit ?? cur?.daily_limit ?? 100)));
    const privacyPseudonymize = req.body.privacy_pseudonymize !== undefined ? Boolean(req.body.privacy_pseudonymize) : (cur?.privacy_pseudonymize !== undefined ? Boolean(cur.privacy_pseudonymize) : true);

    const nextCfg = {
        ...cur,
        model: modelBalanced,
        model_pro: modelPro,
        model_balanced: modelBalanced,
        model_fast: modelFast,
        model_guard: modelFast,
        enabled,
        only_admin: onlyAdmin,
        kiosk_ai_enabled: kioskAiEnabled,
        student_ai_mode: studentAiMode,
        allowed_student_usernames: allowedStudents,
        daily_limit: dailyLimit,
        privacy_pseudonymize: privacyPseudonymize,
        api_key_enc: rawKey ? encryptSecret(rawKey) : (cur?.api_key_enc || null),
        updated_at: romeDateTime()
    };
    if (!nextCfg.api_key_enc && !(process.env.GEMINI_API_KEY || '').trim()) {
        return res.status(400).json({ error: 'Inserisci una chiave API Google Gemini' });
    }
    await setAppConfigJson('ai_config', nextCfg);
    await logAudit(req, 'AI_GEMINI_CONFIG_SAVED', `${modelPro} | ${modelBalanced} | ${modelFast}`, `enabled=${enabled}, only_admin=${onlyAdmin}, students=${studentAiMode}(${allowedStudents.length}), limit=${dailyLimit}/g`);
    res.json({ ok: true, model_pro: modelPro, model_balanced: modelBalanced, model_fast: modelFast, enabled, only_admin: onlyAdmin, student_ai_mode: studentAiMode, allowed_student_usernames: allowedStudents, daily_limit: dailyLimit });
});

app.post('/api/admin/ai/test', requireAdmin, async (req, res) => {
    const rawKey = String(req.body.api_key || '').trim() || null;
    const model = sanitizeModelId(req.body.model || '') || null;
    const out = await callGeminiText({
        systemInstruction: 'Rispondi in massimo 12 parole in italiano confermando il modello e che SmartCheck OS è connesso.',
        userPrompt: 'Test connessione SmartCheck OS.',
        apiKeyOverride: rawKey,
        modelOverride: model,
        timeoutMs: 14000,
        bypassGuards: true
    });
    if (!out.ok) return res.status(502).json({ error: out.error });
    res.json({ ok: true, model: out.model, reply: out.text, fallback_notice: out.fallback_notice || null });
});

async function handleAiStatusReq(req, res) {
    const [cfg, usage] = await Promise.all([getGeminiConfig(), getAiDailyUsage()]);
    const isKiosk = Boolean(isDevice(req) || req.query.kiosk === '1');
    const isAdmin = req.user?.role === 'admin';
    const usableByMe = canUserUseAi(req.user, cfg, isKiosk);
    const mode = usableByMe ? 'gemini' : (cfg.llmUrl ? 'custom_llm' : 'local_rules');
    const model = usableByMe
        ? `${cfg.modelPro} · ${cfg.modelBalanced} · ${cfg.modelFast}`
        : (!cfg.enabled ? 'AI SPENTA (KILL-SWITCH)' : 'AI NON ABILITATA SU QUESTO ACCOUNT');
    res.json({
        mode,
        model,
        configured: cfg.configured,
        enabled: cfg.enabled,
        only_admin: cfg.onlyAdmin,
        kiosk_ai_enabled: cfg.kioskAiEnabled,
        usable_by_me: usableByMe,
        is_student: req.user?.role === 'studente',
        from_env: cfg.fromEnv,
        model_pro: cfg.modelPro,
        model_balanced: cfg.modelBalanced,
        model_fast: cfg.modelFast,
        model_guard: cfg.modelGuard,
        daily_limit: cfg.dailyLimit,
        privacy_pseudonymize: cfg.privacyPseudonymize,
        usage_today: usage.count,
        cached_models: isAdmin ? cfg.cachedModels : []
    });
}

app.get('/api/ai/history', async (req, res) => {
    const meId = Number(req.user.id);
    const r = await db.execute({
        sql: 'SELECT id, role, content, model, date, time FROM ai_user_messages WHERE user_id = ? ORDER BY id DESC LIMIT 40',
        args: [meId]
    });
    res.json({ messages: r.rows.reverse().map(m => ({ ...m, id: Number(m.id) })) });
});

app.delete('/api/ai/history', async (req, res) => {
    await db.execute({ sql: 'DELETE FROM ai_user_messages WHERE user_id = ?', args: [Number(req.user.id)] });
    res.json({ ok: true });
});


async function buildGdprPseudonymizer(cls) {
    const r = await db.execute({
        sql: "SELECT full_name, username, email FROM users WHERE role = 'studente' AND COALESCE(archived, 0) = 0 AND (class_name = ? OR ? = 'ALL') ORDER BY id ASC",
        args: [cls || '5AEE', cls || '5AEE']
    });
    const toAlias = [];
    const fromAlias = [];
    (r.rows || []).forEach((u, idx) => {
        const alias = `Alunno_${String(idx + 1).padStart(2, '0')}`;
        const full = String(u.full_name || '').trim();
        if (full.length >= 3) {
            toAlias.push({ raw: full, alias });
            fromAlias.push({ alias, raw: full });
        }
        const email = String(u.email || '').trim();
        if (email.length >= 5) toAlias.push({ raw: email, alias: `${alias}@scuola.local` });
    });
    toAlias.sort((a, b) => b.raw.length - a.raw.length);
    const escRx = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return {
        count: fromAlias.length,
        mask(text) {
            let out = String(text || '');
            for (const p of toAlias) {
                out = out.replace(new RegExp(escRx(p.raw), 'gi'), p.alias);
            }
            return out;
        },
        unmask(text) {
            let out = String(text || '');
            for (const p of fromAlias) {
                out = out.replace(new RegExp(`\\b${escRx(p.alias)}\\b`, 'g'), p.raw);
            }
            return out;
        }
    };
}

async function handleAiProblemSolver(req, res) {
    const query = String(req.body.query || '').trim().slice(0, 1500);
    const isKioskDevice = (isDevice(req) && !req.user) || req.user?.role === 'kiosk';
    const isKiosk = Boolean(isKioskDevice || req.body.source === 'kiosk' || req.path === '/kiosk/ai');
    const isStud = req.user?.role === 'studente';
    const isAdmin = req.user?.role === 'admin';
    const baseCls = isStud
        ? String(req.user?.class_name || '5AEE').trim().toUpperCase()
        : String(req.body.class_name || req.user?.class_name || '5AEE').trim().toUpperCase();
    const cls = isStud ? baseCls : await detectRequestedClassFromQuery(query, baseCls);
    const tier = ['pro', 'balanced', 'fast'].includes(req.body.model_tier) ? req.body.model_tier : 'balanced';
    const explicitModel = isAdmin ? sanitizeModelId(req.body.model_id || '') : '';
    if (!query) return res.status(400).json({ error: 'Scrivi una domanda o descrivi il problema' });

    const cfg = await getGeminiConfig();
    if (!cfg.configured && !cfg.llmUrl) {
        return res.json({ mode: 'local_rules', fallback: true });
    }
    if (!canUserUseAi(req.user, cfg, isKiosk)) {
        return res.status(403).json({ error: !cfg.enabled ? "AI momentaneamente spenta dall'Amministratore" : 'Assistente AI non abilitato su questo terminale o account.' });
    }

    const meId = req.user ? Number(req.user.id) : null;
    const prevRows = meId
        ? (await db.execute({
            sql: 'SELECT role, content FROM ai_user_messages WHERE user_id = ? ORDER BY id DESC LIMIT 8',
            args: [meId]
        })).rows.reverse()
        : [];

    let sys = '';
    let contextBlock = '';
    if (isStud || isKioskDevice) {
        const stuCtx = await buildStudentSchoolContextForAi(cls, isKioskDevice ? `Terminale Kiosk ${cls}` : req.user.name);
        sys = [
            isKioskDevice
                ? "Sei l'assistente AI del terminale Kiosk/LIM di SmartCheck OS in aula o laboratorio di un Istituto Tecnico Industriale."
                : "Sei l'assistente AI scolastico personale di SmartCheck OS per gli studenti di un Istituto Tecnico Industriale.",
            'REGOLA FONDAMENTALE DI CONTESTO: Puoi rispondere ESCLUSIVAMENTE a domande attinenti alla scuola, allo studio (elettronica, elettrotecnica, sistemi automatici, TPSEE, matematica, fisica, italiano, inglese, storia, chimica, meccanica), alle presenze della tua classe (campo presenze_classe_oggi), ai compiti/verifiche in agenda, alle circolari scolastiche (recenti o passate), all\'inventario/strumenti di laboratorio e al funzionamento pratico di SmartCheck. Rispondi in modo diretto solo a ciò che viene chiesto.',
            'Se vengono fatte domande fuori dal contesto scolastico (pettegolezzi, vita privata, politica, contenuti inappropriati, richieste non didattiche), rifiuta con gentilezza in 1-2 righe ricordando che questa chat è dedicata esclusivamente allo studio e alle attività scolastiche.',
            'Rispondi in italiano chiaro, didattico e conciso. Se ti chiedono di una circolare, usa il contesto delle circolari allegate citando data e titolo senza inventare dettagli assenti.'
        ].join(' ');
        contextBlock = `CONTESTO SCOLASTICO LIVE (CLASSE ${cls}):\n${JSON.stringify(stuCtx)}`;
    } else {
        const telemetry = await buildLiveTelemetryForAi(cls);
        sys = [
            "Sei l'assistente AI scolastico e tecnico di SmartCheck OS in un Istituto Tecnico Industriale.",
            'REGOLA FONDAMENTALE: Rispondi in modo diretto, conciso e strettamente PERTINENTE alla domanda ricevuta, restando esclusivamente in ambito scolastico/SmartCheck.',
            'Se ti chiedono chi è presente, assente, in bagno, in ritardo o uscito in una classe, leggi SOLO il campo presenze_oggi e fornisci l\'elenco chiaro (NON parlare mai di dispositivi ESP32, RSSI o telemetria hardware se non richiesti esplicitamente!).',
            'Se ti chiedono di laboratorio/armadio, usa inventario_laboratorio, strumenti_lab_fuori e ticket_guasti_aperti. Se ti chiedono di circolari o compiti/verifiche, usa circolari_bacheca e agenda_classe. Usa dispositivi_esp32 SOLO per domande su lettori ESP32, NFC, batteria, Wi-Fi o allarmi tamper.',
            'Rispondi in italiano chiaro senza inventare dati assenti dal contesto.'
        ].join(' ');
        contextBlock = `RUOLO OPERATORE: ${req.user?.role || 'staff'}${isKiosk ? ' (via Kiosk/LIM)' : ''}\nDATI SCOLASTICI LIVE (CLASSE ${cls}):\n${JSON.stringify(telemetry)}`;
    }

    const gdpr = cfg.privacyPseudonymize ? await buildGdprPseudonymizer(cls) : null;
    const safeMask = t => (gdpr ? gdpr.mask(t) : String(t || ''));
    const contents = prevRows.map(m => ({
        role: m.role === 'model' ? 'model' : 'user',
        parts: [{ text: safeMask(String(m.content || '').slice(0, 1200)) }]
    }));
    contents.push({
        role: 'user',
        parts: [{ text: safeMask(`${contextBlock}\n\nDOMANDA DELL'UTENTE:\n${query}`) }]
    });

    const today = romeDate();
    const nowTime = romeTime();

    if (cfg.configured) {
        const out = await callGeminiText({
            systemInstruction: sys,
            contents,
            temperature: tier === 'fast' ? 0.2 : 0.3,
            timeoutMs: 25000,
            modelOverride: explicitModel || null,
            tier,
            requester: req.user,
            isKiosk
        });
        if (out.ok) {
            const finalAnswer = gdpr ? gdpr.unmask(out.text) : out.text;
            if (meId) {
                const nowMs = Date.now();
                await db.batch([
                    {
                        sql: 'INSERT INTO ai_user_messages (user_id, role, content, model, date, time, ts) VALUES (?, ?, ?, ?, ?, ?, ?)',
                        args: [meId, 'user', query, null, today, nowTime, nowMs]
                    },
                    {
                        sql: 'INSERT INTO ai_user_messages (user_id, role, content, model, date, time, ts) VALUES (?, ?, ?, ?, ?, ?, ?)',
                        args: [meId, 'model', finalAnswer, out.model, today, nowTime, nowMs + 1]
                    }
                ], 'write');
            }
            return res.json({ mode: 'gemini', model: out.model, answer: finalAnswer, privacy_pseudonymized: Boolean(gdpr), fallback_notice: out.fallback_notice || null });
        }
        console.warn('[Gemini Help fallback]:', out.error);
        return res.json({ mode: 'local_rules', fallback: true, ai_error: out.error });
    }

    res.json({ mode: 'local_rules', fallback: true });
}

app.get('/api/ai/status', handleAiStatusReq);
app.post('/api/ai/help', handleAiProblemSolver);
app.post('/api/kiosk/ai', handleAiProblemSolver);
app.get('/api/admin/ai/status', requireAdmin, handleAiStatusReq);
app.post('/api/admin/ai/chat', requireAdmin, handleAiProblemSolver);

// ================= SISTEMA CHAT INTERNE + AI MODERAZIONE + SALVATAGGIO FINE GIORNATA =================
function resolveAllowedChatChannel(roleA, roleB) {
    const pair = [roleA, roleB].sort().join(':');
    if (pair === 'admin:docente') return { channel_type: 'admin_docente', ai_monitored: 1 };
    if (pair === 'dirigente:docente') return { channel_type: 'dirigente_docente', ai_monitored: 1 };
    if (pair === 'admin:dirigente') return { channel_type: 'admin_dirigente', ai_monitored: 0 };
    if (pair === 'docente:docente') return { channel_type: 'docente_docente', ai_monitored: 0 };
    return null;
}

function heuristicChatModeration(body) {
    const text = String(body || '').trim();
    const low = text.toLowerCase();
    if (/(vaffancul|stronzo|bastard|idiota|cretino|coglion|deficien|schifos|merda|puttana|troia)/i.test(low)) {
        return { flagged: true, category: 'linguaggio_inappropriato', warning: 'Linguaggio offensivo o non idoneo a una chat scolastica di servizio.' };
    }
    if (/(password\s*[:=]\s*\S+|pin\s*[:=]\s*\d{4,}|codice\s+fiscale\s+[a-z0-9]{16}|carta\s+di\s+credito|iban\s+it)/i.test(low)) {
        return { flagged: true, category: 'dati_sensibili', warning: 'Evita di condividere password o dati personali/finanziari sensibili in chat.' };
    }
    if (/(spettegol|pettegolezz|fatti\s+privati|vita\s+privata|divorzio|amante|politica|partito|elezioni|vota\s+per|scommess|schedina|fantacalcio|partita\s+di\s+ieri)/i.test(low)) {
        return { flagged: true, category: 'fuori_tema', warning: 'Questa chat è riservata alla risoluzione di problematiche e comunicazioni scolastiche.' };
    }
    return { flagged: false, category: null, warning: null };
}

// Chiamata SOLO per chat con ai_monitored === 1 (Admin <-> Docente e Dirigente <-> Docente).
// MAI chiamata sulle chat Docente <-> Docente!
async function moderateChatMessageWithAI(body, recentMessages, channelType, requester = null) {
    const quick = heuristicChatModeration(body);
    const cfg = await getGeminiConfig();
    if (!cfg.configured || !cfg.enabled || (cfg.onlyAdmin && requester?.role !== 'admin')) return quick;

    const historyText = (recentMessages || []).slice(-6).map(m => `${m.sender_role} (${m.sender_name}): ${m.body}`).join('\n');
    const sys = [
        'Sei il moderatore AI discreto di una chat scolastica interna riservata a problematiche tecniche, organizzative o didattiche tra Dirigente/Admin e Docenti.',
        "Valuta se l'ULTIMO messaggio introduce tematiche di cui NON si dovrebbe parlare in questo canale: insulti/attacchi personali, pettegolezzi o commenti inappropriati su colleghi/alunni/famiglie, politica/argomenti personali completamente estranei alla scuola, condivisione impropria di password/dati clinici/sensibili, o toni offensivi.",
        'Non segnalare normali segnalazioni tecniche, problemi con studenti/classi trattati in modo professionale, richieste su registro/NFC/ESP32/laboratori o saluti brevi.',
        'Rispondi SOLO in JSON con schema: {"flagged": boolean, "category": "none"|"fuori_tema"|"linguaggio_inappropriato"|"dati_sensibili"|"pettegolezzi", "warning": "breve avviso educato in italiano (vuoto se flagged=false)"}'
    ].join(' ');

    const out = await callGeminiText({
        systemInstruction: sys,
        userPrompt: `CANALE: ${channelType}
MESSAGGI RECENTI:
${historyText || '(nessuno)'}

ULTIMO MESSAGGIO DA VALUTARE:
${body}`,
        jsonMode: true,
        temperature: 0,
        timeoutMs: 7500,
        tier: 'guard',
        requester
    });

    if (out.ok) {
        try {
            const cleaned = out.text.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
            const parsed = JSON.parse(cleaned);
            if (typeof parsed.flagged === 'boolean') {
                return {
                    flagged: parsed.flagged,
                    category: parsed.flagged ? String(parsed.category || 'avviso_ai').slice(0, 40) : null,
                    warning: parsed.flagged ? String(parsed.warning || 'Tematica segnalata come non idonea al canale di servizio.').slice(0, 220) : null
                };
            }
        } catch (e) {}
    }
    return quick;
}

async function archiveDailyChats({ date = romeDate(), savedBy = 'ESP32', source = 'auto_esp32' } = {}) {
    const msgsRes = await db.execute({
        sql: `SELECT m.*, t.channel_type, t.ai_monitored, t.user_a, t.user_b,
                     ua.full_name as user_a_name, ua.role as user_a_role,
                     ub.full_name as user_b_name, ub.role as user_b_role
              FROM chat_messages m
              JOIN chat_threads t ON t.id = m.thread_id
              JOIN users ua ON ua.id = t.user_a
              JOIN users ub ON ub.id = t.user_b
              WHERE m.date = ?
              ORDER BY m.thread_id ASC, m.id ASC`,
        args: [date]
    });

    const threadsMap = {};
    let flaggedCount = 0;
    for (const row of msgsRes.rows) {
        const tid = Number(row.thread_id);
        if (!threadsMap[tid]) {
            threadsMap[tid] = {
                thread_id: tid,
                channel_type: row.channel_type,
                ai_monitored: Number(row.ai_monitored) === 1,
                participants: [
                    { id: Number(row.user_a), name: row.user_a_name, role: row.user_a_role },
                    { id: Number(row.user_b), name: row.user_b_name, role: row.user_b_role }
                ],
                messages: []
            };
        }
        if (Number(row.ai_flagged) === 1) flaggedCount++;
        threadsMap[tid].messages.push({
            id: Number(row.id),
            sender_id: Number(row.sender_id),
            sender_name: row.sender_name,
            sender_role: row.sender_role,
            time: row.time,
            body: row.body,
            ai_flagged: Number(row.ai_flagged) === 1,
            ai_category: row.ai_category || null,
            ai_warning: row.ai_warning || null
        });
    }

    const threadsList = Object.values(threadsMap);
    const savedAt = romeDateTime();
    const archiveObj = {
        date,
        saved_at: savedAt,
        saved_by: savedBy,
        source,
        total_threads: threadsList.length,
        total_messages: msgsRes.rows.length,
        flagged_count: flaggedCount,
        threads: threadsList
    };

    await db.execute({
        sql: `INSERT INTO chat_daily_archives (date, saved_at, saved_by, source, total_threads, total_messages, flagged_count, archive_json)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(date) DO UPDATE SET
                saved_at = excluded.saved_at,
                saved_by = excluded.saved_by,
                source = excluded.source,
                total_threads = excluded.total_threads,
                total_messages = excluded.total_messages,
                flagged_count = excluded.flagged_count,
                archive_json = excluded.archive_json`,
        args: [date, savedAt, savedBy, source, threadsList.length, msgsRes.rows.length, flaggedCount, JSON.stringify(archiveObj)]
    });

    await forwardReportToWebhookIfConfigured({ type: 'chat_daily_archive', ...archiveObj });
    return archiveObj;
}

app.get('/api/chat/overview', requireStaff, async (req, res) => {
    const meId = Number(req.user.id);
    const myRole = req.user.role;

    const [usersRes, favRes, threadsRes, unreadRes, aiCfg] = await Promise.all([
        db.execute("SELECT id, username, full_name, role, class_name FROM users WHERE role IN ('admin', 'dirigente', 'docente') AND COALESCE(archived, 0) = 0 ORDER BY CASE role WHEN 'dirigente' THEN 1 WHEN 'admin' THEN 2 ELSE 3 END, full_name ASC"),
        db.execute({ sql: 'SELECT peer_id FROM chat_favorites WHERE user_id = ?', args: [meId] }),
        db.execute({
            sql: `SELECT t.*,
                         ua.full_name as user_a_name, ua.role as user_a_role,
                         ub.full_name as user_b_name, ub.role as user_b_role
                  FROM chat_threads t
                  JOIN users ua ON ua.id = t.user_a
                  JOIN users ub ON ub.id = t.user_b
                  WHERE t.user_a = ? OR t.user_b = ?
                  ORDER BY t.last_message_ts DESC, t.id DESC`,
            args: [meId, meId]
        }),
        db.execute({
            sql: `SELECT thread_id, COUNT(*) as c
                  FROM chat_messages
                  WHERE read_by_other = 0 AND sender_id != ?
                    AND thread_id IN (SELECT id FROM chat_threads WHERE user_a = ? OR user_b = ?)
                  GROUP BY thread_id`,
            args: [meId, meId, meId]
        }),
        getGeminiConfig()
    ]);

    const favSet = new Set(favRes.rows.map(r => Number(r.peer_id)));
    const unreadMap = {};
    unreadRes.rows.forEach(r => { unreadMap[Number(r.thread_id)] = Number(r.c || 0); });

    const contacts = [];
    for (const u of usersRes.rows) {
        const uid = Number(u.id);
        if (uid === meId) continue;
        const ch = resolveAllowedChatChannel(myRole, u.role);
        if (!ch) continue;
        contacts.push({
            id: uid,
            username: u.username,
            full_name: u.full_name,
            role: u.role,
            channel_type: ch.channel_type,
            ai_monitored: ch.ai_monitored === 1,
            is_favorite: favSet.has(uid)
        });
    }

    const threads = threadsRes.rows.map(t => {
        const isA = Number(t.user_a) === meId;
        const peerId = isA ? Number(t.user_b) : Number(t.user_a);
        const peerName = isA ? t.user_b_name : t.user_a_name;
        const peerRole = isA ? t.user_b_role : t.user_a_role;
        return {
            id: Number(t.id),
            channel_type: t.channel_type,
            ai_monitored: Number(t.ai_monitored) === 1,
            peer_id: peerId,
            peer_name: peerName,
            peer_role: peerRole,
            is_favorite: favSet.has(peerId),
            last_message_at: t.last_message_at || null,
            last_message_ts: Number(t.last_message_ts || 0),
            last_message_preview: t.last_message_preview || '',
            unread_count: unreadMap[Number(t.id)] || 0
        };
    });

    const totalUnread = threads.reduce((acc, t) => acc + t.unread_count, 0);
    res.json({
        me: { id: meId, role: myRole, name: req.user.name },
        ai_guard_engine: aiCfg.configured ? `Gemini (${aiCfg.model})` : 'Guardia Locale (aggiungi Gemini API)',
        contacts,
        threads,
        total_unread: totalUnread
    });
});

app.post('/api/chat/thread', requireStaff, async (req, res) => {
    const meId = Number(req.user.id);
    const peerId = Number(req.body.peer_id || 0);
    if (!peerId || peerId === meId) return res.status(400).json({ error: 'Destinatario non valido' });

    const peer = (await db.execute({
        sql: "SELECT id, full_name, role FROM users WHERE id = ? AND role IN ('admin', 'dirigente', 'docente') AND COALESCE(archived, 0) = 0",
        args: [peerId]
    })).rows[0];
    if (!peer) return res.status(404).json({ error: 'Utente destinatario non trovato' });

    const ch = resolveAllowedChatChannel(req.user.role, peer.role);
    if (!ch) return res.status(403).json({ error: 'Canale chat non previsto tra questi due ruoli' });

    const userA = Math.min(meId, peerId);
    const userB = Math.max(meId, peerId);
    let thread = (await db.execute({
        sql: 'SELECT * FROM chat_threads WHERE user_a = ? AND user_b = ? AND channel_type = ?',
        args: [userA, userB, ch.channel_type]
    })).rows[0];

    if (!thread) {
        const ins = await db.execute({
            sql: 'INSERT INTO chat_threads (channel_type, user_a, user_b, ai_monitored, created_at, last_message_ts) VALUES (?, ?, ?, ?, ?, 0)',
            args: [ch.channel_type, userA, userB, ch.ai_monitored, romeDateTime()]
        });
        thread = (await db.execute({ sql: 'SELECT * FROM chat_threads WHERE id = ?', args: [Number(ins.lastInsertRowid)] })).rows[0];
    }

    res.json({
        ok: true,
        thread: {
            id: Number(thread.id),
            channel_type: thread.channel_type,
            ai_monitored: Number(thread.ai_monitored) === 1,
            peer_id: Number(peer.id),
            peer_name: peer.full_name,
            peer_role: peer.role
        }
    });
});

app.get('/api/chat/thread/:id/messages', requireStaff, async (req, res) => {
    const threadId = Number(req.params.id || 0);
    const meId = Number(req.user.id);
    const thread = (await db.execute({ sql: 'SELECT * FROM chat_threads WHERE id = ?', args: [threadId] })).rows[0];
    if (!thread) return res.status(404).json({ error: 'Conversazione non trovata' });
    if (Number(thread.user_a) !== meId && Number(thread.user_b) !== meId) {
        return res.status(403).json({ error: 'Non sei partecipante di questa conversazione' });
    }

    await db.execute({
        sql: 'UPDATE chat_messages SET read_by_other = 1 WHERE thread_id = ? AND sender_id != ? AND read_by_other = 0',
        args: [threadId, meId]
    });

    const msgs = await db.execute({
        sql: 'SELECT * FROM chat_messages WHERE thread_id = ? ORDER BY id ASC LIMIT 200',
        args: [threadId]
    });
    res.json({
        thread_id: threadId,
        channel_type: thread.channel_type,
        ai_monitored: Number(thread.ai_monitored) === 1,
        messages: msgs.rows.map(m => ({
            ...m,
            id: Number(m.id),
            sender_id: Number(m.sender_id),
            ai_flagged: Number(m.ai_flagged) === 1
        }))
    });
});

app.post('/api/chat/thread/:id/messages', requireStaff, async (req, res) => {
    const threadId = Number(req.params.id || 0);
    const meId = Number(req.user.id);
    const body = String(req.body.body || '').trim().slice(0, 1500);
    if (!body) return res.status(400).json({ error: 'Messaggio vuoto' });

    const thread = (await db.execute({ sql: 'SELECT * FROM chat_threads WHERE id = ?', args: [threadId] })).rows[0];
    if (!thread) return res.status(404).json({ error: 'Conversazione non trovata' });
    if (Number(thread.user_a) !== meId && Number(thread.user_b) !== meId) {
        return res.status(403).json({ error: 'Non sei partecipante di questa conversazione' });
    }

    // Moderazione AI interna ATTIVA SOLO per Admin <-> Docente e Dirigente <-> Docente!
    // Le chat Docente <-> Docente NON vengono MAI visionate dall'AI.
    let moderation = { flagged: false, category: null, warning: null };
    if (Number(thread.ai_monitored) === 1 && ['admin_docente', 'dirigente_docente'].includes(thread.channel_type)) {
        const recent = (await db.execute({
            sql: 'SELECT sender_name, sender_role, body FROM chat_messages WHERE thread_id = ? ORDER BY id DESC LIMIT 6',
            args: [threadId]
        })).rows.reverse();
        moderation = await moderateChatMessageWithAI(body, recent, thread.channel_type, req.user);
    }

    const today = romeDate();
    const nowTime = romeTime();
    const nowMs = Date.now();

    const ins = await db.execute({
        sql: `INSERT INTO chat_messages (thread_id, sender_id, sender_name, sender_role, body, date, time, ts, ai_flagged, ai_category, ai_warning, read_by_other)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        args: [
            threadId, meId, req.user.name, req.user.role, body, today, nowTime, nowMs,
            moderation.flagged ? 1 : 0, moderation.category || null, moderation.warning || null
        ]
    });

    await db.execute({
        sql: 'UPDATE chat_threads SET last_message_at = ?, last_message_ts = ?, last_message_preview = ? WHERE id = ?',
        args: [`${today} ${nowTime}`, nowMs, body.slice(0, 90), threadId]
    });

    if (moderation.flagged) {
        await logAudit(req, 'CHAT_AI_MODERATION_ALERT', `thread:${threadId} (${thread.channel_type})`, `[${moderation.category}] ${moderation.warning}`);
    }

    res.json({
        ok: true,
        message: {
            id: Number(ins.lastInsertRowid),
            thread_id: threadId,
            sender_id: meId,
            sender_name: req.user.name,
            sender_role: req.user.role,
            body,
            date: today,
            time: nowTime,
            ts: nowMs,
            ai_flagged: Boolean(moderation.flagged),
            ai_category: moderation.category,
            ai_warning: moderation.warning
        }
    });
});

app.post('/api/chat/favorites/toggle', requireStaff, async (req, res) => {
    const meId = Number(req.user.id);
    const peerId = Number(req.body.peer_id || 0);
    if (!peerId || peerId === meId) return res.status(400).json({ error: 'Utente non valido' });

    const exists = (await db.execute({
        sql: 'SELECT 1 FROM chat_favorites WHERE user_id = ? AND peer_id = ?',
        args: [meId, peerId]
    })).rows[0];
    if (exists) {
        await db.execute({ sql: 'DELETE FROM chat_favorites WHERE user_id = ? AND peer_id = ?', args: [meId, peerId] });
        return res.json({ ok: true, is_favorite: false });
    }
    await db.execute({
        sql: 'INSERT OR IGNORE INTO chat_favorites (user_id, peer_id, created_at) VALUES (?, ?, ?)',
        args: [meId, peerId, romeDateTime()]
    });
    res.json({ ok: true, is_favorite: true });
});

app.post('/api/chat/archive-now', requireAdminOrDirigente, async (req, res) => {
    const date = String(req.body.date || romeDate()).trim();
    const arch = await archiveDailyChats({ date, savedBy: req.user.name, source: 'manual' });
    await logAudit(req, 'CHAT_DAILY_ARCHIVED', date, `Archiviati ${arch.total_messages} messaggi in ${arch.total_threads} chat (flag AI: ${arch.flagged_count})`);
    res.json({ ok: true, archive: arch });
});

app.get('/api/chat/archives', requireStaff, async (req, res) => {
    const isTop = req.user.role === 'admin' || req.user.role === 'dirigente';
    const meId = Number(req.user.id);
    const r = await db.execute('SELECT * FROM chat_daily_archives ORDER BY date DESC LIMIT 45');
    const archives = r.rows.map(row => {
        let parsed = null;
        try { parsed = JSON.parse(row.archive_json); } catch (e) {}
        if (!isTop && parsed && Array.isArray(parsed.threads)) {
            const mine = parsed.threads.filter(t => (t.participants || []).some(p => Number(p.id) === meId));
            parsed = {
                ...parsed,
                threads: mine,
                total_threads: mine.length,
                total_messages: mine.reduce((a, t) => a + (t.messages || []).length, 0)
            };
        }
        return {
            id: Number(row.id),
            date: row.date,
            saved_at: row.saved_at,
            saved_by: row.saved_by,
            source: row.source,
            total_threads: parsed ? parsed.total_threads : Number(row.total_threads || 0),
            total_messages: parsed ? parsed.total_messages : Number(row.total_messages || 0),
            flagged_count: Number(row.flagged_count || 0),
            archive: parsed
        };
    });
    res.json({ archives });
});

// ================= WATCHDOG ANOMALIE & ALERT BAGNO =================
function computeClassWatchdogAlerts(studentsRows, attendanceRows, bathRows, cfg, date) {
    const maxMin = Math.max(3, Math.min(60, Number(cfg?.wc_max_minutes ?? 12)));
    const maxTrips = Math.max(1, Math.min(15, Number(cfg?.wc_max_trips_day ?? 3)));
    const isToday = date === romeDate();
    const nowTime = romeTime();
    const stuMap = {};
    (studentsRows || []).forEach(s => { stuMap[Number(s.id)] = s; });

    const tripsByStu = {};
    const openOutByStu = {};
    (bathRows || []).forEach(b => {
        const sid = Number(b.student_id);
        tripsByStu[sid] = (tripsByStu[sid] || 0) + 1;
        if (!b.in_time) openOutByStu[sid] = b.out_time;
    });

    const alerts = [];
    if (isToday) {
        (attendanceRows || []).forEach(a => {
            if (a.status === 'bagno') {
                const sid = Number(a.student_id);
                const outStr = openOutByStu[sid] || a.time;
                const mins = calcMinutesBetween(outStr, nowTime);
                if (mins >= maxMin) {
                    alerts.push({
                        type: 'wc_overtime',
                        severity: mins >= maxMin + 6 ? 'critical' : 'warning',
                        student_id: sid,
                        student_name: stuMap[sid]?.full_name || `Studente #${sid}`,
                        desk_id: stuMap[sid]?.desk_id || null,
                        minutes: mins,
                        out_time: outStr,
                        message: `${stuMap[sid]?.full_name || 'Studente'} è al bagno da ${mins} min (soglia ${maxMin}m, uscito alle ${outStr})`
                    });
                }
            }
        });
    }

    Object.entries(tripsByStu).forEach(([sidStr, cnt]) => {
        const sid = Number(sidStr);
        if (cnt > maxTrips) {
            alerts.push({
                type: 'wc_frequent',
                severity: 'info',
                student_id: sid,
                student_name: stuMap[sid]?.full_name || `Studente #${sid}`,
                trips: cnt,
                message: `${stuMap[sid]?.full_name || 'Studente'} ha effettuato ${cnt} uscite bagno oggi (soglia ${maxTrips})`
            });
        }
    });
    return alerts;
}

app.get('/api/watchdog/:cls', requireStaff, async (req, res) => {
    const cls = req.params.cls;
    const date = req.query.date || romeDate();
    const [cfg, studs, att, bath, devs] = await Promise.all([
        getAppConfigJson('watchdog_config', DEFAULT_WATCHDOG_CONFIG),
        db.execute({ sql: "SELECT id, full_name, desk_id FROM users WHERE role = 'studente' AND class_name = ? AND COALESCE(archived, 0) = 0", args: [cls] }),
        db.execute({ sql: "SELECT student_id, status, time FROM attendance WHERE class_name = ? AND date = ?", args: [cls, date] }),
        db.execute({ sql: "SELECT student_id, out_time, in_time FROM bathroom_history WHERE class_name = ? AND date = ?", args: [cls, date] }),
        db.execute("SELECT device_code, device_name, chip_temp_c, reset_reason, last_seen, is_tampered FROM esp_devices WHERE COALESCE(is_dummy, 0) = 0")
    ]);
    const finalCfg = { ...DEFAULT_WATCHDOG_CONFIG, ...(cfg || {}) };
    const alerts = computeClassWatchdogAlerts(studs.rows, att.rows, bath.rows, finalCfg, date);

    const now = Date.now();
    const espAlerts = [];
    devs.rows.forEach(d => {
        const lastSeen = d.last_seen ? Number(d.last_seen) : null;
        const offline = !lastSeen || (now - lastSeen) > OFFLINE_THRESHOLD_MS;
        if (offline) {
            espAlerts.push({ type: 'esp_offline', severity: 'warning', device_code: d.device_code, message: `${d.device_name} (${d.device_code}) è OFFLINE` });
        } else if (d.chip_temp_c !== null && Number(d.chip_temp_c) >= Number(finalCfg.esp_max_temp_c || 68)) {
            espAlerts.push({ type: 'esp_overheat', severity: 'critical', device_code: d.device_code, message: `${d.device_name} temperatura alta: ${Number(d.chip_temp_c).toFixed(1)}°C` });
        }
        if (['BRN', 'PNC', 'IWD', 'TWD', 'WDT'].includes(String(d.reset_reason || '').toUpperCase())) {
            espAlerts.push({ type: 'esp_reset', severity: 'info', device_code: d.device_code, message: `${d.device_name} ultimo reset anomalo: ${d.reset_reason}` });
        }
    });
    res.json({ config: finalCfg, alerts, esp_alerts: espAlerts });
});

app.post('/api/admin/watchdog/config', requireAdmin, async (req, res) => {
    const cur = await getAppConfigJson('watchdog_config', DEFAULT_WATCHDOG_CONFIG);
    const next = {
        wc_max_minutes: Math.max(3, Math.min(60, Number(req.body.wc_max_minutes ?? cur.wc_max_minutes ?? 12))),
        wc_max_trips_day: Math.max(1, Math.min(15, Number(req.body.wc_max_trips_day ?? cur.wc_max_trips_day ?? 3))),
        esp_max_temp_c: Math.max(45, Math.min(95, Number(req.body.esp_max_temp_c ?? cur.esp_max_temp_c ?? 68)))
    };
    await setAppConfigJson('watchdog_config', next);
    await logAudit(req, 'WATCHDOG_CONFIG_SAVED', 'Watchdog', `wc_max=${next.wc_max_minutes}m, trips=${next.wc_max_trips_day}, temp=${next.esp_max_temp_c}°C`);
    res.json({ ok: true, config: next });
});

// ================= CALCOLO ORE CUMULATIVE CORSI POMERIDIANI =================
async function computeCoursesHoursMap(courseIds) {
    if (!Array.isArray(courseIds) || courseIds.length === 0) return {};
    const out = {};
    for (const cid of courseIds) {
        out[cid] = await computeSingleCourseHours(cid);
    }
    return out;
}

async function computeSingleCourseHours(courseId) {
    const [courseRes, sessRes, attRes, enrRes] = await Promise.all([
        db.execute({ sql: "SELECT * FROM courses WHERE id = ?", args: [Number(courseId)] }),
        db.execute({ sql: "SELECT * FROM afternoon_sessions WHERE course_id = ? ORDER BY date DESC, id DESC", args: [Number(courseId)] }),
        db.execute({
            sql: `SELECT a.*, s.opened_at, s.closed_at
                  FROM afternoon_attendance a
                  JOIN afternoon_sessions s ON s.id = a.session_id
                  WHERE s.course_id = ?
                  ORDER BY a.date ASC, a.entry_time ASC`,
            args: [Number(courseId)]
        }),
        db.execute({
            sql: `SELECT u.id, u.full_name, u.class_name
                  FROM course_students cs JOIN users u ON u.id = cs.student_id
                  WHERE cs.course_id = ? AND COALESCE(u.archived, 0) = 0
                  ORDER BY u.class_name ASC, u.full_name ASC`,
            args: [Number(courseId)]
        })
    ]);

    const course = courseRes.rows[0] || null;
    const stuMap = {};
    enrRes.rows.forEach(s => {
        stuMap[Number(s.id)] = {
            student_id: Number(s.id),
            student_name: s.full_name,
            class_name: s.class_name || '',
            sessions_attended: 0,
            total_minutes: 0,
            hours_decimal: 0,
            formatted: '0h 00m'
        };
    });

    let courseDeliveredMin = 0;
    sessRes.rows.forEach(s => {
        const endT = s.closed_at || (Number(s.active) === 1 ? romeTime() : null);
        if (s.opened_at && endT) {
            const m = calcMinutesBetween(s.opened_at, endT);
            courseDeliveredMin += (m > 0 && m <= 480) ? m : 60;
        } else {
            courseDeliveredMin += 60;
        }
    });

    attRes.rows.forEach(a => {
        const sid = Number(a.student_id);
        if (!stuMap[sid]) {
            stuMap[sid] = {
                student_id: sid,
                student_name: a.student_name,
                class_name: a.class_name || '',
                sessions_attended: 0,
                total_minutes: 0,
                hours_decimal: 0,
                formatted: '0h 00m'
            };
        }
        const endT = a.exit_time || a.closed_at || romeTime();
        let mins = calcMinutesBetween(a.entry_time, endT);
        if (mins <= 0 || mins > 480) mins = 60;
        stuMap[sid].sessions_attended += 1;
        stuMap[sid].total_minutes += mins;
    });

    const fmtHm = (m) => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
    const students = Object.values(stuMap).map(st => ({
        ...st,
        hours_decimal: Math.round((st.total_minutes / 60) * 100) / 100,
        formatted: fmtHm(st.total_minutes)
    })).sort((a, b) => b.total_minutes - a.total_minutes || a.student_name.localeCompare(b.student_name));

    return {
        course_id: Number(courseId),
        course_title: course?.title || `Corso #${courseId}`,
        sessions_count: sessRes.rows.length,
        delivered_minutes: courseDeliveredMin,
        delivered_formatted: fmtHm(courseDeliveredMin),
        students
    };
}

app.get('/api/courses/:id/hours', requireStaff, async (req, res) => {
    const cid = Number(req.params.id || 0);
    if (!cid) return res.status(400).json({ error: 'ID corso non valido' });
    const data = await computeSingleCourseHours(cid);
    res.json(data);
});

// ================= ORARIO SETTIMANALE + AUTO-RILEVAMENTO AI DA CIRCOLARI/PDF + STORICO COPIE =================
function looksLikeTimetableNotice(title = '', body = '') {
    const txt = `${title} ${body}`.toLowerCase();
    return /(nuovo\s+orario|orario\s+definitivo|orario\s+provvisorio|orario\s+delle\s+lezioni|orario\s+classi|variazione\s+orario|scansione\s+oraria)/i.test(txt);
}

async function parseTimetableWithGemini({ textContent = '', pdfBase64 = null, hintLabel = '', requester = null }) {
    const cfg = await getGeminiConfig();
    if (!cfg.configured) {
        return { ok: false, error: 'Chiave API Gemini non configurata (vai in Console Admin → AI LAB)' };
    }
    const sys = [
        'Sei un estrattore rigoroso di orari scolastici italiani per SmartCheck OS.',
        'Analizza il documento PDF o testo della circolare scolastica e verifica se contiene un orario settimanale delle lezioni (per una o tutte le classi).',
        'Rispondi ESCLUSIVAMENTE in JSON valido con questo schema esatto:',
        '{"is_timetable": boolean, "effective_date": "YYYY-MM-DD", "version_label": "string breve", "classes": {"5AEE": {"lun":["M1","M2","M3","M4","M5"],"mar":[...],"mer":[...],"gio":[...],"ven":[...],"sab":["M1","M2","M3","M4",""]}}}',
        'REGOLE: Ogni giorno deve avere un array di 5 stringhe (1a-5a ora, usa "" se vuota). Normalizza i nomi classe come 1AEE..5AEE, 1AMM..5AMM, 2ACM..5ACM, 1CMQ, 1 MA/R..4 MA/R, 5 MAUT, 1 MROB, 5 MROB. Se il testo NON contiene un vero orario settimanale o modifiche concrete, rispondi {"is_timetable": false, "classes": {}}.'
    ].join(' ');

    const parts = [];
    if (pdfBase64) {
        parts.push({ inlineData: { mimeType: 'application/pdf', data: String(pdfBase64).replace(/^data:[^;]+;base64,/, '').trim() } });
    }
    parts.push({
        text: `Titolo/Riferimento: ${hintLabel || 'Documento Orario'}\nTesto circolare:\n${String(textContent || '').slice(0, 8000)}\n\nEstrai l'orario in JSON.`
    });

    const out = await callGeminiText({
        systemInstruction: sys,
        contents: [{ role: 'user', parts }],
        jsonMode: true,
        temperature: 0,
        timeoutMs: 35000,
        tier: 'balanced',
        requester,
        bypassGuards: true
    });
    if (!out.ok) return { ok: false, error: out.error };
    try {
        const cleaned = out.text.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
        const parsed = JSON.parse(cleaned);
        if (!parsed || !parsed.is_timetable || !parsed.classes || typeof parsed.classes !== 'object' || Object.keys(parsed.classes).length === 0) {
            return { ok: true, is_timetable: false, model: out.model };
        }
        return {
            ok: true,
            is_timetable: true,
            effective_date: /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.effective_date || '')) ? parsed.effective_date : romeDate(),
            version_label: String(parsed.version_label || hintLabel || `Orario AI ${romeDate()}`).slice(0, 100),
            classes: parsed.classes,
            model: out.model
        };
    } catch (e) {
        return { ok: false, error: 'Risposta AI non in formato JSON valido' };
    }
}

async function applyTimetableUpdateWithBackup({ mergedClasses, effectiveDate, versionLabel, source, sourceNoticeId = null, actorName = 'AI Auto-Sync' }) {
    const cur = await getAppConfigJson('timetable_current', SEED_TIMETABLE);
    // 1. Copia di sicurezza dell'orario precedente prima di sovrascriverlo (se non identica all'ultima)
    const lastVer = (await db.execute("SELECT id, timetable_json FROM timetable_versions ORDER BY id DESC LIMIT 1")).rows[0];
    const curJsonStr = JSON.stringify(cur);
    if (!lastVer || lastVer.timetable_json !== curJsonStr) {
        await db.execute({
            sql: "INSERT INTO timetable_versions (version_label, effective_date, source, source_notice_id, created_at, created_by, timetable_json) VALUES (?, ?, 'auto_backup', NULL, ?, ?, ?)",
            args: [`Backup pre-${versionLabel}`.slice(0, 100), cur?.effective_date || romeDate(), romeDateTime(), actorName, curJsonStr]
        });
    }

    const nextObj = {
        ...SEED_TIMETABLE,
        ...(cur || {}),
        version_label: versionLabel,
        effective_date: effectiveDate || romeDate(),
        source,
        updated_at: romeDateTime(),
        classes: {
            ...(cur?.classes || SEED_TIMETABLE.classes),
            ...mergedClasses
        }
    };
    const nextJsonStr = JSON.stringify(nextObj);
    await setAppConfigJson('timetable_current', nextObj);
    const ins = await db.execute({
        sql: "INSERT INTO timetable_versions (version_label, effective_date, source, source_notice_id, created_at, created_by, timetable_json) VALUES (?, ?, ?, ?, ?, ?, ?)",
        args: [versionLabel, nextObj.effective_date, source, sourceNoticeId ? Number(sourceNoticeId) : null, romeDateTime(), actorName, nextJsonStr]
    });
    return { timetable: nextObj, version_id: Number(ins.lastInsertRowid) };
}

async function tryAutoUpdateTimetableFromNotice(req, noticeId, actor = null) {
    const nRow = (await db.execute({ sql: "SELECT * FROM notices WHERE id = ?", args: [Number(noticeId)] })).rows[0];
    if (!nRow) return { updated: false, reason: 'notice_not_found' };

    const already = (await db.execute({ sql: "SELECT id FROM timetable_versions WHERE source_notice_id = ? LIMIT 1", args: [Number(noticeId)] })).rows[0];
    if (already) return { updated: false, reason: 'already_processed' };

    const att = (await db.execute({
        sql: "SELECT file_name, mime_type, data_base64 FROM notice_attachments WHERE notice_id = ? AND LOWER(mime_type) LIKE '%pdf%' ORDER BY attach_num ASC LIMIT 1",
        args: [Number(noticeId)]
    })).rows[0];

    const parsed = await parseTimetableWithGemini({
        textContent: `${nRow.title}\n${nRow.body}`,
        pdfBase64: att?.data_base64 || null,
        hintLabel: nRow.title,
        requester: actor || req?.user || null
    });
    if (!parsed.ok || !parsed.is_timetable) {
        return { updated: false, reason: parsed.error || 'not_a_timetable' };
    }

    const applied = await applyTimetableUpdateWithBackup({
        mergedClasses: parsed.classes,
        effectiveDate: parsed.effective_date,
        versionLabel: parsed.version_label,
        source: 'ai_notice_auto',
        sourceNoticeId: Number(noticeId),
        actorName: `AI Gemini (${parsed.model})`
    });
    await logAudit(req, 'TIMETABLE_AUTO_UPDATED_AI', parsed.version_label, `Aggiornate ${Object.keys(parsed.classes).length} classi dalla circolare #${noticeId}`, actor);
    return { updated: true, classes_updated: Object.keys(parsed.classes), version_id: applied.version_id, model: parsed.model };
}

app.get('/api/timetable/:cls', async (req, res) => {
    const cls = req.params.cls;
    if (req.user?.role === 'studente' && req.user.class_name !== cls) {
        return res.status(403).json({ error: 'Accesso negato' });
    }
    const ttCur = await getAppConfigJson('timetable_current', SEED_TIMETABLE);
    const live = getCurrentTimetableStatus(ttCur || SEED_TIMETABLE, cls);
    let versions = [];
    if (req.user?.role !== 'studente') {
        const vr = await db.execute("SELECT id, version_label, effective_date, source, source_notice_id, created_at, created_by FROM timetable_versions ORDER BY id DESC LIMIT 20");
        versions = vr.rows.map(v => ({ ...v, id: Number(v.id) }));
    }
    res.json({
        ...live,
        available_classes: Object.keys(ttCur?.classes || {}).sort(),
        versions
    });
});

app.put('/api/admin/timetable/:cls', requireAdmin, async (req, res) => {
    const cls = decodeURIComponent(req.params.cls).trim();
    const sched = req.body.schedule;
    if (!sched || typeof sched !== 'object') return res.status(400).json({ error: 'Struttura orario non valida' });
    const cleanSched = {};
    ['lun', 'mar', 'mer', 'gio', 'ven', 'sab'].forEach(d => {
        const arr = Array.isArray(sched[d]) ? sched[d] : [];
        cleanSched[d] = [0, 1, 2, 3, 4].map(i => String(arr[i] || '').trim().slice(0, 48));
    });
    const ttCur = await getAppConfigJson('timetable_current', SEED_TIMETABLE);
    const resolved = resolveClassTimetableEntry(ttCur, cls);
    const targetKey = resolved.schedule ? resolved.key : cls;

    const applied = await applyTimetableUpdateWithBackup({
        mergedClasses: { [targetKey]: cleanSched },
        effectiveDate: String(req.body.effective_date || romeDate()),
        versionLabel: String(req.body.version_label || `Modifica ${targetKey} (${romeDate()})`).slice(0, 100),
        source: 'manual_admin',
        actorName: req.user?.name || 'Admin'
    });
    await logAudit(req, 'TIMETABLE_MANUAL_UPDATE', targetKey, `Salvata copia #${applied.version_id}`);
    res.json({ ok: true, version_id: applied.version_id });
});

app.post('/api/admin/timetable/restore/:versionId', requireAdmin, async (req, res) => {
    const vid = Number(req.params.versionId || 0);
    const row = (await db.execute({ sql: "SELECT * FROM timetable_versions WHERE id = ?", args: [vid] })).rows[0];
    if (!row) return res.status(404).json({ error: 'Copia orario non trovata' });
    const parsed = JSON.parse(row.timetable_json);
    await setAppConfigJson('timetable_current', parsed);
    await logAudit(req, 'TIMETABLE_RESTORED', row.version_label, `Ripristinata versione #${vid} (${row.effective_date})`);
    res.json({ ok: true, restored: row.version_label });
});

app.post('/api/admin/timetable/scan-notices', requireAdmin, async (req, res) => {
    // 1. Se l'Admin ha caricato direttamente un PDF orario dal computer
    if (req.body.pdf_base64) {
        const label = String(req.body.version_label || req.body.file_name || `Orario PDF ${romeDate()}`).trim();
        const parsed = await parseTimetableWithGemini({
            textContent: String(req.body.notes || ''),
            pdfBase64: req.body.pdf_base64,
            hintLabel: label,
            requester: req.user
        });
        if (!parsed.ok) return res.status(502).json({ error: parsed.error });
        if (!parsed.is_timetable) return res.status(400).json({ error: "L'AI non ha rilevato un orario settimanale valido nel PDF caricato." });

        const applied = await applyTimetableUpdateWithBackup({
            mergedClasses: parsed.classes,
            effectiveDate: parsed.effective_date,
            versionLabel: parsed.version_label,
            source: 'ai_pdf_upload',
            actorName: `${req.user?.name || 'Admin'} via AI (${parsed.model})`
        });
        await logAudit(req, 'TIMETABLE_AI_PDF_IMPORT', parsed.version_label, `Importate ${Object.keys(parsed.classes).length} classi (modello ${parsed.model})`);
        return res.json({
            ok: true,
            updated: true,
            version_label: parsed.version_label,
            effective_date: parsed.effective_date,
            classes_updated: Object.keys(parsed.classes),
            version_id: applied.version_id,
            model: parsed.model
        });
    }

    // 2. Altrimenti scansiona automaticamente le circolari recenti della segreteria!
    const noticesRes = await db.execute("SELECT id, title, body, date FROM notices ORDER BY date DESC, id DESC LIMIT 20");
    const candidates = noticesRes.rows.filter(n => looksLikeTimetableNotice(n.title, n.body));
    if (candidates.length === 0) {
        return res.json({ ok: true, updated: false, checked: noticesRes.rows.length, message: 'Nessuna circolare recente relativa a nuovi orari rilevata in bacheca.' });
    }
    for (const cand of candidates.slice(0, 3)) {
        const outcome = await tryAutoUpdateTimetableFromNotice(req, Number(cand.id), req.user);
        if (outcome.updated) {
            return res.json({
                ok: true,
                updated: true,
                notice_title: cand.title,
                classes_updated: outcome.classes_updated,
                version_id: outcome.version_id,
                model: outcome.model
            });
        }
    }
    res.json({ ok: true, updated: false, checked: candidates.length, message: 'Circolari orario già elaborate o senza tabella oraria estraibile.' });
});

// ================= AGGIORNAMENTI OTA FIRMWARE ESP32 =================
app.get('/api/admin/ota', requireAdmin, async (req, res) => {
    const cfg = await getAppConfigJson('ota_config', { version: '3.2.0', url: '', notes: '', updated_at: null, updated_by: null });
    res.json({ ota: cfg });
});

app.post('/api/admin/ota', requireAdmin, async (req, res) => {
    const version = String(req.body.version || '').trim().slice(0, 32);
    const url = String(req.body.url || '').trim().slice(0, 500);
    const notes = String(req.body.notes || '').trim().slice(0, 200);
    if (!url || !/^https?:\/\/.+/i.test(url)) {
        return res.status(400).json({ error: 'Inserisci un URL HTTPS valido del file firmware compilato (.bin)' });
    }
    const ota = { version: version || '3.2.0', url, notes, updated_at: romeDateTime(), updated_by: req.user?.name || 'Admin' };
    await setAppConfigJson('ota_config', ota);
    await logAudit(req, 'OTA_RELEASE_SAVED', `v${ota.version}`, ota.url.slice(0, 140));
    res.json({ ok: true, ota });
});

// ================= AGGIORNAMENTI IN-APP ANDROID (AUTO-UPDATE APK) =================
const DEFAULT_ANDROID_RELEASE = {
    version_name: '1.0.0',
    version_code: 1,
    apk_url: '',
    changelog: 'Prima release nativa SmartCheck Android (Kotlin + Jetpack Compose)',
    mandatory: false,
    updated_at: null,
    updated_by: null
};

app.get('/api/app/latest', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const rel = await getAppConfigJson('android_app_release', DEFAULT_ANDROID_RELEASE);
    res.json({
        ok: true,
        ...DEFAULT_ANDROID_RELEASE,
        ...(rel || {}),
        version_code: Number(rel?.version_code || 1),
        mandatory: Boolean(rel?.mandatory)
    });
});

app.post('/api/admin/app-release', requireAdmin, async (req, res) => {
    const versionName = String(req.body.version_name || '').trim().slice(0, 32);
    const versionCode = Math.max(1, Math.min(99999, Number(req.body.version_code) || 1));
    const apkUrl = String(req.body.apk_url || '').trim().slice(0, 500);
    const changelog = String(req.body.changelog || '').trim().slice(0, 600);
    const mandatory = Boolean(req.body.mandatory);

    if (!versionName) return res.status(400).json({ error: 'Inserisci il nome versione (es. 1.1.0)' });
    if (!apkUrl || !/^https?:\/\/.+/i.test(apkUrl)) {
        return res.status(400).json({ error: 'Inserisci un URL HTTPS valido del file .apk (es. GitHub Releases)' });
    }

    const rel = {
        version_name: versionName,
        version_code: versionCode,
        apk_url: apkUrl,
        changelog: changelog || `Aggiornamento SmartCheck Android v${versionName}`,
        mandatory,
        updated_at: romeDateTime(),
        updated_by: req.user?.name || 'Admin'
    };
    await setAppConfigJson('android_app_release', rel);
    await logAudit(req, 'ANDROID_APP_RELEASE_SAVED', `v${versionName} (code ${versionCode})`, apkUrl.slice(0, 140));
    res.json({ ok: true, release: rel });
});

// ================= DIAGNOSTICA SISTEMA, RETENTION LOG & BACKUP AUTOMATICO DB =================

// ================= MODALITÀ SOSTITUZIONI / SUPPLENZE GIORNALIERE =================
function dateToItalianDayKey(isoDate) {
    try {
        const d = new Date(`${isoDate}T12:00:00Z`);
        const wd = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'Europe/Rome' }).format(d);
        return ({ Mon: 'lun', Tue: 'mar', Wed: 'mer', Thu: 'gio', Fri: 'ven', Sat: 'sab', Sun: 'dom' })[wd] || 'lun';
    } catch (e) { return 'lun'; }
}

app.get('/api/substitutions', async (req, res) => {
    const date = String(req.query.date || romeDate()).trim();
    const dayKey = dateToItalianDayKey(date);
    const r = await db.execute({
        sql: "SELECT * FROM substitutions WHERE date = ? ORDER BY hour ASC, class_name ASC",
        args: [date]
    });
    res.json({ ok: true, date, day_key: dayKey, substitutions: r.rows });
});

app.get('/api/substitutions/candidates', requireStaff, async (req, res) => {
    const date = String(req.query.date || romeDate()).trim();
    const dayKey = String(req.query.day_key || dateToItalianDayKey(date)).toLowerCase();
    const hour = Math.max(1, Math.min(5, Number(req.query.hour || 1)));
    const cls = String(req.query.class_name || '').trim();
    const hIdx = hour - 1;

    const [tScheds, subsAtHourRes] = await Promise.all([
        getAppConfigJson('teacher_schedules', SEED_TEACHER_SCHEDULES),
        db.execute({ sql: "SELECT * FROM substitutions WHERE date = ? AND hour = ?", args: [date, hour] })
    ]);
    const mergedTeachers = { ...SEED_TEACHER_SCHEDULES, ...(tScheds || {}) };
    delete mergedTeachers['docente.a037'];

    const alreadySubbing = new Set(
        (subsAtHourRes.rows || []).map(s => String(s.substitute_teacher_username || '').toLowerCase()).filter(Boolean)
    );
    const scheduled = [], opList = [], freeList = [], busyList = [];

    Object.entries(mergedTeachers).sort((a, b) => (a[1].full_name || a[0]).localeCompare(b[1].full_name || b[0], 'it')).forEach(([uname, t]) => {
        const slot = t?.days?.[dayKey]?.[hIdx] || null;
        const item = {
            username: uname,
            full_name: t.full_name || uname,
            dept: t.dept || 'ITI',
            is_itp: Boolean(t.is_itp),
            cls: slot?.cls || null,
            subject: slot?.subject || null,
            already_subbing: alreadySubbing.has(uname.toLowerCase())
        };
        if (slot && cls && slot.cls && slot.cls.split(/\s+\/\s+/).map(x => x.trim()).includes(cls)) {
            scheduled.push(item);
        } else if (slot && slot.cls === 'OP') {
            if (!item.already_subbing) opList.push(item);
            else busyList.push(item);
        } else if (!slot) {
            if (!item.already_subbing) freeList.push(item);
            else busyList.push(item);
        } else {
            busyList.push(item);
        }
    });

    res.json({
        ok: true,
        date,
        day_key: dayKey,
        hour,
        class_name: cls,
        scheduled_teachers: scheduled,
        op_teachers: opList,
        free_teachers: freeList,
        busy_count: busyList.length
    });
});

app.post('/api/substitutions', requireAdminOrDirigente, async (req, res) => {
    const date = String(req.body.date || romeDate()).trim();
    const dayKey = String(req.body.day_key || dateToItalianDayKey(date)).toLowerCase();
    const hour = Number(req.body.hour);
    const className = String(req.body.class_name || '').trim();
    const absentUname = String(req.body.absent_teacher_username || '').trim().toLowerCase() || null;
    const absentName = String(req.body.absent_teacher_name || 'Docente Assente').trim().slice(0, 80);
    const subUname = String(req.body.substitute_teacher_username || '').trim().toLowerCase() || null;
    const subName = String(req.body.substitute_teacher_name || '').trim().slice(0, 80);
    const subject = String(req.body.subject || 'Supplenza').trim().slice(0, 80);
    const note = String(req.body.note || '').trim().slice(0, 200) || null;

    if (!className || !(hour >= 1 && hour <= 5) || !subName) {
        return res.status(400).json({ error: 'Specifica classe, ora (1-5) e docente supplente' });
    }

    await db.execute({
        sql: `INSERT INTO substitutions (date, day_key, hour, class_name, absent_teacher_username, absent_teacher_name, substitute_teacher_username, substitute_teacher_name, subject, note, created_by, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(date, hour, class_name) DO UPDATE SET
                absent_teacher_username = excluded.absent_teacher_username,
                absent_teacher_name = excluded.absent_teacher_name,
                substitute_teacher_username = excluded.substitute_teacher_username,
                substitute_teacher_name = excluded.substitute_teacher_name,
                subject = excluded.subject,
                note = excluded.note,
                created_by = excluded.created_by,
                created_at = excluded.created_at`,
        args: [date, dayKey, hour, className, absentUname, absentName, subUname, subName, subject, note, req.user?.name || 'Dirigenza', romeDateTime()]
    });
    await logAudit(req, 'SUBSTITUTION_SET', `${className} (${date} ${hour}ªh)`, `${absentName} -> ${subName} (${subject})`);
    res.json({ ok: true });
});

app.delete('/api/substitutions/:id', requireAdminOrDirigente, async (req, res) => {
    const id = Number(req.params.id || 0);
    await db.execute({ sql: "DELETE FROM substitutions WHERE id = ?", args: [id] });
    await logAudit(req, 'SUBSTITUTION_REMOVED', `sub:${id}`, 'Sostituzione rimossa');
    res.json({ ok: true });
});

// ================= REGISTRO CONSEGNE / ESPERIENZE DI LABORATORIO PER GRUPPO =================
async function buildLiveLabGroupsSnapshot(cls, labId) {
    const [wbsRes, studsRes, loansRes] = await Promise.all([
        db.execute({ sql: "SELECT id, name, station_type FROM lab_workbenches WHERE lab_id = ? ORDER BY CASE station_type WHEN 'bench' THEN 1 WHEN 'table' THEN 2 ELSE 3 END, id ASC", args: [labId] }),
        db.execute({ sql: "SELECT id, full_name, workbench_id FROM users WHERE role = 'studente' AND class_name = ? AND COALESCE(archived, 0) = 0 AND workbench_id IS NOT NULL ORDER BY full_name ASC", args: [cls] }),
        db.execute({ sql: "SELECT workbench_id, unit_label FROM lab_loans WHERE class_name = ? AND status = 'out' ORDER BY id ASC", args: [cls] })
    ]);
    const stuByWb = {}, loansByWb = {};
    studsRes.rows.forEach(s => { (stuByWb[s.workbench_id] ||= []).push({ id: Number(s.id), name: s.full_name }); });
    loansRes.rows.forEach(l => { (loansByWb[l.workbench_id] ||= []).push(l.unit_label); });

    const groups = [];
    wbsRes.rows.forEach(w => {
        const stList = stuByWb[w.id] || [];
        const insList = loansByWb[w.id] || [];
        if (stList.length > 0 || insList.length > 0) {
            groups.push({
                bench_id: w.id,
                bench_name: w.name,
                students: stList,
                instruments: insList,
                delivered: false,
                delivered_at: null,
                grade: '',
                note: ''
            });
        }
    });
    if (groups.length === 0) {
        // Crea 5 gruppi vuoti di default sui banchi principali del lab se non ci sono ancora assegnazioni
        wbsRes.rows.slice(0, 5).forEach(w => {
            groups.push({ bench_id: w.id, bench_name: w.name, students: [], instruments: [], delivered: false, delivered_at: null, grade: '', note: '' });
        });
    }
    return groups;
}

app.get('/api/lab/experiences/:cls', async (req, res) => {
    const cls = req.params.cls;
    if (req.user && req.user.role === 'studente' && req.user.class_name !== cls) {
        return res.status(403).json({ error: 'Accesso negato' });
    }
    const r = await db.execute({
        sql: "SELECT * FROM lab_experiences WHERE class_name = ? ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END, id DESC LIMIT 30",
        args: [cls]
    });
    const experiences = r.rows.map(x => ({
        ...x,
        id: Number(x.id),
        groups: (() => { try { return JSON.parse(x.groups_json || '[]'); } catch (e) { return []; } })()
    }));
    res.json({ ok: true, experiences });
});

app.post('/api/lab/experiences', requireLabOperator, async (req, res) => {
    const cls = String(req.body.class_name || '5AEE').trim();
    const labId = String(req.body.lab_id || 'misure').trim().toLowerCase();
    const title = String(req.body.title || '').trim().slice(0, 120);
    const description = String(req.body.description || '').trim().slice(0, 300) || null;
    if (!title) return res.status(400).json({ error: 'Inserisci il titolo dell\'esperienza di laboratorio' });

    const groups = Array.isArray(req.body.groups) && req.body.groups.length > 0
        ? req.body.groups
        : await buildLiveLabGroupsSnapshot(cls, labId);

    const ins = await db.execute({
        sql: "INSERT INTO lab_experiences (class_name, lab_id, date, title, description, teacher, status, groups_json, created_at) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)",
        args: [cls, labId, romeDate(), title, description, req.user?.name || 'Docente', JSON.stringify(groups), romeDateTime()]
    });
    await logAudit(req, 'LAB_EXPERIENCE_CREATED', `${cls}:${labId}`, `${title} (${groups.length} gruppi)`);
    res.json({ ok: true, id: Number(ins.lastInsertRowid), groups });
});

app.put('/api/lab/experiences/:id', requireLabOperator, async (req, res) => {
    const id = Number(req.params.id || 0);
    const cur = (await db.execute({ sql: "SELECT * FROM lab_experiences WHERE id = ?", args: [id] })).rows[0];
    if (!cur) return res.status(404).json({ error: 'Esperienza non trovata' });

    let groups = [];
    try { groups = JSON.parse(cur.groups_json || '[]'); } catch (e) {}

    if (req.body.resync) {
        const live = await buildLiveLabGroupsSnapshot(cur.class_name, cur.lab_id || 'misure');
        const oldById = {};
        groups.forEach(g => { oldById[g.bench_id] = g; });
        groups = live.map(g => ({
            ...g,
            delivered: Boolean(oldById[g.bench_id]?.delivered),
            delivered_at: oldById[g.bench_id]?.delivered_at || null,
            grade: oldById[g.bench_id]?.grade || '',
            note: oldById[g.bench_id]?.note || ''
        }));
    } else if (Array.isArray(req.body.groups)) {
        groups = req.body.groups;
    } else if (req.body.bench_id) {
        const g = groups.find(x => x.bench_id === req.body.bench_id);
        if (g) {
            if (req.body.delivered !== undefined) {
                g.delivered = Boolean(req.body.delivered);
                g.delivered_at = g.delivered ? (g.delivered_at || romeTime()) : null;
            }
            if (req.body.grade !== undefined) g.grade = String(req.body.grade || '').trim().slice(0, 20);
            if (req.body.note !== undefined) g.note = String(req.body.note || '').trim().slice(0, 200);
        }
    }

    const status = ['active', 'completed'].includes(req.body.status) ? req.body.status : cur.status;
    const closedAt = status === 'completed' ? (cur.closed_at || romeDateTime()) : null;
    await db.execute({
        sql: "UPDATE lab_experiences SET status = ?, groups_json = ?, closed_at = ? WHERE id = ?",
        args: [status, JSON.stringify(groups), closedAt, id]
    });
    res.json({ ok: true, status, groups });
});

app.delete('/api/lab/experiences/:id', requireLabOperator, async (req, res) => {
    const id = Number(req.params.id || 0);
    await db.execute({ sql: "DELETE FROM lab_experiences WHERE id = ?", args: [id] });
    res.json({ ok: true });
});

// ================= RITARDI BREVI (08:35+), 2ª ORA (09:45+) & STORICO GIUSTIFICAZIONI =================
app.get('/api/delays/history/:cls', async (req, res) => {
    const cls = req.params.cls;
    const isStud = req.user && req.user.role === 'studente';
    if (isStud && req.user.class_name !== cls) return res.status(403).json({ error: 'Accesso negato' });
    const days = Math.max(7, Math.min(365, Number(req.query.days) || 30));
    const sinceObj = new Date();
    sinceObj.setDate(sinceObj.getDate() - days);
    const sinceIso = sinceObj.toISOString().slice(0, 10);

    const [studsRes, rowsRes] = await Promise.all([
        isStud
            ? db.execute({ sql: "SELECT id, full_name, desk_id FROM users WHERE id = ?", args: [Number(req.user.id)] })
            : db.execute({ sql: "SELECT id, full_name, desk_id FROM users WHERE role = 'studente' AND class_name = ? AND COALESCE(archived, 0) = 0 ORDER BY full_name ASC", args: [cls] }),
        isStud
            ? db.execute({
                sql: `SELECT a.id, a.student_id, u.full_name as student_name, a.date, a.status, a.time, a.first_in,
                             COALESCE(a.justified, 0) as justified, a.justification_note, a.justified_by, a.justified_at
                      FROM attendance a JOIN users u ON u.id = a.student_id
                      WHERE a.student_id = ? AND a.date >= ? AND a.status IN ('ritardo_breve', 'ritardo', 'seconda_ora', 'uscita_anticipata')
                      ORDER BY a.date DESC, a.id DESC LIMIT 120`,
                args: [Number(req.user.id), sinceIso]
            })
            : db.execute({
                sql: `SELECT a.id, a.student_id, u.full_name as student_name, a.date, a.status, a.time, a.first_in,
                             COALESCE(a.justified, 0) as justified, a.justification_note, a.justified_by, a.justified_at
                      FROM attendance a JOIN users u ON u.id = a.student_id
                      WHERE a.class_name = ? AND a.date >= ? AND a.status IN ('ritardo_breve', 'ritardo', 'seconda_ora', 'uscita_anticipata')
                      ORDER BY a.date DESC, a.id DESC LIMIT 200`,
                args: [cls, sinceIso]
            })
    ]);

    const byStudent = {};
    studsRes.rows.forEach(s => {
        byStudent[Number(s.id)] = {
            student_id: Number(s.id),
            student_name: s.full_name,
            desk_id: s.desk_id || null,
            ritardi_brevi: 0,
            ritardi: 0,
            seconde_ore: 0,
            uscite_anticipate: 0,
            unjustified: 0,
            total_events: 0
        };
    });

    const events = rowsRes.rows.map(r => {
        const sid = Number(r.student_id);
        const st = byStudent[sid];
        const just = Number(r.justified || 0) === 1;
        if (st) {
            if (r.status === 'ritardo_breve') st.ritardi_brevi++;
            else if (r.status === 'ritardo') st.ritardi++;
            else if (r.status === 'seconda_ora') st.seconde_ore++;
            else if (r.status === 'uscita_anticipata') st.uscite_anticipate++;
            st.total_events++;
            if (!just) st.unjustified++;
        }
        return {
            id: Number(r.id),
            student_id: sid,
            student_name: r.student_name,
            date: r.date,
            status: r.status,
            time: r.first_in || r.time || '--:--',
            justified: just,
            justification_note: r.justification_note || null,
            justified_by: r.justified_by || null,
            justified_at: r.justified_at || null
        };
    });

    const summary = Object.values(byStudent)
        .filter(s => isStud || s.total_events > 0)
        .sort((a, b) => (b.unjustified - a.unjustified) || (b.total_events - a.total_events) || a.student_name.localeCompare(b.student_name, 'it'));

    res.json({
        ok: true,
        class_name: cls,
        days,
        thresholds: { ritardo_breve: '08:35', seconda_ora: '09:45' },
        totals: {
            ritardi_brevi: events.filter(e => e.status === 'ritardo_breve').length,
            ritardi: events.filter(e => e.status === 'ritardo').length,
            seconde_ore: events.filter(e => e.status === 'seconda_ora').length,
            uscite_anticipate: events.filter(e => e.status === 'uscita_anticipata').length,
            unjustified: events.filter(e => !e.justified).length
        },
        summary,
        events
    });
});

app.post('/api/delays/justify', requireStaff, async (req, res) => {
    const attId = Number(req.body.attendance_id || 0);
    const justified = req.body.justified !== false ? 1 : 0;
    const note = String(req.body.note || '').trim().slice(0, 180) || null;
    if (!attId) return res.status(400).json({ error: 'attendance_id obbligatorio' });

    await db.execute({
        sql: "UPDATE attendance SET justified = ?, justification_note = ?, justified_by = ?, justified_at = ? WHERE id = ?",
        args: [justified, justified ? note : null, justified ? (req.user?.name || 'Docente') : null, justified ? romeDateTime() : null, attId]
    });
    await logAudit(req, justified ? 'DELAY_JUSTIFIED' : 'DELAY_UNJUSTIFIED', `att:${attId}`, note || 'Aggiornamento giustificazione');
    res.json({ ok: true, justified: justified === 1 });
});

// ================= ENDPOINT LEGGERO PER WIDGET ANDROID HOME SCREEN =================
app.get('/api/widget/summary', async (req, res) => {
    const u = req.user;
    const today = romeDate();
    const cls = u.class_name || '5AEE';
    const [ttCur, tScheds, emState, subsRes] = await Promise.all([
        getAppConfigJson('timetable_current', SEED_TIMETABLE),
        getAppConfigJson('teacher_schedules', SEED_TEACHER_SCHEDULES),
        getEffectiveEmergencyState(cls),
        db.execute({ sql: "SELECT * FROM substitutions WHERE date = ? ORDER BY hour ASC", args: [today] })
    ]);

    const ttLive = getCurrentTimetableStatus(ttCur || SEED_TIMETABLE, cls);
    const badge = emState?.active
        ? (emState.mode === 'drill' ? 'PROVA EVAC.' : 'EMERGENZA')
        : (ttLive.current_hour ? `${ttLive.current_hour}ª ORA` : 'SMARTCHECK');

    if (u.role === 'docente') {
        const duty = evaluateTeacherDuty(u, tScheds);
        const mySubs = (subsRes.rows || []).filter(s => String(s.substitute_teacher_username || '').toLowerCase() === String(u.username || '').toLowerCase());
        const curSub = mySubs.find(s => Number(s.hour) === Number(duty.current_hour));
        const curCls = curSub ? curSub.class_name : duty.current_slot?.cls;
        const curSubj = curSub ? `SUPPLENZA · ${curSub.subject}` : duty.current_slot?.subject;
        const title = curCls ? `${curCls} — ${curSubj}` : (duty.current_hour ? 'Ora Buca · Disponibile' : 'Fuori Orario Scolastico');
        const nextLine = duty.next_slot ? `Prossima ${duty.next_slot.hour}ª (${duty.next_slot.start}): ${duty.next_slot.cls} · ${duty.next_slot.subject}` : 'Nessuna altra lezione oggi';
        return res.json({
            ok: true,
            role: u.role,
            badge,
            title,
            subtitle: nextLine,
            detail: `${u.name} · Agg. ${romeTime()}`,
            emergency_active: Boolean(emState?.active)
        });
    }

    if (u.role === 'studente') {
        const [attRow, agRow] = await Promise.all([
            db.execute({ sql: "SELECT status, time FROM attendance WHERE student_id = ? AND date = ? LIMIT 1", args: [u.id, today] }),
            db.execute({ sql: "SELECT date, subject, type FROM agenda WHERE class_name = ? ORDER BY id DESC LIMIT 1", args: [cls] })
        ]);
        const mySt = attRow.rows[0]?.status || 'assente';
        const title = ttLive.current_subject ? `${cls} · ${ttLive.current_subject}` : `${cls} · Fuori Orario`;
        const sub = ttLive.next_subject
            ? `Prossima ${ttLive.next_hour}ªh: ${ttLive.next_subject}`
            : (agRow.rows[0] ? `Agenda: ${agRow.rows[0].subject} (${agRow.rows[0].date})` : 'Nessuna lezione in corso');
        return res.json({
            ok: true,
            role: u.role,
            badge,
            title,
            subtitle: sub,
            detail: `Stato: ${mySt.toUpperCase()} · Agg. ${romeTime()}`,
            emergency_active: Boolean(emState?.active)
        });
    }

    // Admin / Dirigente / Kiosk
    const [presRes, totRes] = await Promise.all([
        db.execute({ sql: "SELECT COUNT(*) as c FROM attendance WHERE class_name = ? AND date = ? AND status IN ('presente','bagno','ritardo_breve','ritardo','seconda_ora','fuori_aula')", args: [cls, today] }),
        db.execute({ sql: "SELECT COUNT(*) as c FROM users WHERE role = 'studente' AND class_name = ? AND COALESCE(archived, 0) = 0", args: [cls] })
    ]);
    const pCnt = Number(presRes.rows[0]?.c || 0);
    const tCnt = Number(totRes.rows[0]?.c || 0);
    const subsCnt = (subsRes.rows || []).length;
    res.json({
        ok: true,
        role: u.role,
        badge,
        title: ttLive.current_subject ? `${cls} · ${ttLive.current_subject}` : `${cls} · Presenze ${pCnt}/${tCnt}`,
        subtitle: `Presenti ${cls}: ${pCnt}/${tCnt} · Supplenze oggi: ${subsCnt}`,
        detail: `${u.role.toUpperCase()} · Agg. ${romeTime()}`,
        emergency_active: Boolean(emState?.active)
    });
});


// ================= CONTROLLO TOTALE ADMIN: VEDI COME (IMPERSONATION), ISPEZIONE 360° & CONTROLLO SESSIONI =================
app.post('/api/admin/impersonate', async (req, res) => {
    const real = await getRealSessionUser(req);
    if (!real || real.role !== 'admin') return res.status(403).json({ error: 'Solo l\'Amministratore può usare la Modalità Supporto' });
    const targetId = Number(req.body.user_id || 0);
    if (!targetId) return res.status(400).json({ error: 'Specifica user_id da ispezionare' });
    if (targetId === real.id) {
        res.clearCookie('sc_impersonate', { path: '/' });
        return res.json({ ok: true, user: { ...real, impersonated: false, impersonator: null } });
    }
    const target = await fetchUserByIdFormatted(targetId);
    if (!target) return res.status(404).json({ error: 'Account non trovato' });
    setImpersonateCookie(res, real.id, real.session_version, target.id);
    await logAudit(req, 'ADMIN_IMPERSONATE_START', target.username, `Supporto Admin: vista come ${target.name} (${target.role} ${target.class_name || ''})`, real);
    res.json({
        ok: true,
        user: {
            ...target,
            must_change_password: false,
            impersonated: true,
            impersonator: { id: real.id, username: real.username, name: real.name }
        }
    });
});

app.post('/api/admin/impersonate/stop', async (req, res) => {
    const real = await getRealSessionUser(req);
    res.clearCookie('sc_impersonate', { path: '/' });
    if (!real || real.role !== 'admin') return res.status(403).json({ error: 'Sessione Admin non valida' });
    await logAudit(req, 'ADMIN_IMPERSONATE_STOP', real.username, 'Ritorno all\'account Amministratore', real);
    res.json({ ok: true, user: { ...real, impersonated: false, impersonator: null } });
});

app.get('/api/admin/users/:id/inspect', requireAdmin, async (req, res) => {
    const targetId = Number(req.params.id || 0);
    if (!targetId) return res.status(400).json({ error: 'ID utente non valido' });
    const targetRow = (await db.execute({
        sql: `SELECT id, username, full_name, role, class_name, desk_id, workbench_id, nfc_uid, email,
                     must_change_password, password_updated_at, session_version,
                     COALESCE(can_remote_reboot, 0) as can_remote_reboot, COALESCE(archived, 0) as archived
              FROM users WHERE id = ?`,
        args: [targetId]
    })).rows[0];
    if (!targetRow) return res.status(404).json({ error: 'Utente non trovato' });

    const today = romeDate();
    const sinceObj = new Date();
    sinceObj.setDate(sinceObj.getDate() - 30);
    const since30 = sinceObj.toISOString().slice(0, 10);

    const [attTodayRes, delaysRes, bathTodayRes, loansRes, coursesRes, auditRes, tScheds] = await Promise.all([
        db.execute({ sql: "SELECT id, status, time, first_in, exit_time, COALESCE(justified, 0) as justified, justification_note FROM attendance WHERE student_id = ? AND date = ? LIMIT 1", args: [targetId, today] }),
        db.execute({ sql: "SELECT id, date, status, time, first_in, COALESCE(justified, 0) as justified FROM attendance WHERE student_id = ? AND date >= ? AND status IN ('ritardo_breve','ritardo','seconda_ora','uscita_anticipata','assente') ORDER BY date DESC LIMIT 20", args: [targetId, since30] }),
        db.execute({ sql: "SELECT out_time, in_time FROM bathroom_history WHERE student_id = ? AND date = ? ORDER BY id ASC", args: [targetId, today] }),
        db.execute({ sql: "SELECT id, unit_label, workbench_id, taken_at FROM lab_loans WHERE status = 'out' AND LOWER(student_name) = LOWER(?) ORDER BY id DESC LIMIT 10", args: [targetRow.full_name] }),
        targetRow.role === 'studente'
            ? db.execute({ sql: "SELECT c.id, c.title FROM courses c JOIN course_students cs ON cs.course_id = c.id WHERE cs.student_id = ?", args: [targetId] })
            : db.execute({ sql: "SELECT c.id, c.title FROM courses c JOIN course_teachers ct ON ct.course_id = c.id WHERE ct.teacher_id = ?", args: [targetId] }),
        db.execute({ sql: "SELECT created_at, action, target, details, ip FROM audit_log WHERE actor_id = ? OR LOWER(target) = LOWER(?) OR target = ? ORDER BY id DESC LIMIT 15", args: [targetId, targetRow.username, `student:${targetId}`] }),
        targetRow.role === 'docente' ? getAppConfigJson('teacher_schedules', SEED_TEACHER_SCHEDULES) : Promise.resolve(null)
    ]);

    const user = {
        ...targetRow,
        id: Number(targetRow.id),
        session_version: Number(targetRow.session_version || 1),
        must_change_password: Number(targetRow.must_change_password) === 1,
        can_remote_reboot: targetRow.role === 'admin' || targetRow.role === 'dirigente' || Number(targetRow.can_remote_reboot) === 1,
        archived: Number(targetRow.archived) === 1
    };

    const teacherDuty = targetRow.role === 'docente' ? evaluateTeacherDuty({ username: user.username, role: 'docente' }, tScheds) : null;
    const delays = delaysRes.rows || [];

    res.json({
        ok: true,
        user,
        today_attendance: attTodayRes.rows[0] || null,
        bathroom_today: bathTodayRes.rows || [],
        delays_30d: {
            ritardi_brevi: delays.filter(d => d.status === 'ritardo_breve').length,
            ritardi: delays.filter(d => d.status === 'ritardo').length,
            seconde_ore: delays.filter(d => d.status === 'seconda_ora').length,
            uscite_anticipate: delays.filter(d => d.status === 'uscita_anticipata').length,
            assenze: delays.filter(d => d.status === 'assente').length,
            events: delays.slice(0, 12)
        },
        active_lab_loans: loansRes.rows || [],
        courses: coursesRes.rows || [],
        teacher_duty: teacherDuty,
        recent_audit: auditRes.rows || []
    });
});

app.post('/api/admin/users/:id/force-logout', requireAdmin, async (req, res) => {
    const targetId = Number(req.params.id || 0);
    const cur = (await db.execute({ sql: 'SELECT id, username, full_name FROM users WHERE id = ?', args: [targetId] })).rows[0];
    if (!cur) return res.status(404).json({ error: 'Utente non trovato' });
    await db.execute({ sql: 'UPDATE users SET session_version = COALESCE(session_version, 1) + 1 WHERE id = ?', args: [targetId] });
    await logAudit(req, 'ADMIN_FORCE_LOGOUT', cur.username, `Tutte le sessioni di ${cur.full_name} revocate dall\'Admin`);
    res.json({ ok: true });
});

app.post('/api/admin/users/:id/unlock-first-pass', requireAdmin, async (req, res) => {
    const targetId = Number(req.params.id || 0);
    const requireChange = Boolean(req.body.require_change);
    const cur = (await db.execute({ sql: 'SELECT id, username, full_name FROM users WHERE id = ?', args: [targetId] })).rows[0];
    if (!cur) return res.status(404).json({ error: 'Utente non trovato' });
    await db.execute({ sql: 'UPDATE users SET must_change_password = ? WHERE id = ?', args: [requireChange ? 1 : 0, targetId] });
    await logAudit(req, requireChange ? 'ADMIN_FORCE_FIRST_PASS' : 'ADMIN_UNLOCK_FIRST_PASS', cur.username, `must_change_password=${requireChange ? 1 : 0}`);
    res.json({ ok: true, must_change_password: requireChange });
});

app.post('/api/admin/system/force-logout-all', requireAdmin, async (req, res) => {
    const resUpd = await db.execute({
        sql: "UPDATE users SET session_version = COALESCE(session_version, 1) + 1 WHERE role != 'admin' AND id != ?",
        args: [Number(req.user.id)]
    });
    await logAudit(req, 'ADMIN_GLOBAL_LOGOUT_ALL', 'ALL_NON_ADMIN', `Revocate sessioni per ${resUpd.rowsAffected || 0} account`);
    res.json({ ok: true, affected: Number(resUpd.rowsAffected || 0) });
});


// ================= 2FA TOTP (GOOGLE AUTHENTICATOR) & PRIVACY/GDPR =================
app.get('/api/auth/2fa/status', async (req, res) => {
    const u = req.user;
    if (!u) return res.status(401).json({ error: 'Sessione non attiva' });
    const row = (await db.execute({ sql: 'SELECT COALESCE(totp_enabled, 0) as totp_enabled FROM users WHERE id = ?', args: [Number(u.id)] })).rows[0];
    res.json({
        ok: true,
        eligible: ['admin', 'dirigente'].includes(u.role),
        enabled: Number(row?.totp_enabled || 0) === 1
    });
});

app.post('/api/auth/2fa/setup', async (req, res) => {
    const u = req.user;
    if (!u || !['admin', 'dirigente'].includes(u.role)) {
        return res.status(403).json({ error: 'La 2FA TOTP è riservata agli account Admin e Dirigente' });
    }
    const secret = generateTotpSecret();
    await db.execute({
        sql: 'UPDATE users SET totp_secret_enc = ?, totp_enabled = 0 WHERE id = ?',
        args: [encryptSecret(secret), Number(u.id)]
    });
    const issuer = 'SmartCheck OS';
    const label = encodeURIComponent(`${issuer}:${u.username}`);
    const otpauthUrl = `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&digits=6&period=30`;
    await logAudit(req, 'TOTP_2FA_SETUP_INIT', u.username, 'Generata nuova chiave segreta 2FA TOTP');
    res.json({ ok: true, secret, otpauth_url: otpauthUrl });
});

app.post('/api/auth/2fa/enable', async (req, res) => {
    const u = req.user;
    if (!u || !['admin', 'dirigente'].includes(u.role)) {
        return res.status(403).json({ error: 'Riservato ad Admin e Dirigente' });
    }
    const code = String(req.body.code || '').trim();
    const row = (await db.execute({ sql: 'SELECT totp_secret_enc FROM users WHERE id = ?', args: [Number(u.id)] })).rows[0];
    if (!row?.totp_secret_enc) return res.status(400).json({ error: 'Avvia prima la configurazione 2FA' });
    const secret = decryptSecret(row.totp_secret_enc);
    if (!verifyTotpCode(secret, code, 1)) {
        return res.status(400).json({ error: 'Codice a 6 cifre non valido: controlla l\'orario del telefono e riprova' });
    }
    await db.execute({ sql: 'UPDATE users SET totp_enabled = 1 WHERE id = ?', args: [Number(u.id)] });
    await logAudit(req, 'TOTP_2FA_ENABLED', u.username, 'Autenticazione a due fattori 2FA attivata');
    res.json({ ok: true, enabled: true });
});

app.post('/api/auth/2fa/disable', async (req, res) => {
    const u = req.user;
    if (!u) return res.status(401).json({ error: 'Sessione non attiva' });
    const pwd = String(req.body.password || '');
    const code = String(req.body.code || '').trim();
    const row = (await db.execute({ sql: 'SELECT password_hash, totp_secret_enc FROM users WHERE id = ?', args: [Number(u.id)] })).rows[0];
    const okPwd = pwd && verifyPassword(pwd, row?.password_hash);
    const okTotp = code && row?.totp_secret_enc && verifyTotpCode(decryptSecret(row.totp_secret_enc), code, 1);
    if (!okPwd && !okTotp) {
        return res.status(401).json({ error: 'Inserisci la tua password attuale oppure il codice 2FA per disattivare' });
    }
    await db.execute({ sql: 'UPDATE users SET totp_enabled = 0, totp_secret_enc = NULL WHERE id = ?', args: [Number(u.id)] });
    await logAudit(req, 'TOTP_2FA_DISABLED', u.username, 'Autenticazione 2FA disattivata');
    res.json({ ok: true, enabled: false });
});

app.get('/api/privacy/policy', async (req, res) => {
    const [aiCfg, retMeta] = await Promise.all([
        getGeminiConfig(),
        getAppConfigJson('retention_meta', { last_run: null })
    ]);
    res.json({
        ok: true,
        gdpr: {
            controller: 'Istituto Tecnico Industriale — Pratola Peligna (SmartCheck OS)',
            legal_basis: 'Art. 6 par. 1 lett. e) GDPR — Compito di interesse pubblico (gestione didattica, vigilanza e sicurezza scolastica)',
            ai_pseudonymization_active: Boolean(aiCfg.privacyPseudonymize),
            encryption: 'Password scrypt+salt univoco · Credenziali bridge/API cifrate AES-256-GCM · Cookie HttpOnly firmati HMAC-SHA256',
            retention_policy: {
                audit_log_days: 90,
                hardware_events_days: 30,
                lab_bench_logs_days: 60,
                daily_chats: 'Archiviate a fine giornata e ripulibili a fine anno scolastico',
                last_retention_cleanup: retMeta?.last_run || 'Mai eseguito'
            },
            classeviva_model: 'Zero credenziali docenti salvate sul server: supporto tramite Estensione Browser locale sul PC di cattedra (compatibile SPID/CIE) e riepilogo eccezioni.'
        }
    });
});

// ================= MODALITÀ "PRONTO PER CLASSEVIVA" (RIEPILOGO ECCEZIONI & ESTENSIONE BROWSER) =================
app.get('/api/classeviva/exceptions/:cls', requireStaff, async (req, res) => {
    const cls = decodeURIComponent(req.params.cls || '5AEE').trim();
    const date = req.query.date || romeDate();
    const [studsRes, attRes, sigRes] = await Promise.all([
        db.execute({ sql: "SELECT id, full_name, desk_id FROM users WHERE role = 'studente' AND class_name = ? AND COALESCE(archived, 0) = 0 ORDER BY full_name ASC", args: [cls] }),
        db.execute({ sql: "SELECT student_id, status, time, first_in, exit_time, COALESCE(justified, 0) as justified FROM attendance WHERE class_name = ? AND date = ?", args: [cls, date] }),
        db.execute({ sql: "SELECT hour, subject, teacher FROM signatures WHERE class_name = ? AND date = ? ORDER BY hour ASC", args: [cls, date] })
    ]);

    const attMap = {};
    attRes.rows.forEach(a => { attMap[Number(a.student_id)] = a; });

    const presenti = [], assenti = [], ritardi_brevi = [], ritardi = [], seconde_ore = [], uscite_anticipate = [], fuori_aula = [];
    for (const s of studsRes.rows) {
        const a = attMap[Number(s.id)];
        const st = a?.status || 'assente';
        const entry = {
            student_id: Number(s.id),
            full_name: s.full_name,
            desk_id: s.desk_id || null,
            status: st,
            first_in: a?.first_in || a?.time || null,
            exit_time: a?.exit_time || null,
            justified: Number(a?.justified || 0) === 1
        };
        if (st === 'assente') assenti.push(entry);
        else if (st === 'ritardo_breve') ritardi_brevi.push(entry);
        else if (st === 'ritardo') ritardi.push(entry);
        else if (st === 'seconda_ora') seconde_ore.push(entry);
        else if (st === 'uscita_anticipata') uscite_anticipate.push(entry);
        else if (st === 'fuori_aula') fuori_aula.push(entry);
        else presenti.push(entry);
    }

    const lines = [
        `SMARTCHECK -> CLASSEVIVA | Classe ${cls} | ${date}`,
        `Presenti regolari: ${presenti.length}/${studsRes.rows.length}`,
        assenti.length ? `ASSENTI (${assenti.length}): ${assenti.map(x => x.full_name).join(', ')}` : 'ASSENTI (0): Nessuno',
        ritardi_brevi.length ? `RITARDI BREVI >08:35 (${ritardi_brevi.length}): ${ritardi_brevi.map(x => `${x.full_name} (${x.first_in || '--'})`).join(', ')}` : null,
        ritardi.length ? `RITARDI (${ritardi.length}): ${ritardi.map(x => `${x.full_name} (${x.first_in || '--'})`).join(', ')}` : null,
        seconde_ore.length ? `INGRESSO 2a ORA (${seconde_ore.length}): ${seconde_ore.map(x => `${x.full_name} (${x.first_in || '--'})`).join(', ')}` : null,
        uscite_anticipate.length ? `USCITE ANTICIPATE (${uscite_anticipate.length}): ${uscite_anticipate.map(x => `${x.full_name} (${x.exit_time || x.first_in || '--'})`).join(', ')}` : null
    ].filter(Boolean);

    res.json({
        ok: true,
        class_name: cls,
        date,
        total_students: studsRes.rows.length,
        presenti_count: presenti.length + ritardi_brevi.length + ritardi.length + seconde_ore.length,
        signatures_today: sigRes.rows,
        presenti,
        assenti,
        ritardi_brevi,
        ritardi,
        seconde_ore,
        uscite_anticipate,
        fuori_aula,
        copy_text: lines.join('\n')
    });
});

// ================= CRUSCOTTO ISTITUTO LIVE (22 CLASSI · PRESENZE · FIRME · LAB · SUPPLENZE) =================
app.get('/api/institute/live-dashboard', requireStaff, async (req, res) => {
    const today = req.query.date || romeDate();
    const [
        depts, studsRes, attRes, sigRes, subsRes, loansRes, bookRes, devsRes, emState, ttCur
    ] = await Promise.all([
        getAppConfigJson('classes', SEED_CONFIG.classes),
        db.execute("SELECT id, class_name, workbench_id FROM users WHERE role = 'studente' AND COALESCE(archived, 0) = 0"),
        db.execute({ sql: "SELECT student_id, class_name, status FROM attendance WHERE date = ?", args: [today] }),
        db.execute({ sql: "SELECT class_name, hour, subject, teacher FROM signatures WHERE date = ? ORDER BY hour ASC", args: [today] }),
        db.execute({ sql: "SELECT * FROM substitutions WHERE date = ? ORDER BY hour ASC, class_name ASC", args: [today] }),
        db.execute("SELECT l.id, l.unit_label, l.workbench_id, l.class_name, l.student_name, l.taken_at, i.name as item_name FROM lab_loans l JOIN lab_inventory i ON i.id = l.item_id WHERE l.status = 'out' ORDER BY l.id DESC"),
        db.execute({ sql: "SELECT * FROM lab_bookings WHERE date = ? ORDER BY hour ASC", args: [today] }),
        db.execute("SELECT device_code, device_name, class_name, is_tampered, last_seen FROM esp_devices WHERE COALESCE(is_dummy, 0) = 0"),
        getEffectiveEmergencyState('ALL'),
        getAppConfigJson('timetable_current', SEED_TIMETABLE)
    ]);

    const clock = getRomeClockInfo();
    const classOrder = [];
    const deptByClass = {};
    (depts || []).forEach(d => {
        (d.classes || []).forEach(c => {
            classOrder.push(c);
            deptByClass[c] = d.dept;
        });
    });

    const statsByClass = {};
    const ensureCls = c => {
        if (!statsByClass[c]) {
            statsByClass[c] = {
                class_name: c,
                dept: deptByClass[c] || 'ALTRO',
                total: 0,
                present: 0,
                absent: 0,
                late: 0,
                bathroom: 0,
                early_exit: 0,
                home: 0,
                signatures_count: 0,
                signed_first_hour: false,
                last_subject: null,
                last_teacher: null,
                lab_occupied_students: 0
            };
        }
        return statsByClass[c];
    };
    classOrder.forEach(ensureCls);

    const attByStu = {};
    attRes.rows.forEach(a => { attByStu[Number(a.student_id)] = a.status; });

    let gTotal = 0, gPresent = 0, gAbsent = 0, gLate = 0, gBath = 0, gExit = 0;
    studsRes.rows.forEach(s => {
        const c = ensureCls(s.class_name || '5AEE');
        c.total++;
        gTotal++;
        if (s.workbench_id) c.lab_occupied_students++;
        const st = attByStu[Number(s.id)] || 'assente';
        if (st === 'assente') { c.absent++; gAbsent++; }
        else if (st === 'bagno') { c.present++; c.bathroom++; gPresent++; gBath++; }
        else if (['ritardo_breve', 'ritardo', 'seconda_ora'].includes(st)) { c.present++; c.late++; gPresent++; gLate++; }
        else if (st === 'uscita_anticipata') { c.early_exit++; gExit++; }
        else if (st === 'uscita_casa') { c.home++; c.present++; gPresent++; }
        else { c.present++; gPresent++; }
    });

    sigRes.rows.forEach(sg => {
        const c = ensureCls(sg.class_name);
        c.signatures_count++;
        if (Number(sg.hour) === 1) c.signed_first_hour = true;
        c.last_subject = sg.subject;
        c.last_teacher = sg.teacher;
    });

    const classesList = Object.values(statsByClass).sort((a, b) => {
        const ia = classOrder.indexOf(a.class_name), ib = classOrder.indexOf(b.class_name);
        if (ia >= 0 && ib >= 0) return ia - ib;
        return a.class_name.localeCompare(b.class_name, 'it', { numeric: true });
    });

    const unsignedFirstHour = classesList.filter(c => c.total > 0 && !c.signed_first_hour).map(c => c.class_name);
    const nowMs = Date.now();
    const espOnline = devsRes.rows.filter(d => d.last_seen && (nowMs - Number(d.last_seen)) <= OFFLINE_THRESHOLD_MS).length;
    const espTampered = devsRes.rows.filter(d => Number(d.is_tampered) === 1).length;
    const sampleTt = getCurrentTimetableStatus(ttCur || SEED_TIMETABLE, '5AEE');

    res.json({
        ok: true,
        date: today,
        time: clock.time,
        current_hour: sampleTt.current_hour,
        totals: {
            classes_count: classesList.length,
            students_total: gTotal,
            present: gPresent,
            absent: gAbsent,
            late: gLate,
            bathroom: gBath,
            early_exit: gExit,
            attendance_pct: gTotal > 0 ? Math.round((gPresent / gTotal) * 100) : 0,
            unsigned_first_hour_count: unsignedFirstHour.length,
            lab_loans_out: loansRes.rows.length,
            substitutions_today: subsRes.rows.length,
            esp_online: espOnline,
            esp_total: devsRes.rows.length,
            esp_tampered: espTampered
        },
        unsigned_first_hour: unsignedFirstHour,
        classes: classesList,
        lab_loans_out: loansRes.rows.slice(0, 20),
        lab_bookings_today: bookRes.rows,
        substitutions_today: subsRes.rows,
        emergency_active: Boolean(emState?.active),
        emergency_mode: emState?.mode || null
    });
});

// ================= SINCRONIZZAZIONE VERBALI EVACUAZIONE OFFLINE (APP ANDROID) =================
app.post('/api/emergency/sync-offline', requireStaff, async (req, res) => {
    const reports = Array.isArray(req.body.reports) ? req.body.reports : (req.body.class_name ? [req.body] : []);
    if (reports.length === 0) return res.status(400).json({ error: 'Nessun verbale offline da sincronizzare' });

    const curGlobal = await getAppConfigJson('emergency_mode:ALL', { active: false, mode: 'real', class_reports: {} });
    const nextReports = { ...(curGlobal?.class_reports || {}) };
    let synced = 0;

    for (const rep of reports.slice(0, 25)) {
        const cls = String(rep.class_name || '5AEE').trim();
        const mode = rep.mode === 'drill' ? 'drill' : 'real';
        const safeCnt = Number(rep.safe_count || 0);
        const totalPresent = Number(rep.total_present || 0);
        const missingList = Array.isArray(rep.missing_students) ? rep.missing_students : [];
        const flags = Array.isArray(rep.flags) ? rep.flags : [];
        const point = String(rep.assembly_point || 'Cortile Nord — Zona A').trim();
        const notes = String(rep.notes || '').trim();
        const offlineAt = String(rep.recorded_at || romeDateTime()).trim();
        const declaredBy = String(rep.declared_by || req.user?.name || 'Docente').trim();
        const summary = `[SYNC OFFLINE] Verbale ${cls}: ${safeCnt}/${totalPresent} al sicuro`
            + (missingList.length ? ` · ${missingList.length} DISPERSI` : ' · Tutti al sicuro')
            + ` · ${point}` + (flags.length ? ` · CRITICITÀ: ${flags.join(', ')}` : '');

        await db.execute({
            sql: `INSERT INTO emergency_incidents (incident_type, class_name, source, triggered_at, triggered_ts, resolved_at, status, summary, present_total, safe_count, missing_json, declaration_json, declared_by)
                  VALUES (?, ?, 'app_offline_sync', ?, ?, ?, 'resolved', ?, ?, ?, ?, ?, ?)`,
            args: [
                mode === 'drill' ? 'emergency_drill' : 'emergency_real',
                cls,
                offlineAt,
                Number(rep.recorded_ts || Date.now()),
                romeDateTime(),
                summary,
                totalPresent,
                safeCnt,
                missingList.length ? JSON.stringify(missingList) : null,
                JSON.stringify({ assembly_point: point, flags, notes, missing_students: missingList, offline_recorded_at: offlineAt }),
                declaredBy
            ]
        });

        if (curGlobal?.active) {
            nextReports[cls] = {
                class_name: cls,
                safe_count: safeCnt,
                total_present: totalPresent,
                missing_count: missingList.length,
                missing_students: missingList,
                flags,
                assembly_point: point,
                notes,
                declared_by: declaredBy,
                declared_at: offlineAt.slice(-5) || romeTime(),
                offline_synced: true
            };
        }
        await logAudit(req, 'EMERGENCY_OFFLINE_SYNCED', cls, summary);
        synced++;
    }

    if (curGlobal?.active) {
        await setAppConfigJson('emergency_mode:ALL', { ...curGlobal, class_reports: nextReports });
    }
    res.json({ ok: true, synced });
});

app.get('/api/health', async (req, res) => {
    const t0 = Date.now();
    try {
        await db.execute('SELECT 1 as ok');
        res.json({ ok: true, db_latency_ms: Date.now() - t0, server_time: romeDateTime(), region: process.env.VERCEL_REGION || 'local' });
    } catch (e) {
        res.status(503).json({ ok: false, error: 'Database unreachable' });
    }
});

app.get('/api/admin/system/health', requireAdmin, async (req, res) => {
    const t0 = Date.now();
    const [
        usersC, attC, auditC, hwC, noticesC, attFilesC, repC, chatC, tvC,
        cvMeta, aiCfg, aiUsage, otaCfg, wdCfg, ttCur, retMeta, devsRes
    ] = await Promise.all([
        db.execute("SELECT COUNT(*) as c FROM users WHERE COALESCE(archived, 0) = 0"),
        db.execute("SELECT COUNT(*) as c FROM attendance"),
        db.execute("SELECT COUNT(*) as c FROM audit_log"),
        db.execute("SELECT COUNT(*) as c FROM hardware_events"),
        db.execute("SELECT COUNT(*) as c FROM notices"),
        db.execute("SELECT COUNT(*) as c, COALESCE(SUM(size_bytes), 0) as bytes FROM notice_attachments"),
        db.execute("SELECT COUNT(*) as c FROM class_daily_reports"),
        db.execute("SELECT COUNT(*) as c FROM chat_messages"),
        db.execute("SELECT COUNT(*) as c FROM timetable_versions"),
        getAppConfigJson('cv_meta', {}),
        getGeminiConfig(),
        getAiDailyUsage(),
        getAppConfigJson('ota_config', { version: '', url: '' }),
        getAppConfigJson('watchdog_config', DEFAULT_WATCHDOG_CONFIG),
        getAppConfigJson('timetable_current', SEED_TIMETABLE),
        getAppConfigJson('maintenance_meta', { last_retention: null, last_backup: null }),
        db.execute("SELECT device_code, device_name, last_seen, chip_temp_c, reset_reason, is_tampered FROM esp_devices WHERE COALESCE(is_dummy, 0) = 0")
    ]);
    const dbLatencyMs = Date.now() - t0;

    const now = Date.now();
    const espSummary = {
        total: devsRes.rows.length,
        online: devsRes.rows.filter(d => d.last_seen && (now - Number(d.last_seen)) <= OFFLINE_THRESHOLD_MS).length,
        tampered: devsRes.rows.filter(d => Number(d.is_tampered) === 1).length
    };
    const mem = process.memoryUsage();
    const brevoReady = Boolean((process.env.BREVO_API_KEY || '').trim() && (process.env.MAIL_FROM || '').trim());

    res.json({
        ok: true,
        server_time: romeDateTime(),
        region: process.env.VERCEL_REGION || 'local',
        node_version: process.version,
        db_latency_ms: dbLatencyMs,
        memory_rss_mb: Math.round(mem.rss / (1024 * 1024)),
        memory_heap_mb: Math.round(mem.heapUsed / (1024 * 1024)),
        counts: {
            users: Number(usersC.rows[0]?.c || 0),
            attendance: Number(attC.rows[0]?.c || 0),
            audit_log: Number(auditC.rows[0]?.c || 0),
            hardware_events: Number(hwC.rows[0]?.c || 0),
            notices: Number(noticesC.rows[0]?.c || 0),
            attachments: Number(attFilesC.rows[0]?.c || 0),
            attachments_kb: Math.round(Number(attFilesC.rows[0]?.bytes || 0) / 1024),
            daily_reports: Number(repC.rows[0]?.c || 0),
            chat_messages: Number(chatC.rows[0]?.c || 0),
            timetable_versions: Number(tvC.rows[0]?.c || 0)
        },
        services: {
            brevo_configured: brevoReady,
            classeviva_last_sync: cvMeta?.last_sync || null,
            classeviva_last_error: cvMeta?.last_error || null,
            ai_configured: aiCfg.configured,
            ai_enabled: aiCfg.enabled,
            ai_models: `${aiCfg.modelPro} / ${aiCfg.modelBalanced} / ${aiCfg.modelFast}`,
            ai_usage_today: aiUsage.count,
            ai_daily_limit: aiCfg.dailyLimit,
            ota_version: otaCfg?.version || null,
            ota_configured: Boolean(otaCfg?.url),
            timetable_version: ttCur?.version_label || 'Orario Ufficiale',
            timetable_effective: ttCur?.effective_date || '2026-11-09',
            timetable_classes: Object.keys(ttCur?.classes || {}).length
        },
        esp_summary: espSummary,
        watchdog: { ...DEFAULT_WATCHDOG_CONFIG, ...(wdCfg || {}) },
        maintenance: retMeta || { last_retention: null, last_backup: null }
    });
});

async function requireAdminOrDevice(req, res, next) {
    if (isDevice(req)) return next();
    const u = req.user || await getSessionUser(req);
    if (u && u.role === 'admin') { req.user = u; return next(); }
    res.status(403).json({ error: 'Richiesto Admin o x-device-key' });
}

app.post('/api/admin/maintenance/retention', requireAdminOrDevice, async (req, res) => {
    const auditDays = Math.max(7, Math.min(365, Number(req.body.audit_days || 90)));
    const hwDays = Math.max(7, Math.min(365, Number(req.body.hw_days || 30)));
    const labLogDays = Math.max(7, Math.min(365, Number(req.body.lab_log_days || 60)));

    const cutoffIso = (days) => {
        const d = new Date();
        d.setDate(d.getDate() - days);
        return d.toISOString().slice(0, 10);
    };
    const nowMs = Date.now();
    const [rAudit, rHw, rLab, rPwd, rRl] = await Promise.all([
        db.execute({ sql: "DELETE FROM audit_log WHERE substr(created_at, 1, 10) < ?", args: [cutoffIso(auditDays)] }),
        db.execute({ sql: "DELETE FROM hardware_events WHERE substr(created_at, 1, 10) < ?", args: [cutoffIso(hwDays)] }),
        db.execute({ sql: "DELETE FROM lab_bench_logs WHERE date < ?", args: [cutoffIso(labLogDays)] }),
        db.execute({ sql: "DELETE FROM password_resets WHERE used = 1 OR expires_at < ?", args: [nowMs - 7 * 86400 * 1000] }),
        db.execute({ sql: "DELETE FROM auth_rate_limits WHERE locked_until < ? AND first_attempt_at < ?", args: [nowMs, nowMs - 86400 * 1000] })
    ]);

    const deleted = {
        audit_log: Number(rAudit.rowsAffected || 0),
        hardware_events: Number(rHw.rowsAffected || 0),
        lab_bench_logs: Number(rLab.rowsAffected || 0),
        password_resets: Number(rPwd.rowsAffected || 0),
        auth_rate_limits: Number(rRl.rowsAffected || 0)
    };
    const totalDeleted = Object.values(deleted).reduce((a, b) => a + b, 0);

    const curMeta = await getAppConfigJson('maintenance_meta', {});
    await setAppConfigJson('maintenance_meta', { ...curMeta, last_retention: romeDateTime(), last_retention_deleted: totalDeleted });
    await logAudit(req, 'DB_RETENTION_RUN', 'Turso', `Eliminati ${totalDeleted} record obsoleti (audit>${auditDays}g, hw>${hwDays}g, lab>${labLogDays}g)`);
    res.json({ ok: true, deleted, total_deleted: totalDeleted, run_at: romeDateTime() });
});

app.get('/api/admin/maintenance/backup', requireAdminOrDevice, async (req, res) => {
    const [
        usersR, cfgR, ttVerR, attR, sigR, agR, notR, coursesR, ctR, csR,
        invR, loansR, devR, repR, chatArchR
    ] = await Promise.all([
        db.execute("SELECT id, username, full_name, role, class_name, desk_id, workbench_id, nfc_uid, email, archived, can_remote_reboot FROM users"),
        db.execute("SELECT key, value FROM app_config WHERE key NOT IN ('cv_config', 'ai_config')"),
        db.execute("SELECT * FROM timetable_versions ORDER BY id DESC LIMIT 10"),
        db.execute("SELECT * FROM attendance ORDER BY date DESC LIMIT 4000"),
        db.execute("SELECT * FROM signatures ORDER BY date DESC LIMIT 1500"),
        db.execute("SELECT * FROM agenda ORDER BY id DESC LIMIT 500"),
        db.execute("SELECT id, class_name, title, body, category, date, author, source, external_id FROM notices ORDER BY date DESC LIMIT 200"),
        db.execute("SELECT * FROM courses"),
        db.execute("SELECT * FROM course_teachers"),
        db.execute("SELECT * FROM course_students"),
        db.execute("SELECT * FROM lab_inventory"),
        db.execute("SELECT * FROM lab_loans ORDER BY id DESC LIMIT 500"),
        db.execute("SELECT * FROM esp_devices WHERE COALESCE(is_dummy, 0) = 0"),
        db.execute("SELECT * FROM class_daily_reports ORDER BY date DESC LIMIT 60"),
        db.execute("SELECT * FROM chat_daily_archives ORDER BY date DESC LIMIT 30")
    ]);

    const backupObj = {
        format: 'smartcheck-backup-v1',
        exported_at: romeDateTime(),
        tables: {
            users: usersR.rows,
            app_config: cfgR.rows,
            timetable_versions: ttVerR.rows,
            attendance: attR.rows,
            signatures: sigR.rows,
            agenda: agR.rows,
            notices: notR.rows,
            courses: coursesR.rows,
            course_teachers: ctR.rows,
            course_students: csR.rows,
            lab_inventory: invR.rows,
            lab_loans: loansR.rows,
            esp_devices: devR.rows,
            class_daily_reports: repR.rows,
            chat_daily_archives: chatArchR.rows
        }
    };

    const curMeta = await getAppConfigJson('maintenance_meta', {});
    await setAppConfigJson('maintenance_meta', { ...curMeta, last_backup: romeDateTime() });
    await logAudit(req, 'DB_BACKUP_EXPORTED', 'Turso', `Backup completo JSON generato (${usersR.rows.length} utenti, ${attR.rows.length} presenze)`);

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="smartcheck_backup_${romeDate()}.json"`);
    res.send(JSON.stringify(backupObj, null, 2));
});

app.use((err, req, res, next) => {
    console.error('Errore interno API:', err);
    if (res.headersSent) return next(err);
    res.status(500).json({ error: 'Errore interno del server' });
});

module.exports = app;

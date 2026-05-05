"use strict";

// ============================================================
// Datenmodell
// ============================================================
// plan = {
//   tage: [
//     {
//       id: "...",
//       name: "Push",
//       wochentage: [1,3,5],   // 0=So, 1=Mo, ... 6=Sa
//       uebungen: [
//         { id, name, saetze, zielReps, zielGewicht, pauseSek }
//       ]
//     }
//   ]
// }
//
// verlauf = [
//   { datum: "2026-05-05", tagName, uebungen: [{ name, saetze: [{reps, gewicht}] }] }
// ]
//
// einstellungen = { erinnerungZeit: "18:00", erinnerungAktiv: false }

const SPEICHER_PLAN = "gym_plan";
const SPEICHER_VERLAUF = "gym_verlauf";
const SPEICHER_EINST = "gym_einstellungen";
const SPEICHER_HEUTE = "gym_heute_session";
const SPEICHER_KI = "gym_ki_konfig";
const SPEICHER_CHAT = "gym_chat_verlauf";
const SPEICHER_PROFIL = "gym_profil";

const KI_MODELLE = {
  "gemini-2.5-flash-lite": "Gemini 2.5 Flash Lite",
  "gemini-2.5-flash": "Gemini 2.5 Flash",
  "gemini-2.5-pro": "Gemini 2.5 Pro"
};

const WOCHENTAGE_KURZ = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
const WOCHENTAGE_LANG = ["Sonntag","Montag","Dienstag","Mittwoch","Donnerstag","Freitag","Samstag"];

function neueId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function laden(schluessel, fallback) {
  try {
    const roh = localStorage.getItem(schluessel);
    return roh ? JSON.parse(roh) : fallback;
  } catch { return fallback; }
}

function speichern(schluessel, wert) {
  localStorage.setItem(schluessel, JSON.stringify(wert));
}

let plan = laden(SPEICHER_PLAN, { tage: [] });
let verlauf = laden(SPEICHER_VERLAUF, []);
let einstellungen = laden(SPEICHER_EINST, { erinnerungZeit: "18:00", erinnerungAktiv: false });
let heuteSession = laden(SPEICHER_HEUTE, null);
let kiKonfig = laden(SPEICHER_KI, { apiKey: "", modell: "gemini-2.5-flash" });
// Migration: alte Claude-Modelle auf Gemini umstellen
if (kiKonfig.modell && kiKonfig.modell.startsWith("claude-")) {
  kiKonfig.modell = "gemini-2.5-flash";
  kiKonfig.apiKey = "";
  speichern(SPEICHER_KI, kiKonfig);
}
let chatVerlauf = laden(SPEICHER_CHAT, []);
let profil = laden(SPEICHER_PROFIL, { name: "", alter: "", groesse: "", gewicht: "", erfahrung: "", ziel: "", geschlecht: "", aktivitaet: "", studio: "", studioCustom: "" });
// Migration: ergänze fehlende Felder
["geschlecht", "aktivitaet", "studio", "studioCustom"].forEach(f => {
  if (profil[f] === undefined) profil[f] = "";
});

const SPEICHER_ESSEN = "gym_essen_plan";
let essenPlan = laden(SPEICHER_ESSEN, null); // {erstellt, ziele:{kcal,protein,kh,fett}, mahlzeiten:[]}

const SPEICHER_FOTOS = "gym_fotos";
let fotos = laden(SPEICHER_FOTOS, []); // [{id, datum, bild, notiz}]

// ============================================================
// Navigation
// ============================================================
const navKnoepfe = document.querySelectorAll("#hauptNav button");
navKnoepfe.forEach(btn => {
  btn.addEventListener("click", () => {
    const ziel = btn.dataset.ansicht;
    document.querySelectorAll(".ansicht").forEach(a => a.classList.remove("aktiv"));
    document.getElementById(ziel).classList.add("aktiv");
    navKnoepfe.forEach(b => b.classList.remove("aktiv"));
    btn.classList.add("aktiv");
    if (ziel === "ansichtPlan") zeichnePlan();
    if (ziel === "ansichtVerlauf") zeichneVerlauf();
    if (ziel === "ansichtHeute") zeichneHeute();
    if (ziel === "ansichtCoach") zeichneCoach();
    if (ziel === "ansichtEssen") zeichneEssen();
    if (ziel === "ansichtEinstellungen") aktualisiereBenachrichtigungsStatus();
  });
});

// ============================================================
// Datum / Kopf / Begrüßung
// ============================================================
function aktualisiereDatum() {
  const d = new Date();
  document.getElementById("datumAnzeige").textContent =
    `${WOCHENTAGE_LANG[d.getDay()]}, ${d.getDate()}.${d.getMonth()+1}.`;
}

function aktualisiereKopf() {
  const titel = document.getElementById("kopfTitel");
  if (profil.name) {
    titel.textContent = `Hi, ${profil.name}`;
  } else {
    titel.textContent = "Gym";
  }
}

function tageszeitGruss() {
  const stunde = new Date().getHours();
  if (stunde < 5) return "Spät dran";
  if (stunde < 11) return "Guten Morgen";
  if (stunde < 14) return "Mahlzeit";
  if (stunde < 18) return "Hallo";
  if (stunde < 23) return "Guten Abend";
  return "Späte Stunde";
}

// ============================================================
// Stats & PRs
// ============================================================
function berechneStats() {
  const trainingsGesamt = verlauf.length;
  const trainingsDieseWoche = verlauf.filter(v => istDieseWoche(v.datum)).length;

  // Streak: Wochen in Folge mit mindestens einem Training (rückwärts ab dieser Woche)
  let streak = 0;
  let wochenZurueck = 0;
  while (true) {
    const trefferImBlock = verlauf.some(v => istWocheZurueck(v.datum, wochenZurueck));
    if (trefferImBlock) {
      streak++;
      wochenZurueck++;
    } else {
      // Aktuelle Woche darf leer sein (Woche hat noch nicht angefangen)
      if (wochenZurueck === 0) { wochenZurueck++; continue; }
      break;
    }
    if (wochenZurueck > 520) break;
  }

  // Tonnage Gesamt
  let tonnage = 0;
  verlauf.forEach(v => {
    (v.uebungen || []).forEach(u => {
      (u.saetze || []).forEach(s => {
        const r = parseFloat(s.reps) || 0;
        const g = parseFloat(s.gewicht) || 0;
        tonnage += r * g;
      });
    });
  });

  return { trainingsGesamt, trainingsDieseWoche, streak, tonnage };
}

function istDieseWoche(datumStr) {
  return istWocheZurueck(datumStr, 0);
}

function istWocheZurueck(datumStr, wochen) {
  const [y, m, d] = datumStr.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  const heute = new Date();
  heute.setHours(0, 0, 0, 0);
  // Montag dieser Woche
  const wt = (heute.getDay() + 6) % 7; // 0=Mo
  const montag = new Date(heute);
  montag.setDate(heute.getDate() - wt - wochen * 7);
  const sonntag = new Date(montag);
  sonntag.setDate(montag.getDate() + 7);
  return dt >= montag && dt < sonntag;
}

// PR pro Übung: bestes Gewicht aus den abgeschlossenen Saetzen
function ermittlePRs() {
  const prs = {};
  verlauf.forEach(v => {
    (v.uebungen || []).forEach(u => {
      (u.saetze || []).forEach(s => {
        const g = parseFloat(s.gewicht) || 0;
        if (!prs[u.name] || g > prs[u.name].gewicht) {
          prs[u.name] = { gewicht: g, datum: v.datum };
        }
      });
    });
  });
  return prs;
}

// Erkennt, ob eine bestimmte Eintrag-Übung einen PR enthält (= war damals der höchste Wert)
function eintragHatPR(eintrag) {
  // Berechne PR-Status nur basierend auf Eintragen bis zu diesem Datum
  const dieserIdx = verlauf.indexOf(eintrag);
  if (dieserIdx < 0) return false;
  const aelter = verlauf.slice(dieserIdx + 1); // ältere Einträge (verlauf ist newest first)
  const altePR = {};
  aelter.forEach(v => {
    (v.uebungen || []).forEach(u => {
      (u.saetze || []).forEach(s => {
        const g = parseFloat(s.gewicht) || 0;
        if (!altePR[u.name] || g > altePR[u.name]) altePR[u.name] = g;
      });
    });
  });
  return (eintrag.uebungen || []).some(u =>
    (u.saetze || []).some(s => {
      const g = parseFloat(s.gewicht) || 0;
      return g > 0 && (!altePR[u.name] || g > altePR[u.name]);
    })
  );
}

// ============================================================
// Konfetti & Toast
// ============================================================
function feiereKonfetti() {
  const farben = ["#0a84ff", "#30d158", "#ff9f0a", "#ff453a", "#bf5af2", "#ffd60a"];
  const behaelter = document.createElement("div");
  behaelter.className = "konfettiBehälter";
  document.body.appendChild(behaelter);
  for (let i = 0; i < 80; i++) {
    const k = document.createElement("div");
    k.className = "konfetti";
    k.style.left = Math.random() * 100 + "vw";
    k.style.background = farben[i % farben.length];
    k.style.animationDuration = (1.8 + Math.random() * 1.5) + "s";
    k.style.animationDelay = (Math.random() * 0.4) + "s";
    k.style.transform = `rotate(${Math.random() * 360}deg)`;
    behaelter.appendChild(k);
  }
  setTimeout(() => behaelter.remove(), 4000);
  if (navigator.vibrate) navigator.vibrate([100, 50, 100, 50, 200]);
}

function motivationsSpruch(stats) {
  if (stats.trainingsGesamt === 0) return "Lass uns starten!";
  if (stats.streak >= 4) return "Du bist on fire!";
  if (stats.streak >= 2) return "Bleib am Ball!";
  if (stats.trainingsDieseWoche === 0) return "Zeit zu trainieren";
  return "Heute ist dein Tag";
}

function formatTonnage(t) {
  if (t >= 100000) return Math.round(t / 1000) + "t";
  if (t >= 10000) return (t / 1000).toFixed(1) + "t";
  if (t >= 1000) return Math.round(t) + "kg";
  return Math.round(t) + "kg";
}

function zeigeToast(text) {
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = text;
  document.body.appendChild(t);
  requestAnimationFrame(() => t.classList.add("zeigen"));
  setTimeout(() => {
    t.classList.remove("zeigen");
    setTimeout(() => t.remove(), 300);
  }, 2200);
}

function heuteDatumString() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}

// ============================================================
// Plan-Ansicht
// ============================================================
function zeichnePlan() {
  const inhalt = document.getElementById("planInhalt");
  inhalt.innerHTML = "";

  if (plan.tage.length === 0) {
    inhalt.innerHTML = `<div class="leer"><div class="icon">📋</div>
      <p>Noch kein Trainingstag angelegt.<br>Klicke unten auf „+ Trainingstag"</p></div>`;
    return;
  }

  plan.tage.forEach((tag, tagIdx) => {
    const div = document.createElement("div");
    div.className = "tagKarte";
    // Default: eingeklappt wenn Übungen vorhanden und Flag nicht explizit false
    const eingeklappt = tag.eingeklappt !== false && (tag.uebungen || []).length > 0;

    if (eingeklappt) {
      div.classList.add("eingeklappt");
      const wt = tag.wochentage.length
        ? tag.wochentage.sort((a, b) => a - b).map(w => `<span class="miniPill">${WOCHENTAGE_KURZ[w]}</span>`).join("")
        : `<span class="miniPill" style="background:transparent;color:var(--text-tertiary)">kein Tag</span>`;
      const vorschau = tag.uebungen.length > 0
        ? tag.uebungen.map(u => u.name || "?").join(" · ")
        : "Keine Übungen";
      div.innerHTML = `
        <div class="tagKopfKompakt" data-aktion="aufklappen">
          <div class="tagInfo">
            <div class="tagName">${escHtml(tag.name || "(unbenannt)")}</div>
            <div class="tagPills">${wt}</div>
            <div class="uebungVorschau">${tag.uebungen.length} Übungen · ${escHtml(vorschau)}</div>
          </div>
          <span class="pfeil">›</span>
        </div>
      `;
      div.querySelector('[data-aktion="aufklappen"]').addEventListener("click", () => {
        tag.eingeklappt = false;
        speichern(SPEICHER_PLAN, plan);
        zeichnePlan();
      });
      inhalt.appendChild(div);
      return;
    }

    div.innerHTML = `
      <div class="tagKopf">
        <input type="text" value="${escHtml(tag.name)}" placeholder="Name (z.B. Push)" data-feld="name">
        ${(tag.uebungen || []).length > 0 ? `<button class="entfernen" data-aktion="zuklappen" title="Zuklappen" style="font-size:22px">▴</button>` : ""}
        <button class="entfernen" data-aktion="tagLoeschen" title="Tag löschen">🗑️</button>
      </div>
      <div class="wochentage" data-rolle="wochentage">
        ${WOCHENTAGE_KURZ.map((w, i) =>
          `<button data-tag="${i}" class="${tag.wochentage.includes(i) ? "aktiv" : ""}">${w}</button>`
        ).join("")}
      </div>
      <div class="uebungenListe"></div>
      <button class="sekundaer" data-aktion="uebungAdd">+ Übung</button>
    `;
    const zuklappBtn = div.querySelector('[data-aktion="zuklappen"]');
    if (zuklappBtn) {
      zuklappBtn.addEventListener("click", () => {
        tag.eingeklappt = true;
        speichern(SPEICHER_PLAN, plan);
        zeichnePlan();
      });
    }

    // Name
    div.querySelector('input[data-feld="name"]').addEventListener("input", (e) => {
      tag.name = e.target.value;
      speichern(SPEICHER_PLAN, plan);
    });

    // Tag löschen
    div.querySelector('[data-aktion="tagLoeschen"]').addEventListener("click", () => {
      if (confirm(`Trainingstag „${tag.name || "ohne Namen"}" löschen?`)) {
        plan.tage.splice(tagIdx, 1);
        speichern(SPEICHER_PLAN, plan);
        zeichnePlan();
      }
    });

    // Wochentage
    div.querySelectorAll('[data-rolle="wochentage"] button').forEach(b => {
      b.addEventListener("click", () => {
        const t = parseInt(b.dataset.tag);
        const idx = tag.wochentage.indexOf(t);
        if (idx >= 0) tag.wochentage.splice(idx, 1);
        else tag.wochentage.push(t);
        speichern(SPEICHER_PLAN, plan);
        zeichnePlan();
      });
    });

    // Übungen
    const liste = div.querySelector(".uebungenListe");
    tag.uebungen.forEach((ub, ubIdx) => {
      const z = document.createElement("div");
      z.className = "uebungZeile";
      z.innerHTML = `
        <div class="reihe">
          <input type="text" value="${escHtml(ub.name)}" placeholder="Übung (z.B. Bankdrücken)" data-f="name">
          <button class="entfernen" data-aktion="ubLoeschen" title="Löschen">✕</button>
        </div>
        <div class="uebungDetails">
          <label>Sätze<input type="number" min="1" max="20" value="${ub.saetze}" data-f="saetze"></label>
          <label>Reps<input type="number" min="1" max="100" value="${ub.zielReps}" data-f="zielReps"></label>
          <label>Gewicht<input type="number" min="0" step="0.5" value="${ub.zielGewicht}" data-f="zielGewicht"></label>
          <label>Pause s<input type="number" min="15" step="15" value="${ub.pauseSek}" data-f="pauseSek"></label>
        </div>
      `;
      z.querySelectorAll("input").forEach(inp => {
        inp.addEventListener("input", () => {
          const f = inp.dataset.f;
          ub[f] = inp.type === "number" ? parseFloat(inp.value) || 0 : inp.value;
          speichern(SPEICHER_PLAN, plan);
        });
      });
      z.querySelector('[data-aktion="ubLoeschen"]').addEventListener("click", () => {
        tag.uebungen.splice(ubIdx, 1);
        speichern(SPEICHER_PLAN, plan);
        zeichnePlan();
      });
      liste.appendChild(z);
    });

    // Übung hinzufügen
    div.querySelector('[data-aktion="uebungAdd"]').addEventListener("click", () => {
      tag.uebungen.push({
        id: neueId(),
        name: "",
        saetze: 3,
        zielReps: 10,
        zielGewicht: 0,
        pauseSek: 90
      });
      speichern(SPEICHER_PLAN, plan);
      zeichnePlan();
    });

    inhalt.appendChild(div);
  });
}

document.getElementById("tagHinzufuegenBtn").addEventListener("click", () => {
  plan.tage.push({
    id: neueId(),
    name: "",
    wochentage: [],
    uebungen: [],
    eingeklappt: false
  });
  speichern(SPEICHER_PLAN, plan);
  zeichnePlan();
});

// ============================================================
// Heute-Ansicht
// ============================================================
function findeTagFuerHeute() {
  const wt = new Date().getDay();
  return plan.tage.find(t => t.wochentage.includes(wt));
}

function startHeuteSession(tag) {
  heuteSession = {
    datum: heuteDatumString(),
    tagId: tag.id,
    tagName: tag.name || "Training",
    uebungen: tag.uebungen.map(ub => ({
      name: ub.name || "Übung",
      pauseSek: ub.pauseSek,
      zielReps: ub.zielReps,
      zielGewicht: ub.zielGewicht,
      saetze: Array.from({ length: ub.saetze }, () => ({ reps: "", gewicht: "", fertig: false }))
    }))
  };
  speichern(SPEICHER_HEUTE, heuteSession);
}

function zeichneHeute() {
  const inhalt = document.getElementById("heuteInhalt");
  inhalt.innerHTML = "";

  // Begrüßung + Stats
  const stats = berechneStats();
  const kopf = document.createElement("div");
  kopf.className = "begruessung";
  const gruss = profil.name
    ? `${tageszeitGruss()}, ${escHtml(profil.name)} 👋`
    : `${tageszeitGruss()} 👋`;
  kopf.innerHTML = `
    <div class="gruss">${gruss}</div>
    <h2>${motivationsSpruch(stats)}</h2>
  `;
  inhalt.appendChild(kopf);

  if (stats.trainingsGesamt > 0) {
    const sr = document.createElement("div");
    sr.className = "statsReihe";
    sr.innerHTML = `
      <div class="statKarte streak"><div class="wert">${stats.streak}</div><div class="label">Streak</div></div>
      <div class="statKarte"><div class="wert">${stats.trainingsDieseWoche}</div><div class="label">Diese Woche</div></div>
      <div class="statKarte hervor"><div class="wert">${formatTonnage(stats.tonnage)}</div><div class="label">Tonnage</div></div>
    `;
    inhalt.appendChild(sr);
  }

  // In-App-Erinnerung: Trainingstag heute & noch nicht trainiert & keine aktive Session
  const heuteStr = heuteDatumString();
  const heuteSchonTrainiert = verlauf.some(v => v.datum === heuteStr);
  const tagHeuteCheck = findeTagFuerHeute();
  if (tagHeuteCheck && !heuteSchonTrainiert && !heuteSession) {
    const banner = document.createElement("div");
    banner.className = "erinnerungsBanner";
    banner.innerHTML = `
      <div class="symbol">💪</div>
      <div class="text">
        <div class="titel">Heute steht „${escHtml(tagHeuteCheck.name || "Training")}" an</div>
        <div class="untertitel">${tagHeuteCheck.uebungen.length} Übungen geplant – los geht's!</div>
      </div>
    `;
    inhalt.appendChild(banner);
  }

  // Falls Session aus Vortag → speichern und zurücksetzen
  if (heuteSession && heuteSession.datum !== heuteDatumString()) {
    if (heuteSessionHatDaten(heuteSession)) {
      verlauf.unshift({
        datum: heuteSession.datum,
        tagName: heuteSession.tagName,
        uebungen: heuteSession.uebungen.map(u => ({
          name: u.name,
          saetze: u.saetze.filter(s => s.fertig).map(s => ({ reps: s.reps, gewicht: s.gewicht }))
        })).filter(u => u.saetze.length > 0)
      });
      speichern(SPEICHER_VERLAUF, verlauf);
    }
    heuteSession = null;
    speichern(SPEICHER_HEUTE, heuteSession);
  }

  const tagHeute = findeTagFuerHeute();

  if (!heuteSession) {
    if (!tagHeute) {
      // Kein Plan für heute
      if (plan.tage.length === 0) {
        inhalt.innerHTML = `<div class="leer">
          <div class="icon">🏋️</div>
          <p>Noch kein Trainingsplan.<br>Lege im Tab „Plan" deine Übungen an.</p>
        </div>`;
      } else {
        inhalt.innerHTML = `<div class="leer">
          <div class="icon">😌</div>
          <p>Heute ist kein Training geplant.<br>Trotzdem trainieren?</p>
        </div>
        <h3 style="margin:14px 0 8px">Trainingstag wählen</h3>`;
        plan.tage.forEach(t => {
          const b = document.createElement("button");
          b.className = "sekundaer";
          b.style.width = "100%";
          b.style.marginBottom = "6px";
          b.textContent = `${t.name || "Training"} (${t.uebungen.length} Übungen)`;
          b.addEventListener("click", () => {
            if (t.uebungen.length === 0) {
              alert("Dieser Tag hat noch keine Übungen.");
              return;
            }
            startHeuteSession(t);
            zeichneHeute();
          });
          inhalt.appendChild(b);
        });
      }
      return;
    }
    if (tagHeute.uebungen.length === 0) {
      inhalt.innerHTML = `<div class="leer">
        <div class="icon">📝</div>
        <p>„${escHtml(tagHeute.name)}" hat noch keine Übungen.<br>Lege sie im Tab „Plan" an.</p>
      </div>`;
      return;
    }
    // Start-Knopf
    const startBox = document.createElement("div");
    startBox.className = "karte";
    startBox.innerHTML = `
      <h3>${escHtml(tagHeute.name || "Training")}</h3>
      <p class="hinweis">${tagHeute.uebungen.length} Übungen geplant</p>
      <button class="primaer">Training starten</button>
    `;
    startBox.querySelector("button").addEventListener("click", () => {
      startHeuteSession(tagHeute);
      zeichneHeute();
    });
    inhalt.appendChild(startBox);
    return;
  }

  // Aktive Session
  const sessionKopf = document.createElement("div");
  sessionKopf.className = "karte";
  sessionKopf.innerHTML = `
    <h3>${escHtml(heuteSession.tagName)}</h3>
    <p class="hinweis">Tippe ✓ wenn ein Satz fertig ist – Pause startet automatisch.</p>
    <button class="sekundaer" id="trainingBeendenBtn">Training beenden & speichern</button>
  `;
  inhalt.appendChild(sessionKopf);

  heuteSession.uebungen.forEach((ub, ubIdx) => {
    const div = document.createElement("div");
    div.className = "heuteUebung";
    div.innerHTML = `
      <h4>${escHtml(ub.name)}</h4>
      <div class="meta">Ziel: ${ub.saetze.length} × ${ub.zielReps} @ ${ub.zielGewicht}kg · Pause ${ub.pauseSek}s</div>
      <div class="saetzeListe"></div>
      <button class="pauseStart">⏱️ Pause ${ub.pauseSek}s starten</button>
    `;

    const liste = div.querySelector(".saetzeListe");
    ub.saetze.forEach((satz, sIdx) => {
      const z = document.createElement("div");
      z.className = "satzZeile" + (satz.fertig ? " fertig" : "");
      z.innerHTML = `
        <div class="nr">${sIdx + 1}</div>
        <input type="number" placeholder="Reps" inputmode="numeric" value="${satz.reps}" data-f="reps">
        <input type="number" placeholder="kg" inputmode="decimal" step="0.5" value="${satz.gewicht}" data-f="gewicht">
        <div style="display:flex;gap:4px;align-items:center">
          <button class="sensorKnopf" title="Sensor-Tracking">📊</button>
          <button class="satzKnopf" title="Fertig">${satz.fertig ? "✓" : "○"}</button>
        </div>
      `;
      z.querySelectorAll("input").forEach(inp => {
        inp.addEventListener("input", () => {
          satz[inp.dataset.f] = inp.value;
          speichern(SPEICHER_HEUTE, heuteSession);
        });
        // Erstes leeres Feld vorbelegen mit Ziel
        if (!satz.reps && !satz.fertig && inp.dataset.f === "reps") {
          inp.placeholder = String(ub.zielReps);
        }
        if (!satz.gewicht && !satz.fertig && inp.dataset.f === "gewicht") {
          inp.placeholder = String(ub.zielGewicht);
        }
      });
      z.querySelector(".satzKnopf").addEventListener("click", () => {
        satz.fertig = !satz.fertig;
        if (satz.fertig) {
          if (!satz.reps) satz.reps = String(ub.zielReps);
          if (!satz.gewicht) satz.gewicht = String(ub.zielGewicht);
          // Pause automatisch starten
          oeffneTimer(ub.pauseSek);
          starteTimer();
        }
        speichern(SPEICHER_HEUTE, heuteSession);
        zeichneHeute();
      });
      z.querySelector(".sensorKnopf").addEventListener("click", () => {
        starteSensorTracking(ub, satz);
      });
      liste.appendChild(z);
    });

    div.querySelector(".pauseStart").addEventListener("click", () => {
      oeffneTimer(ub.pauseSek);
      starteTimer();
    });

    inhalt.appendChild(div);
  });

  document.getElementById("trainingBeendenBtn").addEventListener("click", () => {
    if (!confirm("Training beenden und im Verlauf speichern?")) return;
    let neuePRs = 0;
    if (heuteSessionHatDaten(heuteSession)) {
      // PRs vor dem Speichern bestimmen
      const altePR = {};
      verlauf.forEach(v => (v.uebungen || []).forEach(u => (u.saetze || []).forEach(s => {
        const g = parseFloat(s.gewicht) || 0;
        if (!altePR[u.name] || g > altePR[u.name]) altePR[u.name] = g;
      })));
      heuteSession.uebungen.forEach(u => {
        u.saetze.filter(s => s.fertig).forEach(s => {
          const g = parseFloat(s.gewicht) || 0;
          if (g > 0 && (!altePR[u.name] || g > altePR[u.name])) {
            neuePRs++;
            altePR[u.name] = g;
          }
        });
      });

      verlauf.unshift({
        datum: heuteSession.datum,
        tagName: heuteSession.tagName,
        uebungen: heuteSession.uebungen.map(u => ({
          name: u.name,
          saetze: u.saetze.filter(s => s.fertig).map(s => ({ reps: s.reps, gewicht: s.gewicht }))
        })).filter(u => u.saetze.length > 0)
      });
      speichern(SPEICHER_VERLAUF, verlauf);
    }
    heuteSession = null;
    speichern(SPEICHER_HEUTE, heuteSession);
    zeichneHeute();
    feiereKonfetti();
    if (neuePRs > 0) {
      zeigeToast(`🏆 ${neuePRs} neue${neuePRs === 1 ? "r" : ""} Rekord${neuePRs === 1 ? "" : "e"}!`);
    } else {
      zeigeToast("Stark trainiert! 💪");
    }
  });
}

function heuteSessionHatDaten(s) {
  return s.uebungen.some(u => u.saetze.some(sa => sa.fertig));
}

// ============================================================
// Verlauf
// ============================================================
let verlaufTab = "liste"; // "liste" | "stats" | "uebungen"
let verlaufUebungDetail = null; // Name der Übung für Detail-Ansicht

function zeichneVerlauf() {
  const inhalt = document.getElementById("verlaufInhalt");
  inhalt.innerHTML = "";

  // Tab-Bar
  const tabs = document.createElement("div");
  tabs.className = "verlaufTabs";
  tabs.innerHTML = `
    <button data-tab="liste" class="${verlaufTab === "liste" ? "aktiv" : ""}">Liste</button>
    <button data-tab="stats" class="${verlaufTab === "stats" ? "aktiv" : ""}">Statistik</button>
    <button data-tab="uebungen" class="${verlaufTab === "uebungen" ? "aktiv" : ""}">Übungen</button>
    <button data-tab="fotos" class="${verlaufTab === "fotos" ? "aktiv" : ""}">📷</button>
  `;
  tabs.querySelectorAll("button").forEach(b => {
    b.addEventListener("click", () => {
      verlaufTab = b.dataset.tab;
      verlaufUebungDetail = null;
      zeichneVerlauf();
    });
  });
  inhalt.appendChild(tabs);

  if (verlaufTab === "fotos") {
    zeichneFotosTab(inhalt);
    return;
  }

  if (verlauf.length === 0) {
    const leer = document.createElement("div");
    leer.className = "leer";
    leer.innerHTML = `<div class="icon">📈</div><p>Noch keine abgeschlossenen Trainings.</p>`;
    inhalt.appendChild(leer);
    return;
  }

  if (verlaufTab === "liste") zeichneVerlaufListe(inhalt);
  else if (verlaufTab === "stats") zeichneVerlaufStats(inhalt);
  else if (verlaufTab === "uebungen") {
    if (verlaufUebungDetail) zeichneUebungDetail(inhalt, verlaufUebungDetail);
    else zeichneUebungenListe(inhalt);
  }
}

function zeichneFotosTab(inhalt) {
  const upBox = document.createElement("div");
  upBox.className = "fotoUploadKarte";
  upBox.innerHTML = `
    <p class="hinweis" style="margin-bottom:10px">Dokumentiere deinen Fortschritt – Bilder bleiben nur auf deinem Gerät.</p>
    <button class="primaer" id="fotoHinzuBtn">📷 Foto hinzufügen</button>
    <input type="file" id="fotoDateiInp" accept="image/*" capture="environment" hidden>
  `;
  inhalt.appendChild(upBox);

  if (fotos.length === 0) {
    const leer = document.createElement("div");
    leer.className = "leer";
    leer.innerHTML = `<div class="icon">📸</div><p>Noch keine Fotos.<br>Halte deinen Fortschritt fest!</p>`;
    inhalt.appendChild(leer);
  } else {
    const galerie = document.createElement("div");
    galerie.className = "fotoGalerie";
    // Sortiere nach Datum, neueste zuerst
    const sortiert = [...fotos].sort((a, b) => b.datum.localeCompare(a.datum));
    sortiert.forEach(foto => {
      const z = document.createElement("div");
      z.className = "fotoZelle";
      const datum = formatDatum(foto.datum);
      z.innerHTML = `
        <img src="${foto.bild}" alt="">
        <div class="datum-overlay">${datum.split(",")[1] || datum}</div>
      `;
      z.addEventListener("click", () => oeffneFotoVollbild(foto.id));
      galerie.appendChild(z);
    });
    inhalt.appendChild(galerie);
  }

  document.getElementById("fotoHinzuBtn").addEventListener("click", () => {
    document.getElementById("fotoDateiInp").click();
  });
  document.getElementById("fotoDateiInp").addEventListener("change", async (e) => {
    const datei = e.target.files[0];
    if (!datei) return;
    try {
      const dataUrl = await dateiZuDataURL(datei, 1200);
      const groesseKB = Math.round(dataUrl.length / 1024);
      // Sicherheitsgrenze: bei >2.5MB pro Foto warnen
      if (groesseKB > 2500) {
        if (!confirm(`Bild ist groß (${(groesseKB/1024).toFixed(1)} MB). Trotzdem speichern? Das könnte den Speicher des Browsers überlasten.`)) {
          e.target.value = "";
          return;
        }
      }
      const foto = {
        id: neueId(),
        datum: heuteDatumString(),
        bild: dataUrl,
        notiz: ""
      };
      try {
        fotos.push(foto);
        speichern(SPEICHER_FOTOS, fotos);
      } catch (qe) {
        fotos.pop();
        alert("Speicher voll. Lösche alte Fotos oder exportiere die Daten.");
        return;
      }
      e.target.value = "";
      zeichneVerlauf();
      zeigeToast("📷 Foto gespeichert");
    } catch (fehler) {
      alert("Bild konnte nicht geladen werden: " + (fehler.message || fehler));
    }
  });
}

function oeffneFotoVollbild(fotoId) {
  const foto = fotos.find(f => f.id === fotoId);
  if (!foto) return;

  const modal = document.createElement("div");
  modal.className = "fotoModal";
  modal.innerHTML = `
    <div class="top">
      <button id="fotoSchliessen">‹ Zurück</button>
      <button class="gefahr" id="fotoLoeschen">Löschen</button>
    </div>
    <div class="bildBereich"><img src="${foto.bild}" alt=""></div>
    <div class="meta">
      <div class="datum-zeile">${formatDatum(foto.datum)}</div>
      <textarea class="notiz-input" id="fotoNotiz" placeholder="Notiz (z.B. Gewicht, Stimmung, Trainingsphase…)" rows="2">${escHtml(foto.notiz || "")}</textarea>
    </div>
  `;
  document.body.appendChild(modal);

  const schliessen = () => modal.remove();
  document.getElementById("fotoSchliessen").addEventListener("click", schliessen);
  document.getElementById("fotoLoeschen").addEventListener("click", () => {
    if (confirm("Foto endgültig löschen?")) {
      fotos = fotos.filter(f => f.id !== fotoId);
      speichern(SPEICHER_FOTOS, fotos);
      schliessen();
      zeichneVerlauf();
      zeigeToast("Foto gelöscht");
    }
  });
  document.getElementById("fotoNotiz").addEventListener("input", (e) => {
    foto.notiz = e.target.value;
    speichern(SPEICHER_FOTOS, fotos);
  });
}

function zeichneVerlaufListe(inhalt) {
  verlauf.forEach((eintrag, idx) => {
    const div = document.createElement("div");
    div.className = "verlaufEintrag";
    const datum = formatDatum(eintrag.datum);
    const pr = eintragHatPR(eintrag);
    div.innerHTML = `
      <h4>${escHtml(eintrag.tagName)} – ${datum}${pr ? '<span class="prBadge">PR</span>' : ''}</h4>
      ${eintrag.uebungen.map(u => `
        <div class="uebung">
          <b>${escHtml(u.name)}</b>: ${u.saetze.map(s => `${s.reps}×${s.gewicht}kg`).join(" · ")}
        </div>
      `).join("")}
      <button class="textKnopf" data-idx="${idx}">Eintrag löschen</button>
    `;
    div.querySelector("button").addEventListener("click", () => {
      if (confirm("Eintrag löschen?")) {
        verlauf.splice(idx, 1);
        speichern(SPEICHER_VERLAUF, verlauf);
        zeichneVerlauf();
      }
    });
    inhalt.appendChild(div);
  });
}

function zeichneVerlaufStats(inhalt) {
  const stats = berechneStats();

  // Stat-Karten
  const sr = document.createElement("div");
  sr.className = "statsReihe";
  sr.innerHTML = `
    <div class="statKarte streak"><div class="wert">${stats.streak}</div><div class="label">Streak</div></div>
    <div class="statKarte"><div class="wert">${stats.trainingsGesamt}</div><div class="label">Trainings</div></div>
    <div class="statKarte hervor"><div class="wert">${formatTonnage(stats.tonnage)}</div><div class="label">Tonnage</div></div>
  `;
  inhalt.appendChild(sr);

  // Wochen-Balkendiagramm (12 Wochen)
  const wochenDiv = document.createElement("div");
  wochenDiv.className = "diagrammKarte";
  wochenDiv.innerHTML = `
    <h4>Trainings pro Woche (letzte 12 Wochen)</h4>
    <canvas id="wochenChart" width="320" height="160"></canvas>
  `;
  inhalt.appendChild(wochenDiv);
  zeichneWochenDiagramm(document.getElementById("wochenChart"));

  // Top-Übungen nach Häufigkeit
  const haeufigkeit = {};
  verlauf.forEach(v => (v.uebungen || []).forEach(u => {
    haeufigkeit[u.name] = (haeufigkeit[u.name] || 0) + 1;
  }));
  const top = Object.entries(haeufigkeit).sort((a, b) => b[1] - a[1]).slice(0, 5);
  if (top.length > 0) {
    const topDiv = document.createElement("div");
    topDiv.className = "diagrammKarte";
    topDiv.innerHTML = `
      <h4>Häufigste Übungen</h4>
      ${top.map(([name, anzahl]) => `
        <div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:0.5px solid var(--separator)">
          <span>${escHtml(name)}</span>
          <span style="color:var(--text-secondary);font-variant-numeric:tabular-nums">${anzahl}×</span>
        </div>
      `).join("")}
    `;
    inhalt.appendChild(topDiv);
  }
}

function zeichneWochenDiagramm(canvas) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  // Hi-DPI
  const dpr = window.devicePixelRatio || 1;
  const cssW = canvas.clientWidth || canvas.width;
  const cssH = canvas.clientHeight || canvas.height;
  canvas.width = cssW * dpr;
  canvas.height = cssH * dpr;
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, cssW, cssH);

  const wochen = 12;
  const counts = [];
  for (let i = wochen - 1; i >= 0; i--) {
    const c = verlauf.filter(v => istWocheZurueck(v.datum, i)).length;
    counts.push(c);
  }
  const maxC = Math.max(2, ...counts);
  const padTop = 14, padBot = 18, padL = 4, padR = 4;
  const chartH = cssH - padTop - padBot;
  const balkenBreite = (cssW - padL - padR) / wochen;

  counts.forEach((c, i) => {
    const x = padL + i * balkenBreite + 2;
    const w = balkenBreite - 4;
    const h = (c / maxC) * chartH;
    const y = padTop + chartH - h;
    const grad = ctx.createLinearGradient(0, y, 0, y + h);
    grad.addColorStop(0, "#0a84ff");
    grad.addColorStop(1, "#bf5af2");
    ctx.fillStyle = c === 0 ? "rgba(255,255,255,0.07)" : grad;
    roundRect(ctx, x, y, w, Math.max(h, 2), 4);
    ctx.fill();
    if (c > 0) {
      ctx.fillStyle = "rgba(255,255,255,0.85)";
      ctx.font = "600 10px -apple-system, system-ui";
      ctx.textAlign = "center";
      ctx.fillText(String(c), x + w / 2, y - 4);
    }
  });
  // x-Labels (jede 3. Woche)
  ctx.fillStyle = "rgba(235,235,245,0.4)";
  ctx.font = "10px -apple-system, system-ui";
  ctx.textAlign = "center";
  for (let i = 0; i < wochen; i += 3) {
    const x = padL + i * balkenBreite + balkenBreite / 2;
    const wochenZurueck = wochen - 1 - i;
    const label = wochenZurueck === 0 ? "diese" : `-${wochenZurueck}W`;
    ctx.fillText(label, x, cssH - 4);
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function zeichneUebungenListe(inhalt) {
  // Sammele pro Übung: Anzahl, max Gewicht, max Reps, letztes Datum
  const map = {};
  verlauf.forEach(v => (v.uebungen || []).forEach(u => {
    if (!map[u.name]) map[u.name] = { name: u.name, anzahl: 0, maxG: 0, maxR: 0, letzteDatum: v.datum };
    map[u.name].anzahl++;
    (u.saetze || []).forEach(s => {
      const g = parseFloat(s.gewicht) || 0;
      const r = parseInt(s.reps) || 0;
      if (g > map[u.name].maxG) map[u.name].maxG = g;
      if (r > map[u.name].maxR) map[u.name].maxR = r;
    });
  }));
  const liste = Object.values(map).sort((a, b) => b.anzahl - a.anzahl);

  if (liste.length === 0) {
    inhalt.innerHTML += `<div class="leer"><div class="icon">🏋️</div><p>Noch keine Übungen aufgezeichnet.</p></div>`;
    return;
  }

  const hinweis = document.createElement("p");
  hinweis.className = "hinweis";
  hinweis.textContent = "Tippe auf eine Übung für ihren Verlauf.";
  inhalt.appendChild(hinweis);

  liste.forEach(u => {
    const z = document.createElement("div");
    z.className = "uebungZeileVerlauf";
    z.innerHTML = `
      <div class="info">
        <div class="name">${escHtml(u.name)}</div>
        <div class="stat">${u.anzahl}× trainiert · Bestleistung ${u.maxG}kg × ${u.maxR}</div>
      </div>
      <span class="pfeil">›</span>
    `;
    z.addEventListener("click", () => {
      verlaufUebungDetail = u.name;
      zeichneVerlauf();
    });
    inhalt.appendChild(z);
  });
}

function zeichneUebungDetail(inhalt, name) {
  // Zurück-Knopf
  const back = document.createElement("button");
  back.className = "textKnopf";
  back.innerHTML = "‹ Zurück zur Übungs-Liste";
  back.style.marginBottom = "10px";
  back.addEventListener("click", () => {
    verlaufUebungDetail = null;
    zeichneVerlauf();
  });
  inhalt.appendChild(back);

  // Eintrage filtern – pro Training: max Gewicht und Volumen
  const punkte = [];
  // verlauf ist newest first → für Zeitachse drehen wir um
  [...verlauf].reverse().forEach(v => {
    (v.uebungen || []).forEach(u => {
      if (u.name !== name) return;
      let maxG = 0, totalReps = 0, totalVol = 0;
      (u.saetze || []).forEach(s => {
        const g = parseFloat(s.gewicht) || 0;
        const r = parseInt(s.reps) || 0;
        if (g > maxG) maxG = g;
        totalReps += r;
        totalVol += g * r;
      });
      punkte.push({ datum: v.datum, maxG, totalReps, totalVol });
    });
  });

  if (punkte.length === 0) {
    inhalt.innerHTML += `<p class="hinweis">Keine Daten zu „${escHtml(name)}".</p>`;
    return;
  }

  const titel = document.createElement("h3");
  titel.textContent = name;
  titel.style.marginBottom = "10px";
  inhalt.appendChild(titel);

  // Bestleistung-Karte
  const max = punkte.reduce((m, p) => p.maxG > m.maxG ? p : m, punkte[0]);
  const letzte = punkte[punkte.length - 1];
  const aenderungG = punkte.length >= 2 ? letzte.maxG - punkte[0].maxG : 0;
  const aenderungR = punkte.length >= 2 ? letzte.totalReps - punkte[0].totalReps : 0;
  const sk = document.createElement("div");
  sk.className = "statsReihe";
  sk.innerHTML = `
    <div class="statKarte hervor"><div class="wert">${max.maxG}<small style="font-size:14px">kg</small></div><div class="label">Rekord</div></div>
    <div class="statKarte"><div class="wert">${letzte.maxG}<small style="font-size:14px">kg</small></div><div class="label">Letzte</div></div>
    <div class="statKarte"><div class="wert">${aenderungG >= 0 ? "+" : ""}${aenderungG}<small style="font-size:14px">kg</small></div><div class="label">Trend</div></div>
  `;
  inhalt.appendChild(sk);

  // Diagramm: Gewicht + Volumen
  const dia = document.createElement("div");
  dia.className = "diagrammKarte";
  dia.innerHTML = `
    <h4>Gewicht-Verlauf</h4>
    <canvas id="uebungChart" width="320" height="160"></canvas>
    <div class="diagrammLegende">
      <span><span class="punkt" style="background:#0a84ff"></span>Gewicht (kg)</span>
      <span><span class="punkt" style="background:#bf5af2"></span>Reps gesamt</span>
    </div>
  `;
  inhalt.appendChild(dia);
  zeichneUebungChart(document.getElementById("uebungChart"), punkte);
}

function zeichneUebungChart(canvas, punkte) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const dpr = window.devicePixelRatio || 1;
  const cssW = canvas.clientWidth || canvas.width;
  const cssH = canvas.clientHeight || canvas.height;
  canvas.width = cssW * dpr;
  canvas.height = cssH * dpr;
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, cssW, cssH);

  const padT = 12, padB = 18, padL = 28, padR = 28;
  const chartW = cssW - padL - padR;
  const chartH = cssH - padT - padB;

  const maxG = Math.max(1, ...punkte.map(p => p.maxG));
  const maxR = Math.max(1, ...punkte.map(p => p.totalReps));
  const xStep = punkte.length > 1 ? chartW / (punkte.length - 1) : chartW;

  // Grid
  ctx.strokeStyle = "rgba(255,255,255,0.06)";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 3; i++) {
    const y = padT + (chartH * i / 3);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + chartW, y);
    ctx.stroke();
  }

  // Linie Gewicht
  zeichneLinie(ctx, punkte.map((p, i) => ({
    x: padL + i * xStep,
    y: padT + chartH - (p.maxG / maxG) * chartH
  })), "#0a84ff");

  // Linie Reps (gestrichelt)
  ctx.setLineDash([4, 4]);
  zeichneLinie(ctx, punkte.map((p, i) => ({
    x: padL + i * xStep,
    y: padT + chartH - (p.totalReps / maxR) * chartH
  })), "#bf5af2");
  ctx.setLineDash([]);

  // Y-Achse Gewicht (links)
  ctx.fillStyle = "rgba(235,235,245,0.5)";
  ctx.font = "10px -apple-system, system-ui";
  ctx.textAlign = "right";
  ctx.fillText(maxG + "kg", padL - 4, padT + 4);
  ctx.fillText("0", padL - 4, padT + chartH);

  // Y-Achse Reps (rechts)
  ctx.fillStyle = "rgba(191,90,242,0.7)";
  ctx.textAlign = "left";
  ctx.fillText(maxR, padL + chartW + 4, padT + 4);
}

function zeichneLinie(ctx, pkte, farbe) {
  if (pkte.length === 0) return;
  ctx.strokeStyle = farbe;
  ctx.lineWidth = 2.5;
  ctx.lineJoin = "round";
  ctx.beginPath();
  pkte.forEach((p, i) => {
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  });
  ctx.stroke();
  // Punkte
  ctx.fillStyle = farbe;
  pkte.forEach(p => {
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
    ctx.fill();
  });
}

function formatDatum(s) {
  const [y, m, d] = s.split("-");
  const dt = new Date(parseInt(y), parseInt(m)-1, parseInt(d));
  return `${WOCHENTAGE_KURZ[dt.getDay()]}, ${d}.${m}.${y}`;
}

// ============================================================
// Pausentimer
// ============================================================
const timerOverlay = document.getElementById("timerOverlay");
const timerZeitEl = document.getElementById("timerZeit");
const timerKreisVorne = document.getElementById("timerKreisVorne");
const timerStartStop = document.getElementById("timerStartStop");
const TIMER_UMFANG = 2 * Math.PI * 46; // ~289

let timerGesamt = 90;
let timerRest = 90;
let timerLaeuft = false;
let timerInterval = null;
let timerEndZeit = 0;

function oeffneTimer(sekunden) {
  timerGesamt = sekunden;
  timerRest = sekunden;
  zeichneTimer();
  // Optionen markieren
  document.querySelectorAll("#timerOverlay .timerOptionen button").forEach(b => {
    b.classList.toggle("aktiv", parseInt(b.dataset.sek) === sekunden);
  });
  timerOverlay.classList.remove("versteckt");
}

function schliesseTimer() {
  stoppeTimer();
  timerOverlay.classList.add("versteckt");
}

function zeichneTimer() {
  const min = Math.floor(timerRest / 60);
  const sek = timerRest % 60;
  timerZeitEl.textContent = `${String(min).padStart(2,"0")}:${String(sek).padStart(2,"0")}`;
  const fortschritt = timerGesamt > 0 ? timerRest / timerGesamt : 0;
  timerKreisVorne.style.strokeDashoffset = String(TIMER_UMFANG * (1 - fortschritt));
  timerStartStop.textContent = timerLaeuft ? "Pause" : (timerRest === 0 ? "Neu" : "Start");
}

function starteTimer() {
  if (timerLaeuft) return;
  if (timerRest <= 0) timerRest = timerGesamt;
  timerLaeuft = true;
  timerEndZeit = Date.now() + timerRest * 1000;
  timerInterval = setInterval(() => {
    timerRest = Math.max(0, Math.round((timerEndZeit - Date.now()) / 1000));
    zeichneTimer();
    if (timerRest <= 0) {
      stoppeTimer();
      timerFertig();
    }
  }, 200);
  zeichneTimer();
}

function stoppeTimer() {
  timerLaeuft = false;
  if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
  zeichneTimer();
}

function timerFertig() {
  // Vibration + Ton
  if (navigator.vibrate) navigator.vibrate([200, 100, 200, 100, 400]);
  spielePiepton();
  if ("Notification" in window && Notification.permission === "granted") {
    new Notification("Pause vorbei!", { body: "Nächster Satz 💪", silent: false });
  }
}

let audioCtx = null;
function spielePiepton() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const t = audioCtx.currentTime;
    [0, 0.18, 0.36].forEach(off => {
      const osz = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      osz.frequency.value = 880;
      osz.connect(g); g.connect(audioCtx.destination);
      g.gain.setValueAtTime(0, t + off);
      g.gain.linearRampToValueAtTime(0.4, t + off + 0.02);
      g.gain.linearRampToValueAtTime(0, t + off + 0.15);
      osz.start(t + off);
      osz.stop(t + off + 0.16);
    });
  } catch {}
}

document.querySelectorAll("#timerOverlay .timerOptionen button").forEach(b => {
  b.addEventListener("click", () => {
    const s = parseInt(b.dataset.sek);
    timerGesamt = s;
    timerRest = s;
    stoppeTimer();
    document.querySelectorAll("#timerOverlay .timerOptionen button").forEach(x => x.classList.remove("aktiv"));
    b.classList.add("aktiv");
    zeichneTimer();
  });
});

timerStartStop.addEventListener("click", () => {
  if (timerLaeuft) stoppeTimer();
  else starteTimer();
});
document.getElementById("timerPlus").addEventListener("click", () => {
  timerRest = Math.min(timerRest + 15, 9999);
  timerGesamt = Math.max(timerGesamt, timerRest);
  if (timerLaeuft) timerEndZeit = Date.now() + timerRest * 1000;
  zeichneTimer();
});
document.getElementById("timerMinus").addEventListener("click", () => {
  timerRest = Math.max(0, timerRest - 15);
  if (timerLaeuft) timerEndZeit = Date.now() + timerRest * 1000;
  zeichneTimer();
});
document.getElementById("timerSchliessen").addEventListener("click", schliesseTimer);

// ============================================================
// Einstellungen
// ============================================================
const erinnerungZeitInp = document.getElementById("erinnerungZeit");
const erinnerungAktivInp = document.getElementById("erinnerungAktiv");

erinnerungZeitInp.value = einstellungen.erinnerungZeit;
erinnerungAktivInp.checked = einstellungen.erinnerungAktiv;

// Profil-Felder anbinden
const profilFelder = {
  name: "profilName",
  alter: "profilAlter",
  groesse: "profilGroesse",
  gewicht: "profilGewicht",
  erfahrung: "profilErfahrung",
  ziel: "profilZiel"
};
Object.entries(profilFelder).forEach(([feld, id]) => {
  const el = document.getElementById(id);
  if (!el) return;
  el.value = profil[feld] || "";
  el.addEventListener("input", () => {
    profil[feld] = el.value;
    speichern(SPEICHER_PROFIL, profil);
    aktualisiereKopf();
  });
  el.addEventListener("change", () => {
    profil[feld] = el.value;
    speichern(SPEICHER_PROFIL, profil);
    aktualisiereKopf();
  });
});

// Geschlecht-Buttons
document.querySelectorAll("#profilGeschlecht button").forEach(b => {
  if (b.dataset.wert === profil.geschlecht) b.classList.add("aktiv");
  b.addEventListener("click", () => {
    profil.geschlecht = b.dataset.wert;
    speichern(SPEICHER_PROFIL, profil);
    document.querySelectorAll("#profilGeschlecht button").forEach(x => x.classList.remove("aktiv"));
    b.classList.add("aktiv");
  });
});

// Aktivität-Buttons
document.querySelectorAll("#profilAktivitaet button").forEach(b => {
  if (b.dataset.wert === profil.aktivitaet) b.classList.add("aktiv");
  b.addEventListener("click", () => {
    profil.aktivitaet = b.dataset.wert;
    speichern(SPEICHER_PROFIL, profil);
    document.querySelectorAll("#profilAktivitaet button").forEach(x => x.classList.remove("aktiv"));
    b.classList.add("aktiv");
  });
});

// Studio-Buttons + Custom
const studioCustomEl = document.getElementById("studioCustom");
function aktualisiereStudioUI() {
  document.querySelectorAll("#studioGrid button").forEach(b => {
    b.classList.toggle("aktiv", b.dataset.studio === profil.studio);
  });
  studioCustomEl.style.display = profil.studio === "Anderes" ? "block" : "none";
  studioCustomEl.value = profil.studioCustom || "";
}
document.querySelectorAll("#studioGrid button").forEach(b => {
  b.addEventListener("click", () => {
    profil.studio = b.dataset.studio;
    speichern(SPEICHER_PROFIL, profil);
    aktualisiereStudioUI();
  });
});
studioCustomEl.addEventListener("input", () => {
  profil.studioCustom = studioCustomEl.value.trim();
  speichern(SPEICHER_PROFIL, profil);
});
aktualisiereStudioUI();

// KI-Konfig
const apiKeyInput = document.getElementById("apiKeyInput");
apiKeyInput.value = kiKonfig.apiKey || "";
apiKeyInput.addEventListener("input", () => {
  kiKonfig.apiKey = apiKeyInput.value.trim();
  speichern(SPEICHER_KI, kiKonfig);
});

document.querySelectorAll("#modellWahl button").forEach(b => {
  if (b.dataset.modell === kiKonfig.modell) b.classList.add("aktiv");
  else b.classList.remove("aktiv");
  b.addEventListener("click", () => {
    kiKonfig.modell = b.dataset.modell;
    speichern(SPEICHER_KI, kiKonfig);
    document.querySelectorAll("#modellWahl button").forEach(x => x.classList.remove("aktiv"));
    b.classList.add("aktiv");
  });
});

erinnerungZeitInp.addEventListener("change", () => {
  einstellungen.erinnerungZeit = erinnerungZeitInp.value;
  speichern(SPEICHER_EINST, einstellungen);
  planeErinnerung();
});
erinnerungAktivInp.addEventListener("change", () => {
  einstellungen.erinnerungAktiv = erinnerungAktivInp.checked;
  speichern(SPEICHER_EINST, einstellungen);
  if (einstellungen.erinnerungAktiv && Notification.permission !== "granted") {
    Notification.requestPermission().then(p => {
      if (p !== "granted") {
        einstellungen.erinnerungAktiv = false;
        erinnerungAktivInp.checked = false;
        speichern(SPEICHER_EINST, einstellungen);
        alert("Ohne Berechtigung keine Erinnerungen möglich.");
      } else {
        planeErinnerung();
      }
    });
  } else {
    planeErinnerung();
  }
});

document.getElementById("benachrichtigungErlauben").addEventListener("click", async () => {
  if (!("Notification" in window)) {
    alert("Dieser Browser unterstützt keine Benachrichtigungen.\n\nTipp: Auf iPhone musst du die App erst zum Home-Bildschirm hinzufügen (Safari → Teilen → Zum Home-Bildschirm) und sie von dort öffnen. Funktioniert ab iOS 16.4.");
    return;
  }
  if (Notification.permission === "denied") {
    zeigeBenachrichtigungAnleitung();
    return;
  }
  const p = await Notification.requestPermission();
  if (p === "granted") {
    new Notification("Gym Tracker", { body: "Geht klar! 💪 Erinnerungen sind aktiv." });
  } else if (p === "denied") {
    zeigeBenachrichtigungAnleitung();
  } else {
    alert("Status: " + p);
  }
});

function aktualisiereBenachrichtigungsStatus() {
  const box = document.getElementById("benachrichtigungStatus");
  if (!box) return;
  const istIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  const inPWA = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone;
  const status = ("Notification" in window) ? Notification.permission : "nicht-unterstützt";

  if (istIOS && !inPWA) {
    box.innerHTML = `
      <div class="benachrichtigungHinweis">
        <b>iPhone-Hinweis:</b> Mitteilungen sind nur möglich, wenn du die App zum Home-Bildschirm hinzufügst.
        <br><br>
        Safari → Teilen-Icon (Quadrat mit Pfeil) → „Zum Home-Bildschirm" → App von dort starten.
        <br><br>
        Bis dahin nutzt die App eine <b>In-App-Erinnerung</b>: Beim Öffnen siehst du auf dem Heute-Tab einen Hinweis, wenn heute Training geplant ist.
      </div>`;
  } else if (status === "denied") {
    box.innerHTML = `<div class="benachrichtigungHinweis">Mitteilungen sind aktuell <b>blockiert</b>. Tippe auf „Benachrichtigungen erlauben" für eine Anleitung.</div>`;
  } else if (status === "granted") {
    box.innerHTML = `<div class="benachrichtigungHinweis" style="background:rgba(48,209,88,0.12);border-left-color:var(--erfolg)">✓ Mitteilungen sind erlaubt.</div>`;
  } else {
    box.innerHTML = "";
  }
}

function zeigeBenachrichtigungAnleitung() {
  const istIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  const istAndroid = /Android/.test(navigator.userAgent);
  const inPWA = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone;

  let txt = `❌ Benachrichtigungen sind blockiert.\n\nSo erlaubst du sie:\n\n`;
  if (istIOS) {
    if (!inPWA) {
      txt += `• Du nutzt die App im Browser-Tab.\n• iOS erlaubt Benachrichtigungen NUR wenn die App zum Home-Bildschirm hinzugefügt ist.\n• Safari → Teilen-Symbol → 'Zum Home-Bildschirm'.\n• Dann die App vom Home-Bildschirm öffnen und hier erneut 'Benachrichtigungen erlauben' tippen.\n\nBenötigt iOS 16.4 oder neuer.`;
    } else {
      txt += `• Einstellungen → Mitteilungen → 'Gym' → Mitteilungen erlauben aktivieren.`;
    }
  } else if (istAndroid) {
    txt += `• Tippe auf die drei Punkte oben rechts im Browser → 'Site-Einstellungen' → 'Benachrichtigungen' → erlauben.\n• Oder: tippe auf das Schloss-/i-Symbol in der Adressleiste → Berechtigungen → Benachrichtigungen → Erlauben.`;
  } else {
    txt += `• Klicke auf das Schloss-Symbol links in der Adressleiste.\n• Wähle bei 'Benachrichtigungen' die Option 'Erlauben'.\n• Lade die Seite neu.`;
  }
  alert(txt);
}

document.getElementById("testBenachrichtigung").addEventListener("click", () => {
  if (Notification.permission === "granted") {
    new Notification("Gym Tracker", { body: "Test – funktioniert! 💪" });
  } else {
    alert("Erst Benachrichtigungen erlauben.");
  }
});

document.getElementById("exportBtn").addEventListener("click", () => {
  const daten = { plan, verlauf, einstellungen };
  const blob = new Blob([JSON.stringify(daten, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `gym_export_${heuteDatumString()}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

document.getElementById("importBtn").addEventListener("click", () => {
  document.getElementById("importDatei").click();
});
document.getElementById("importDatei").addEventListener("change", (e) => {
  const f = e.target.files[0];
  if (!f) return;
  const r = new FileReader();
  r.onload = () => {
    try {
      const d = JSON.parse(r.result);
      if (!confirm("Bestehende Daten werden überschrieben. Fortfahren?")) return;
      if (d.plan) { plan = d.plan; speichern(SPEICHER_PLAN, plan); }
      if (d.verlauf) { verlauf = d.verlauf; speichern(SPEICHER_VERLAUF, verlauf); }
      if (d.einstellungen) { einstellungen = d.einstellungen; speichern(SPEICHER_EINST, einstellungen); }
      alert("Import erfolgreich.");
      location.reload();
    } catch {
      alert("Datei ungültig.");
    }
  };
  r.readAsText(f);
});

document.getElementById("zuruecksetzenBtn").addEventListener("click", () => {
  if (!confirm("Wirklich ALLE Daten löschen? Nicht rückgängig machbar.")) return;
  localStorage.clear();
  location.reload();
});

// ============================================================
// Erinnerungen (einfacher in-tab Scheduler)
// ============================================================
let erinnerungTimeout = null;
function planeErinnerung() {
  if (erinnerungTimeout) { clearTimeout(erinnerungTimeout); erinnerungTimeout = null; }
  if (!einstellungen.erinnerungAktiv) return;
  if (Notification.permission !== "granted") return;

  const [h, m] = einstellungen.erinnerungZeit.split(":").map(Number);
  const jetzt = new Date();
  const ziel = new Date();
  ziel.setHours(h, m, 0, 0);
  if (ziel <= jetzt) ziel.setDate(ziel.getDate() + 1);
  const verzug = ziel - jetzt;

  erinnerungTimeout = setTimeout(() => {
    const tag = plan.tage.find(t => t.wochentage.includes(new Date().getDay()));
    if (tag) {
      new Notification("Trainingszeit! 💪", {
        body: `Heute steht „${tag.name || "Training"}" an.`,
        tag: "gym-erinnerung"
      });
    }
    planeErinnerung();
  }, verzug);
}

// ============================================================
// Essen / Ernährung
// ============================================================
function berechneErnaehrungsZiele() {
  const gewicht = parseFloat(profil.gewicht);
  const groesse = parseFloat(profil.groesse);
  const alter = parseFloat(profil.alter);
  const geschlecht = profil.geschlecht;
  const aktivitaet = profil.aktivitaet;
  const ziel = profil.ziel;

  if (!gewicht || !groesse || !alter || !geschlecht || !aktivitaet) return null;

  // Mifflin-St Jeor
  const grundumsatz = geschlecht === "w"
    ? 10 * gewicht + 6.25 * groesse - 5 * alter - 161
    : 10 * gewicht + 6.25 * groesse - 5 * alter + 5;

  const aktivFaktor = { sitzend: 1.3, leicht: 1.45, mittel: 1.6, hoch: 1.8 }[aktivitaet] || 1.4;
  const tdee = grundumsatz * aktivFaktor;

  let kcal = tdee;
  if (ziel === "muskelaufbau") kcal = tdee + 300;
  else if (ziel === "kraft") kcal = tdee + 200;
  else if (ziel === "abnehmen") kcal = tdee - 400;

  // Makros: Protein 1.8g/kg KG (2.2g bei Aufbau), Fett 1g/kg, Rest KH
  let proteinG = gewicht * (ziel === "muskelaufbau" || ziel === "abnehmen" ? 2.0 : 1.6);
  let fettG = gewicht * 1.0;
  let proteinKcal = proteinG * 4;
  let fettKcal = fettG * 9;
  let khKcal = Math.max(0, kcal - proteinKcal - fettKcal);
  let khG = khKcal / 4;

  return {
    kcal: Math.round(kcal),
    grundumsatz: Math.round(grundumsatz),
    tdee: Math.round(tdee),
    proteinG: Math.round(proteinG),
    fettG: Math.round(fettG),
    khG: Math.round(khG)
  };
}

function zeichneEssen() {
  const inhalt = document.getElementById("essenInhalt");
  inhalt.innerHTML = "";

  const ziele = berechneErnaehrungsZiele();

  if (!ziele) {
    inhalt.innerHTML = `
      <div class="leer">
        <div class="icon">🍽️</div>
        <p>Damit ich deine Kalorien und Nährstoffe berechnen kann, brauche ich:</p>
        <ul style="text-align:left;display:inline-block;margin-top:10px;color:var(--text-secondary);font-size:14px">
          <li>Alter, Größe, Gewicht</li>
          <li>Geschlecht</li>
          <li>Aktivitätslevel</li>
          <li>Ziel</li>
        </ul>
        <p style="margin-top:14px">Trag das im Profil ein:</p>
        <button class="primaer" id="zuProfilBtn" style="margin-top:14px;max-width:300px">Zum Profil</button>
      </div>`;
    document.getElementById("zuProfilBtn").addEventListener("click", () => {
      document.querySelector('#hauptNav button[data-ansicht="ansichtEinstellungen"]').click();
    });
    return;
  }

  // Kalorien-Kreis (statisch, zeigt den Tagesbedarf)
  const kreis = document.createElement("div");
  kreis.className = "karte";
  kreis.style.textAlign = "center";
  const zielText = { muskelaufbau: "Muskelaufbau (+300)", kraft: "Kraft (+200)", abnehmen: "Definition (−400)", ausdauer: "Erhaltung", gesundheit: "Erhaltung" }[profil.ziel] || "Erhaltung";
  kreis.innerHTML = `
    <div class="kalorienKreis">
      <svg viewBox="0 0 200 200">
        <defs>
          <linearGradient id="kalGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#30d158"/>
            <stop offset="100%" stop-color="#0a84ff"/>
          </linearGradient>
        </defs>
        <circle cx="100" cy="100" r="90" class="bg-kreis"/>
        <circle cx="100" cy="100" r="90" class="vor-kreis" style="stroke-dashoffset:0"/>
      </svg>
      <div class="mitte">
        <div class="wert">${ziele.kcal}</div>
        <div class="label">kcal / Tag</div>
        <div class="ziel">${zielText}</div>
      </div>
    </div>
    <p class="hinweis" style="text-align:center;margin-top:8px">Grundumsatz ${ziele.grundumsatz} · Tagesbedarf ${ziele.tdee} kcal</p>
  `;
  inhalt.appendChild(kreis);

  // Makros
  const makros = document.createElement("div");
  makros.className = "makroReihe";
  makros.innerHTML = `
    <div class="makroKarte protein">
      <div class="name">Protein</div>
      <div class="menge">${ziele.proteinG}<small>g</small></div>
      <div class="kcal">${ziele.proteinG * 4} kcal</div>
    </div>
    <div class="makroKarte kh">
      <div class="name">Kohlenhydrate</div>
      <div class="menge">${ziele.khG}<small>g</small></div>
      <div class="kcal">${ziele.khG * 4} kcal</div>
    </div>
    <div class="makroKarte fett">
      <div class="name">Fett</div>
      <div class="menge">${ziele.fettG}<small>g</small></div>
      <div class="kcal">${ziele.fettG * 9} kcal</div>
    </div>
  `;
  inhalt.appendChild(makros);

  // Plan-Generator + Anzeige
  const generator = document.createElement("div");
  generator.className = "karte";
  generator.innerHTML = `
    <h3>Beispiel-Tagesplan</h3>
    ${essenPlan
      ? `<p class="hinweis">Erstellt am ${formatDatum(essenPlan.erstellt)} · ${essenPlan.kcal || ziele.kcal} kcal</p>`
      : `<p class="hinweis">Lass dir vom Coach einen Beispiel-Tagesplan erstellen, der zu deinen Zielen passt.</p>`
    }
    <button class="primaer" id="essenGenerierenBtn">${essenPlan ? "Neuen Plan erstellen" : "Plan vom Coach erstellen"}</button>
    ${essenPlan ? `<button class="textKnopf" id="essenLoeschenBtn" style="margin-top:8px">Plan löschen</button>` : ""}
  `;
  inhalt.appendChild(generator);

  if (essenPlan && essenPlan.mahlzeiten) {
    essenPlan.mahlzeiten.forEach(m => {
      const div = document.createElement("div");
      div.className = "essenTagDiv";
      div.innerHTML = `<h4>${escHtml(m.name)} ${m.kcal ? `· ${m.kcal} kcal` : ""}</h4>
        <div class="essenMahlzeit">
          <b>${escHtml(m.gericht || "")}</b>
          ${m.zutaten ? `<div class="kcal-info">${escHtml(m.zutaten)}</div>` : ""}
          ${m.makros ? `<div class="kcal-info" style="margin-top:4px"><b>P</b> ${m.makros.protein||0}g · <b>KH</b> ${m.makros.kh||0}g · <b>F</b> ${m.makros.fett||0}g</div>` : ""}
        </div>`;
      inhalt.appendChild(div);
    });
  }

  document.getElementById("essenGenerierenBtn").addEventListener("click", () => generiereEssensplan(ziele));
  const loeschBtn = document.getElementById("essenLoeschenBtn");
  if (loeschBtn) loeschBtn.addEventListener("click", () => {
    if (confirm("Essensplan löschen?")) {
      essenPlan = null;
      localStorage.removeItem(SPEICHER_ESSEN);
      zeichneEssen();
    }
  });
}

async function generiereEssensplan(ziele) {
  if (!kiKonfig.apiKey) {
    alert("Erst API-Schlüssel in den Einstellungen eintragen.");
    document.querySelector('#hauptNav button[data-ansicht="ansichtEinstellungen"]').click();
    return;
  }

  zeigeToast("Coach erstellt Plan…");
  const btn = document.getElementById("essenGenerierenBtn");
  if (btn) { btn.disabled = true; btn.textContent = "…"; }

  const prompt = `Erstelle einen Beispiel-Tagesplan für gesunde Ernährung. Zielwerte:
- ${ziele.kcal} kcal
- ${ziele.proteinG}g Protein, ${ziele.khG}g Kohlenhydrate, ${ziele.fettG}g Fett

Person: ${profil.geschlecht === "w" ? "Frau" : profil.geschlecht === "m" ? "Mann" : "Person"}, ${profil.alter} Jahre, ${profil.gewicht}kg, Ziel: ${profil.ziel}.

Gib NUR JSON zurück, keine Erklärung. Format:
{"mahlzeiten":[{"name":"Frühstück","gericht":"...","zutaten":"konkrete Mengen, z.B. 80g Haferflocken, 200ml Milch...","kcal":600,"makros":{"protein":30,"kh":70,"fett":15}}]}

5 Mahlzeiten: Frühstück, Snack 1, Mittag, Snack 2, Abend. Realistische deutsche Lebensmittel, alltagstauglich.`;

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(kiKonfig.modell)}:generateContent?key=${encodeURIComponent(kiKonfig.apiKey)}`;
    const antwort = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: 2048, temperature: 0.6, responseMimeType: "application/json" }
      })
    });
    if (!antwort.ok) throw new Error("HTTP " + antwort.status);
    const daten = await antwort.json();
    const json = daten.candidates?.[0]?.content?.parts?.map(p => p.text).join("") || "";
    let parsed;
    try { parsed = JSON.parse(json); }
    catch {
      const m = json.match(/\{[\s\S]*\}/);
      if (!m) throw new Error("Konnte Plan nicht lesen");
      parsed = JSON.parse(m[0]);
    }
    if (!parsed.mahlzeiten) throw new Error("Plan ist leer");

    essenPlan = {
      erstellt: heuteDatumString(),
      kcal: ziele.kcal,
      ziele: ziele,
      mahlzeiten: parsed.mahlzeiten
    };
    speichern(SPEICHER_ESSEN, essenPlan);
    zeichneEssen();
    zeigeToast("✓ Essensplan erstellt!");
    if (navigator.vibrate) navigator.vibrate([50, 30, 50]);
  } catch (fehler) {
    alert("Plan-Erstellung fehlgeschlagen: " + (fehler.message || fehler));
    if (btn) { btn.disabled = false; btn.textContent = "Erneut versuchen"; }
  }
}

// ============================================================
// Bewegungs-Sensor (Form-Tracking)
// ============================================================
let sensorState = null;

async function starteSensorTracking(uebung, satz) {
  // iOS braucht explizite Permission via DeviceMotionEvent.requestPermission()
  if (typeof DeviceMotionEvent !== "undefined" &&
      typeof DeviceMotionEvent.requestPermission === "function") {
    try {
      const erlaubt = await DeviceMotionEvent.requestPermission();
      if (erlaubt !== "granted") {
        alert("Sensor-Zugriff wurde nicht erlaubt. In iOS-Einstellungen → Safari → Bewegung & Ausrichtung erlauben.");
        return;
      }
    } catch (e) {
      alert("Konnte Sensor nicht starten: " + e.message);
      return;
    }
  }
  if (typeof DeviceMotionEvent === "undefined") {
    alert("Dein Gerät hat keinen Bewegungs-Sensor oder der Browser unterstützt ihn nicht.\n\nNur auf Handys/Tablets verfügbar.");
    return;
  }

  oeffneSensorOverlay(uebung, satz);
}

function oeffneSensorOverlay(uebung, satz) {
  const overlay = document.getElementById("sensorOverlay");
  const box = document.getElementById("sensorBox");
  overlay.classList.remove("versteckt");

  sensorState = {
    uebung, satz,
    laufend: false,
    startZeit: 0,
    samples: [], // {t, mag}
    peaks: [],   // {t, mag}
    lastPeakZeit: 0,
    handler: null,
    intervalId: null,
    canvasCtx: null
  };

  zeichneSensorBereitschaft(box);
}

function zeichneSensorBereitschaft(box) {
  box.innerHTML = `
    <div class="sensorTitel">${escHtml(sensorState.uebung.name || "Übung")}</div>
    <div class="sensorRepZahl">0</div>
    <div class="sensorZeit">Bereit zum Tracken</div>
    <div class="erklaerung">
      <b>So geht's:</b>
      <ul>
        <li>Handy am Körper befestigen oder am Gerät anbringen (z.B. mit Klett, in der Hosen-/Brusttasche, oder Handy auf der Hantelstange/Hantel platzieren)</li>
        <li>„Start" drücken und Übung normal ausführen</li>
        <li>Die App zählt jede Wiederholung automatisch und misst, wie gleichmäßig deine Bewegungen sind</li>
        <li>„Fertig" beendet die Aufnahme und zeigt eine Auswertung</li>
      </ul>
      <b>Tipp:</b> Funktioniert am besten bei Übungen mit klarer Auf-/Ab-Bewegung (Bankdrücken, Kniebeugen, Curls). Bei Übungen mit wenig Bewegung des Geräts (Klimmzüge mit Handy in Hose) das Handy am Körper tragen.
    </div>
    <div class="sensorAktionen">
      <button class="sekundaer" id="sensorAbbruch">Abbrechen</button>
      <button class="primaer" id="sensorStartKnopf">Start</button>
    </div>
  `;
  document.getElementById("sensorAbbruch").addEventListener("click", schliesseSensor);
  document.getElementById("sensorStartKnopf").addEventListener("click", () => {
    starteAufzeichnung();
  });
}

function starteAufzeichnung() {
  sensorState.laufend = true;
  sensorState.startZeit = Date.now();
  sensorState.samples = [];
  sensorState.peaks = [];
  sensorState.lastPeakZeit = 0;

  zeichneSensorAktiv();

  sensorState.handler = (event) => {
    const acc = event.acceleration || event.accelerationIncludingGravity;
    if (!acc) return;
    const x = acc.x || 0, y = acc.y || 0, z = acc.z || 0;
    const mag = Math.sqrt(x * x + y * y + z * z);
    const t = Date.now() - sensorState.startZeit;
    sensorState.samples.push({ t, mag });

    // Peak-Detection (live)
    detectPeak();

    // Begrenzen, damit Speicher nicht explodiert (max 90s @ 60Hz = 5400)
    if (sensorState.samples.length > 6000) sensorState.samples.shift();
  };
  window.addEventListener("devicemotion", sensorState.handler);

  // UI-Update-Loop
  sensorState.intervalId = setInterval(updateSensorUI, 100);
}

function detectPeak() {
  const N = sensorState.samples.length;
  if (N < 5) return;
  // Smooth über letzte 5 Samples
  const fenster = sensorState.samples.slice(-5);
  const avg = fenster.reduce((s, p) => s + p.mag, 0) / fenster.length;
  const aktuell = sensorState.samples[N - 1];
  // Schwellwert: Bewegung deutlich (mind. 4 m/s² entlang einer Achse, ohne Gravitation)
  // Bei accelerationIncludingGravity ist die Baseline ~9.8, daher anders
  const useIncluding = !sensorState.samples[0].usedClean;
  const schwellwert = 4.5;
  // Letzte 3 vor dem peak prüfen
  if (N >= 7) {
    const fmid = sensorState.samples[N - 4].mag;
    const fbefore = sensorState.samples[N - 6].mag;
    const fafter = sensorState.samples[N - 1].mag;
    if (fmid > fbefore && fmid > fafter && fmid > schwellwert) {
      const tPeak = sensorState.samples[N - 4].t;
      // Mindestabstand 500ms zwischen Peaks
      if (tPeak - sensorState.lastPeakZeit > 500) {
        sensorState.peaks.push({ t: tPeak, mag: fmid });
        sensorState.lastPeakZeit = tPeak;
        if (navigator.vibrate) navigator.vibrate(20);
      }
    }
  }
}

function updateSensorUI() {
  const repZahl = document.getElementById("sensorRepZahlEl");
  const zeit = document.getElementById("sensorZeitEl");
  const canvas = document.getElementById("sensorCanvas");
  if (!repZahl || !sensorState) return;
  repZahl.textContent = String(sensorState.peaks.length);
  const dauer = (Date.now() - sensorState.startZeit) / 1000;
  zeit.textContent = `${dauer.toFixed(1)}s`;
  if (canvas) zeichneSensorGraph(canvas);
}

function zeichneSensorAktiv() {
  const box = document.getElementById("sensorBox");
  box.innerHTML = `
    <div class="sensorTitel">${escHtml(sensorState.uebung.name || "Übung")} • Live</div>
    <div class="sensorRepZahl" id="sensorRepZahlEl">0</div>
    <div class="sensorZeit" id="sensorZeitEl">0.0s</div>
    <div class="sensorBalken"><canvas id="sensorCanvas" width="320" height="80"></canvas></div>
    <div class="sensorAktionen">
      <button class="sekundaer" id="sensorAbbruch">Abbrechen</button>
      <button class="primaer" id="sensorStop">Fertig</button>
    </div>
  `;
  document.getElementById("sensorAbbruch").addEventListener("click", () => {
    stoppeAufzeichnung();
    schliesseSensor();
  });
  document.getElementById("sensorStop").addEventListener("click", () => {
    stoppeAufzeichnung();
    zeigeSensorAuswertung();
  });
}

function zeichneSensorGraph(canvas) {
  const ctx = canvas.getContext("2d");
  const w = canvas.width, h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  const samples = sensorState.samples;
  if (samples.length < 2) return;
  // Letzte 6 Sekunden anzeigen
  const tNow = samples[samples.length - 1].t;
  const tStart = Math.max(0, tNow - 6000);
  const sichtbar = samples.filter(s => s.t >= tStart);
  if (sichtbar.length < 2) return;
  let maxMag = 0;
  sichtbar.forEach(s => { if (s.mag > maxMag) maxMag = s.mag; });
  if (maxMag < 5) maxMag = 5;
  ctx.strokeStyle = "#bf5af2";
  ctx.lineWidth = 2;
  ctx.beginPath();
  sichtbar.forEach((s, i) => {
    const x = ((s.t - tStart) / (tNow - tStart || 1)) * w;
    const y = h - (s.mag / maxMag) * h * 0.9 - 4;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
  // Peaks markieren
  ctx.fillStyle = "#0a84ff";
  sensorState.peaks.forEach(p => {
    if (p.t < tStart) return;
    const x = ((p.t - tStart) / (tNow - tStart || 1)) * w;
    ctx.beginPath();
    ctx.arc(x, 8, 4, 0, Math.PI * 2);
    ctx.fill();
  });
}

function stoppeAufzeichnung() {
  if (sensorState.handler) {
    window.removeEventListener("devicemotion", sensorState.handler);
    sensorState.handler = null;
  }
  if (sensorState.intervalId) {
    clearInterval(sensorState.intervalId);
    sensorState.intervalId = null;
  }
  sensorState.laufend = false;
}

function zeigeSensorAuswertung() {
  const peaks = sensorState.peaks;
  const reps = peaks.length;
  const dauer = sensorState.samples.length > 0
    ? sensorState.samples[sensorState.samples.length - 1].t / 1000
    : 0;
  const repDauern = [];
  for (let i = 1; i < peaks.length; i++) {
    repDauern.push((peaks[i].t - peaks[i - 1].t) / 1000);
  }
  const meanDauer = repDauern.length ? repDauern.reduce((a, b) => a + b, 0) / repDauern.length : 0;
  const stdDauer = repDauern.length
    ? Math.sqrt(repDauern.reduce((s, d) => s + (d - meanDauer) ** 2, 0) / repDauern.length)
    : 0;
  const peakHoehen = peaks.map(p => p.mag);
  const meanHoehe = peakHoehen.length ? peakHoehen.reduce((a, b) => a + b, 0) / peakHoehen.length : 0;
  const stdHoehe = peakHoehen.length
    ? Math.sqrt(peakHoehen.reduce((s, m) => s + (m - meanHoehe) ** 2, 0) / peakHoehen.length)
    : 0;
  const cvDauer = meanDauer > 0 ? stdDauer / meanDauer : 0;
  const cvHoehe = meanHoehe > 0 ? stdHoehe / meanHoehe : 0;
  // Form-Score: 100 wenn perfekt gleichmäßig, fällt mit Variation
  const score = Math.max(0, Math.min(100, Math.round(100 - cvDauer * 120 - cvHoehe * 60)));

  let bewertung;
  if (reps < 2) {
    bewertung = "Zu wenige Wiederholungen erkannt. Halte das Handy fester am Gewicht oder bewege es mit größerer Auslenkung.";
  } else if (score >= 85) {
    bewertung = "🟢 Sehr saubere Form – die Wiederholungen sind sehr gleichmäßig.";
  } else if (score >= 70) {
    bewertung = "🟡 Solide Form. Achte auf gleichmäßiges Tempo bei jeder Wiederholung.";
  } else if (score >= 50) {
    bewertung = "🟠 Schwankende Ausführung. Letzte Reps wurden langsamer/schneller – konzentrier dich auf konstantes Tempo.";
  } else {
    bewertung = "🔴 Sehr ungleichmäßig. Wahrscheinlich Ermüdung am Ende – ggf. weniger Reps oder leichteres Gewicht.";
  }

  const box = document.getElementById("sensorBox");
  box.innerHTML = `
    <div class="sensorTitel">Auswertung</div>
    <div class="sensorRepZahl">${reps}</div>
    <div class="sensorZeit">${dauer.toFixed(1)}s gesamt</div>
    <div class="sensorBalken"><canvas id="sensorCanvasFinal" width="320" height="80"></canvas></div>
    <div class="sensorStatsReihe">
      <div class="sensorStat"><div class="w">${meanDauer.toFixed(2)}s</div><div class="l">∅ pro Rep</div></div>
      <div class="sensorStat"><div class="w">${score}</div><div class="l">Form-Score</div></div>
      <div class="sensorStat"><div class="w">${stdDauer.toFixed(2)}s</div><div class="l">Streuung</div></div>
    </div>
    <div class="sensorBewertung">${bewertung}</div>
    <button class="erklaerungToggle" id="sensorWasIstDas">ℹ️ Was bedeuten diese Werte?</button>
    <div id="sensorErklaerungBox"></div>
    <div class="sensorAktionen">
      <button class="sekundaer" id="sensorVerwerfen">Verwerfen</button>
      <button class="primaer" id="sensorUebernehmen">${reps} Reps übernehmen</button>
    </div>
  `;
  let erklaerungOffen = false;
  document.getElementById("sensorWasIstDas").addEventListener("click", () => {
    const box = document.getElementById("sensorErklaerungBox");
    erklaerungOffen = !erklaerungOffen;
    box.innerHTML = erklaerungOffen ? `
      <div class="erklaerung">
        <b>∅ pro Rep</b>: Durchschnittliche Sekunden für eine Wiederholung. Kontrollierte Reps liegen bei 2–4s; deutlich darunter heißt zu schnell, deutlich darüber kann auf Probleme oder absichtliches Slow-Reps hindeuten.<br><br>
        <b>Form-Score (0–100)</b>: Wie gleichmäßig deine Reps waren. Hoch = jeder Rep gleich lang und gleich kraftvoll. Fällt der Score gegen Ende, ist das oft Ermüdung.<br><br>
        <b>Streuung</b>: Wie stark die Rep-Dauer schwankt. Niedrige Werte (unter 0.3s) sind sehr sauber.<br><br>
        <b>Lila Linie</b> zeigt die Bewegungs-Stärke über die Zeit. Die <b>grünen Punkte</b> sind die erkannten Wiederholungen.
      </div>
    ` : "";
  });
  // Final-Graph: ganze Aufnahme
  const cv = document.getElementById("sensorCanvasFinal");
  if (cv) zeichneFinalGraph(cv);

  document.getElementById("sensorVerwerfen").addEventListener("click", schliesseSensor);
  document.getElementById("sensorUebernehmen").addEventListener("click", () => {
    sensorState.satz.reps = String(reps);
    sensorState.satz.fertig = true;
    if (!sensorState.satz.gewicht) {
      sensorState.satz.gewicht = String(sensorState.uebung.zielGewicht || 0);
    }
    speichern(SPEICHER_HEUTE, heuteSession);
    schliesseSensor();
    zeichneHeute();
    zeigeToast(`✓ ${reps} Reps übernommen (Score ${score})`);
    // Pause starten
    oeffneTimer(sensorState?.uebung?.pauseSek || 90);
    starteTimer();
  });
}

function zeichneFinalGraph(canvas) {
  const ctx = canvas.getContext("2d");
  const w = canvas.width, h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  const samples = sensorState.samples;
  if (samples.length < 2) return;
  const tEnd = samples[samples.length - 1].t || 1;
  let maxMag = 0;
  samples.forEach(s => { if (s.mag > maxMag) maxMag = s.mag; });
  if (maxMag < 5) maxMag = 5;
  // Verlaufsfarbe
  const grad = ctx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, "#bf5af2");
  grad.addColorStop(1, "#0a84ff");
  ctx.strokeStyle = grad;
  ctx.lineWidth = 2;
  ctx.beginPath();
  samples.forEach((s, i) => {
    const x = (s.t / tEnd) * w;
    const y = h - (s.mag / maxMag) * h * 0.9 - 4;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
  // Peaks
  ctx.fillStyle = "#30d158";
  sensorState.peaks.forEach(p => {
    const x = (p.t / tEnd) * w;
    ctx.beginPath();
    ctx.arc(x, 8, 5, 0, Math.PI * 2);
    ctx.fill();
  });
}

function schliesseSensor() {
  if (sensorState && sensorState.laufend) stoppeAufzeichnung();
  document.getElementById("sensorOverlay").classList.add("versteckt");
  sensorState = null;
}

// ============================================================
// KI-Coach
// ============================================================
function zeichneCoach() {
  const inhalt = document.getElementById("coachInhalt");
  inhalt.innerHTML = "";

  if (!kiKonfig.apiKey) {
    inhalt.innerHTML = `
      <div class="kiInfo">
        <div class="icon">💬</div>
        <p><b>Dein persönlicher Trainings-Coach</b></p>
        <p>Stelle Fragen zu Übungen, Pausen, Ernährung oder lass dir einen Trainingsplan vorschlagen.</p>
        <p style="margin-top:16px">Hol dir einen <b>kostenlosen</b> API-Schlüssel auf <b>aistudio.google.com/apikey</b> und trage ihn unter „Mehr → KI-Coach" ein.</p>
        <button class="primaer" id="zuEinstBtn" style="margin-top:20px">Zu den Einstellungen</button>
      </div>`;
    document.getElementById("zuEinstBtn").addEventListener("click", () => {
      document.querySelector('#hauptNav button[data-ansicht="ansichtEinstellungen"]').click();
    });
    return;
  }

  const wrap = document.createElement("div");
  wrap.className = "chatContainer";
  wrap.innerHTML = `
    <div class="chatVerlauf" id="chatVerlaufDiv"></div>
    <div class="kiVorschlaege" id="kiVorschlaege"></div>
    <div class="chatEingabe">
      <button class="chatFotoKnopf" id="chatFotoKnopf" title="Foto für Form-Check">📷</button>
      <input type="file" id="chatFotoDatei" accept="image/*" capture="environment" hidden>
      <textarea id="chatEingabe" placeholder="Frage deinen Coach…" rows="1"></textarea>
      <button id="chatSendenBtn" title="Senden">↑</button>
    </div>
  `;
  inhalt.appendChild(wrap);

  const chatDiv = document.getElementById("chatVerlaufDiv");
  zeichneChatVerlauf(chatDiv);

  // Vorschläge nur wenn leer
  const vorBox = document.getElementById("kiVorschlaege");
  if (chatVerlauf.length === 0) {
    const vorschlaege = [
      "Plan für 3× pro Woche?",
      "Tipps für saubere Bankdrücken-Form",
      "Wie viel Pause zwischen Sätzen?",
      "Analysiere meinen Verlauf"
    ];
    vorschlaege.forEach(v => {
      const b = document.createElement("button");
      b.textContent = v;
      b.addEventListener("click", () => {
        document.getElementById("chatEingabe").value = v;
        sendeChatNachricht();
      });
      vorBox.appendChild(b);
    });
  } else {
    const b = document.createElement("button");
    b.textContent = "🗑️ Verlauf löschen";
    b.addEventListener("click", () => {
      if (confirm("Chat-Verlauf löschen?")) {
        chatVerlauf = [];
        speichern(SPEICHER_CHAT, chatVerlauf);
        zeichneCoach();
      }
    });
    vorBox.appendChild(b);
  }

  const eingabe = document.getElementById("chatEingabe");
  const sendBtn = document.getElementById("chatSendenBtn");
  const fotoBtn = document.getElementById("chatFotoKnopf");
  const fotoInp = document.getElementById("chatFotoDatei");

  eingabe.addEventListener("input", () => {
    eingabe.style.height = "auto";
    eingabe.style.height = Math.min(eingabe.scrollHeight, 120) + "px";
  });
  eingabe.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendeChatNachricht();
    }
  });
  sendBtn.addEventListener("click", () => sendeChatNachricht());

  fotoBtn.addEventListener("click", () => fotoInp.click());
  fotoInp.addEventListener("change", async () => {
    const datei = fotoInp.files[0];
    if (!datei) return;
    const dataUrl = await dateiZuDataURL(datei, 1024);
    fotoInp.value = "";
    const frage = eingabe.value.trim() || "Bewerte bitte meine Übungs-Form auf diesem Bild. Worauf sollte ich achten?";
    eingabe.value = "";
    sendeChatNachricht({ text: frage, bild: dataUrl });
  });
}

function dateiZuDataURL(datei, maxKante = 1024) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        const skala = Math.min(1, maxKante / Math.max(width, height));
        const cw = Math.round(width * skala);
        const ch = Math.round(height * skala);
        const cv = document.createElement("canvas");
        cv.width = cw; cv.height = ch;
        cv.getContext("2d").drawImage(img, 0, 0, cw, ch);
        resolve(cv.toDataURL("image/jpeg", 0.85));
      };
      img.onerror = reject;
      img.src = r.result;
    };
    r.onerror = reject;
    r.readAsDataURL(datei);
  });
}

function zeichneChatVerlauf(chatDiv) {
  chatDiv.innerHTML = "";
  chatVerlauf.forEach((n, idx) => {
    const div = document.createElement("div");
    div.className = "chatNachricht " + n.rolle;
    const blase = document.createElement("div");
    blase.className = "chatBlase";
    if (n.bild) {
      const img = document.createElement("img");
      img.src = n.bild;
      blase.appendChild(img);
      if (n.text) {
        const txt = document.createElement("div");
        txt.style.marginTop = "8px";
        if (n.rolle === "ki") txt.innerHTML = renderMarkdown(n.text);
        else txt.textContent = n.text;
        blase.appendChild(txt);
      }
    } else {
      if (n.rolle === "ki") blase.innerHTML = renderMarkdown(n.text);
      else blase.textContent = n.text;
    }
    div.appendChild(blase);
    // Plan-Übernehmen-Knopf bei KI-Antworten die wie ein Plan aussehen
    if (n.rolle === "ki" && enthaeltPlanVorschlag(n.text)) {
      const ueb = document.createElement("button");
      ueb.className = "planUebernehmenBtn";
      ueb.textContent = "📋 In meinen Plan übernehmen";
      ueb.addEventListener("click", () => uebernehmePlan(n.text));
      div.appendChild(ueb);
    }
    chatDiv.appendChild(div);
  });
  chatDiv.scrollTop = chatDiv.scrollHeight;
}

// Einfacher Markdown→HTML-Renderer (sicher, keine externen Libs)
function renderMarkdown(text) {
  if (!text) return "";
  const escaped = escHtml(text);
  const zeilen = escaped.split("\n");
  let html = "";
  let inListe = false;
  let absatz = [];
  const absatzAbschluss = () => {
    if (absatz.length) {
      html += "<p>" + absatz.join("<br>") + "</p>";
      absatz = [];
    }
  };
  zeilen.forEach(z => {
    const zeile = z.replace(/^\s+|\s+$/g, "");
    const listMatch = zeile.match(/^(?:[-*•]|\d+[.\)])\s+(.*)$/);
    if (listMatch) {
      absatzAbschluss();
      if (!inListe) { html += "<ul>"; inListe = true; }
      html += "<li>" + inlineMarkdown(listMatch[1]) + "</li>";
    } else if (zeile === "") {
      if (inListe) { html += "</ul>"; inListe = false; }
      absatzAbschluss();
    } else {
      if (inListe) { html += "</ul>"; inListe = false; }
      absatz.push(inlineMarkdown(zeile));
    }
  });
  if (inListe) html += "</ul>";
  absatzAbschluss();
  return html;
}

function inlineMarkdown(s) {
  return s
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, "<em>$1</em>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
}

function enthaeltPlanVorschlag(text) {
  if (!text) return false;
  const t = text.toLowerCase();
  // Heuristik: erwähnt mehrere Tage UND Übungen UND Sätze/Reps
  const tageBegriff = /(montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|tag\s*\d|tag\s*[a-c]|push|pull|beine|oberkörper|ganzkörper|oberkoerper|ganzkoerper)/i;
  const uebungenBegriff = /(bankdrücken|bankdruecken|squat|kniebeugen|kreuzheben|deadlift|klimmzug|rudern|drücken|druecken|curl|liegestütz|liegestuetz)/i;
  const setRepBegriff = /(\d+\s*[x×]\s*\d+|\bsätze\b|\bsaetze\b|\breps\b|wiederholungen)/i;
  return tageBegriff.test(t) && uebungenBegriff.test(t) && setRepBegriff.test(t);
}

async function uebernehmePlan(planText) {
  if (!confirm("Den vom Coach vorgeschlagenen Plan übernehmen?\n\nDein bestehender Plan wird ergänzt (nicht überschrieben).")) return;

  zeigeToast("KI strukturiert den Plan…");

  const wandlungsPrompt = `Wandle den folgenden Trainingsplan-Text in striktes JSON um. Gib NUR JSON zurück, ohne Markdown-Codeblock, ohne Erklärung.

Format:
{"tage":[{"name":"...","wochentage":[1,3,5],"uebungen":[{"name":"...","saetze":3,"zielReps":10,"zielGewicht":0,"pauseSek":90}]}]}

wochentage: 0=So, 1=Mo, 2=Di, 3=Mi, 4=Do, 5=Fr, 6=Sa
zielGewicht in kg (0 wenn unklar/Eigengewicht)
pauseSek typisch 60-180

Plan-Text:
"""
${planText}
"""`;

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(kiKonfig.modell)}:generateContent?key=${encodeURIComponent(kiKonfig.apiKey)}`;
    const antwort = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: wandlungsPrompt }] }],
        generationConfig: { maxOutputTokens: 2048, temperature: 0.1, responseMimeType: "application/json" }
      })
    });
    if (!antwort.ok) throw new Error("HTTP " + antwort.status);
    const daten = await antwort.json();
    const json = daten.candidates?.[0]?.content?.parts?.map(p => p.text).join("") || "";
    let parsed;
    try {
      parsed = JSON.parse(json);
    } catch {
      // Fallback: JSON aus Text extrahieren
      const m = json.match(/\{[\s\S]*\}/);
      if (!m) throw new Error("Konnte Plan nicht strukturieren");
      parsed = JSON.parse(m[0]);
    }
    if (!parsed.tage || !Array.isArray(parsed.tage)) throw new Error("Plan ist leer");

    parsed.tage.forEach(t => {
      plan.tage.push({
        id: neueId(),
        name: t.name || "Training",
        wochentage: Array.isArray(t.wochentage) ? t.wochentage.filter(n => Number.isInteger(n) && n >= 0 && n <= 6) : [],
        uebungen: (t.uebungen || []).map(u => ({
          id: neueId(),
          name: u.name || "Übung",
          saetze: Math.max(1, Math.min(20, parseInt(u.saetze) || 3)),
          zielReps: Math.max(1, Math.min(100, parseInt(u.zielReps) || 10)),
          zielGewicht: Math.max(0, parseFloat(u.zielGewicht) || 0),
          pauseSek: Math.max(15, Math.min(600, parseInt(u.pauseSek) || 90))
        }))
      });
    });
    speichern(SPEICHER_PLAN, plan);
    zeigeToast(`✓ ${parsed.tage.length} Tag${parsed.tage.length === 1 ? "" : "e"} hinzugefügt!`);
    if (navigator.vibrate) navigator.vibrate([50, 30, 50]);
  } catch (fehler) {
    alert("Plan-Übernahme fehlgeschlagen: " + (fehler.message || fehler));
  }
}

async function sendeChatNachricht(extra) {
  const eingabe = document.getElementById("chatEingabe");
  const sendBtn = document.getElementById("chatSendenBtn");
  const chatDiv = document.getElementById("chatVerlaufDiv");
  const text = (extra && extra.text) || eingabe.value.trim();
  const bild = extra && extra.bild;
  if (!text && !bild) return;
  if (!kiKonfig.apiKey) {
    alert("Erst API-Schlüssel in den Einstellungen eintragen.");
    return;
  }

  chatVerlauf.push({ rolle: "user", text, bild: bild || null });
  speichern(SPEICHER_CHAT, chatVerlauf);
  if (!extra) {
    eingabe.value = "";
    eingabe.style.height = "auto";
  }
  zeichneChatVerlauf(chatDiv);

  const vorBox = document.getElementById("kiVorschlaege");
  if (vorBox) vorBox.innerHTML = "";

  // Streaming-Blase vorbereiten
  const antwortDiv = document.createElement("div");
  antwortDiv.className = "chatNachricht ki";
  const blase = document.createElement("div");
  blase.className = "chatBlase lade";
  blase.innerHTML = `<span></span><span></span><span></span>`;
  antwortDiv.appendChild(blase);
  chatDiv.appendChild(antwortDiv);
  chatDiv.scrollTop = chatDiv.scrollHeight;
  sendBtn.disabled = true;

  let gesammelter = "";
  try {
    await streameKiAntwort(chatVerlauf, (stueck) => {
      if (gesammelter === "") {
        blase.classList.remove("lade");
        blase.innerHTML = "";
      }
      gesammelter += stueck;
      blase.textContent = gesammelter;
      chatDiv.scrollTop = chatDiv.scrollHeight;
    });
    if (gesammelter === "") {
      blase.classList.remove("lade");
      blase.textContent = "(leere Antwort)";
    }
    chatVerlauf.push({ rolle: "ki", text: gesammelter || "(leere Antwort)" });
    speichern(SPEICHER_CHAT, chatVerlauf);
  } catch (fehler) {
    blase.classList.remove("lade");
    blase.style.background = "rgba(255,69,58,0.15)";
    blase.style.color = "#ff6961";
    blase.textContent = "⚠️ Fehler: " + (fehler.message || String(fehler));
    chatDiv.scrollTop = chatDiv.scrollHeight;
  } finally {
    sendBtn.disabled = false;
  }
}

function bauSystemPrompt() {
  const planText = plan.tage.length === 0
    ? "Noch kein Trainingsplan angelegt."
    : plan.tage.map(t =>
        `- ${t.name || "(unbenannt)"} an ${t.wochentage.map(w => WOCHENTAGE_LANG[w]).join(", ") || "keinem Tag"}: ` +
        (t.uebungen.map(u => `${u.name || "?"} ${u.saetze}×${u.zielReps}@${u.zielGewicht}kg`).join(", ") || "(keine Übungen)")
      ).join("\n");

  const letzteTrainings = verlauf.slice(0, 5).map(e =>
    `- ${e.datum} ${e.tagName}: ` + (e.uebungen || []).map(u =>
      `${u.name} ${(u.saetze || []).map(s => `${s.reps}×${s.gewicht}kg`).join("/")}`
    ).join("; ")
  ).join("\n");

  const heute = new Date();
  const datumLang = `${WOCHENTAGE_LANG[heute.getDay()]}, ${heute.getDate()}.${heute.getMonth()+1}.${heute.getFullYear()}`;
  const stats = berechneStats();

  const profilTeile = [];
  if (profil.geschlecht) profilTeile.push({ m: "männlich", w: "weiblich", d: "divers" }[profil.geschlecht] || "");
  if (profil.alter) profilTeile.push(`${profil.alter} Jahre`);
  if (profil.groesse) profilTeile.push(`${profil.groesse} cm`);
  if (profil.gewicht) profilTeile.push(`${profil.gewicht} kg`);
  if (profil.erfahrung) profilTeile.push(`Erfahrung: ${profil.erfahrung}`);
  if (profil.aktivitaet) profilTeile.push(`Aktivität: ${profil.aktivitaet}`);
  if (profil.ziel) profilTeile.push(`Ziel: ${profil.ziel}`);
  const profilZeile = profilTeile.filter(Boolean).length ? profilTeile.filter(Boolean).join(", ") : "(keine Angaben)";

  const studioName = profil.studio === "Anderes" ? (profil.studioCustom || "unbekannt") : (profil.studio || "");
  const studioZeile = studioName ? `Studio: ${studioName} – schlage NUR Übungen vor, die typischerweise in diesem Studio verfügbar sind. Keine Übungen mit Geräten, die dort nicht stehen.` : "";

  return `Du bist Personal-Trainer im SMS-Stil. Sprich Deutsch, duze${profil.name ? ` ${profil.name}` : ""}.

REGELN:
• Antworten MAXIMAL 35 Wörter, lieber 15-25.
• Keine Floskeln ("Gerne!", "Klar!", "Natürlich"). Direkt zur Sache.
• Keine Erklärungs-Einleitungen ("Hier ist...", "Folgendes...").
• Maximal 3 Stichpunkte mit •, sonst Fließtext.
• Bei Plan-Anfragen: Format "Mo: Push (Bench 4×8 @ 60kg, ...)" – kompakt.
• Bei Bild: 1-3 Verbesserungspunkte zur Form, KEIN Lob-Geschwafel.

Kontext:
Heute: ${datumLang}
Profil: ${profilZeile}
${studioZeile}
Stats: ${stats.trainingsGesamt} Trainings gesamt, ${stats.trainingsDieseWoche} diese Woche, Streak ${stats.streak}.
Plan:
${planText}
Letzte Trainings:
${letzteTrainings || "(noch keine)"}`;
}

async function streameKiAntwort(chatNachrichten, onChunk) {
  const systemText = bauSystemPrompt();

  const contents = await Promise.all(chatNachrichten.map(async n => {
    const teile = [];
    if (n.bild) {
      const m = n.bild.match(/^data:(image\/[^;]+);base64,(.*)$/);
      if (m) teile.push({ inlineData: { mimeType: m[1], data: m[2] } });
    }
    if (n.text) teile.push({ text: n.text });
    return {
      role: n.rolle === "user" ? "user" : "model",
      parts: teile.length ? teile : [{ text: "" }]
    };
  }));

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(kiKonfig.modell)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(kiKonfig.apiKey)}`;

  const antwort = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemText }] },
      contents: contents,
      generationConfig: { maxOutputTokens: 350, temperature: 0.7 }
    })
  });

  if (!antwort.ok) {
    const fehlerText = await antwort.text();
    let msg = `HTTP ${antwort.status}`;
    try {
      const j = JSON.parse(fehlerText);
      if (j.error?.message) msg = j.error.message;
    } catch {}
    throw new Error(msg);
  }

  if (!antwort.body || !antwort.body.getReader) {
    // Fallback: kein Streaming-Support → Antwort ganz auswerten
    const ganzText = await antwort.text();
    extrahiereSSE(ganzText, onChunk);
    return;
  }

  const reader = antwort.body.getReader();
  const decoder = new TextDecoder();
  let puffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    puffer += decoder.decode(value, { stream: true });
    const zeilen = puffer.split("\n");
    puffer = zeilen.pop();
    for (const zeile of zeilen) {
      verarbeiteSSEzeile(zeile, onChunk);
    }
  }
  if (puffer) verarbeiteSSEzeile(puffer, onChunk);
}

function verarbeiteSSEzeile(zeile, onChunk) {
  const t = zeile.trim();
  if (!t.startsWith("data:")) return;
  const json = t.slice(5).trim();
  if (!json || json === "[DONE]") return;
  try {
    const obj = JSON.parse(json);
    const text = obj.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || "";
    if (text) onChunk(text);
    if (obj.promptFeedback?.blockReason) {
      throw new Error("Anfrage blockiert: " + obj.promptFeedback.blockReason);
    }
  } catch (e) {
    // unvollständige JSON-Zeile ignorieren
  }
}

function extrahiereSSE(ganzText, onChunk) {
  ganzText.split("\n").forEach(z => verarbeiteSSEzeile(z, onChunk));
}

// ============================================================
// Hilfsfunktionen
// ============================================================
function escHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// ============================================================
// Service Worker
// ============================================================
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  });
}

// ============================================================
// Init
// ============================================================
aktualisiereDatum();
aktualisiereKopf();
aktualisiereBenachrichtigungsStatus();
zeichneHeute();
planeErinnerung();
setInterval(aktualisiereDatum, 60000);

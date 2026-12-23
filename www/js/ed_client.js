/**
 * DirecteZero Mobile — Клиент API ÉcoleDirecte (точный порт core/ed_client.py)
 */

const EDClient = (() => {
  const BASE_URL = "https://api.ecoledirecte.com/v3";
  const ORIGIN = "https://www.ecoledirecte.com";
  const DEFAULT_API_VER = "4.96.3";
  const USER_AGENT =
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

  const DS_KEYWORDS = [
    "devoir surveille", "devoir surveillé", "ds ", "ds:", "d.s.",
    "controle", "contrôle", "evaluation", "évaluation", "interrogation",
    "interro", "bilan", "bac blanc", "brevet blanc", "epreuve", "épreuve",
    "test ", "partiel", "dst"
  ];

  // Состояние текущей сессии (аналог полей self._gtk_value, self.x_token, self._2fa_token в EDClient)
  let gtkValue = "";
  let twoFaToken = "";
  let cookieJar = {};

  function getApiVersion() {
    return Storage.getSettings().apiVersion || DEFAULT_API_VER;
  }

  function setApiVersion(ver) {
    const cleaned = String(ver || "").trim();
    if (!cleaned) return;
    Storage.updateSettings({ apiVersion: cleaned });
  }

  function encodeEdPassword(password) {
    // Аналог urllib.parse.quote(password, safe="!*'()")
    return encodeURIComponent(password).replace(
      /[!'()*]/g,
      c => "%" + c.charCodeAt(0).toString(16).toUpperCase()
    );
  }

  function decodeBase64Utf8(b64) {
    if (!b64) return "";
    try {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder("utf-8").decode(bytes);
    } catch {
      try {
        return atob(b64);
      } catch {
        return b64;
      }
    }
  }

  function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  async function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const res = String(reader.result || "");
        const idx = res.indexOf(",");
        resolve(idx >= 0 ? res.slice(idx + 1) : res);
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  function stripHtml(html) {
    if (!html) return "";
    const div = document.createElement("div");
    div.innerHTML = html;
    return (div.textContent || div.innerText || "").replace(/\s+\n/g, "\n").trim();
  }

  function normalizeText(str) {
    return String(str || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim();
  }

  function isDsTask(title = "", content = "", isInterroFlag = false) {
    if (isInterroFlag) return true;
    const combined = normalizeText(`${title} ${content}`);
    return DS_KEYWORDS.some(kw => combined.includes(kw));
  }

  function getHeaderCaseInsensitive(headersObj, targetName) {
    if (!headersObj) return "";
    const target = targetName.toLowerCase();
    for (const [k, v] of Object.entries(headersObj)) {
      if (k.toLowerCase() === target) {
        return Array.isArray(v) ? String(v[0] || "") : String(v || "");
      }
    }
    return "";
  }

  function mergeCookies(respHeaders) {
    if (!respHeaders) return;
    for (const [k, v] of Object.entries(respHeaders)) {
      if (k.toLowerCase() !== "set-cookie") continue;
      const items = Array.isArray(v) ? v : String(v).split(/,(?=\s*[a-zA-Z0-9_-]+=)/);
      for (const raw of items) {
        const pair = String(raw).split(";")[0].trim();
        const eqIdx = pair.indexOf("=");
        if (eqIdx > 0) {
          const name = pair.slice(0, eqIdx).trim();
          const val = pair.slice(eqIdx + 1).trim();
          if (name && val && val.toLowerCase() !== "deleted") {
            cookieJar[name] = val;
          }
        }
      }
    }
  }

  function buildCookieHeader() {
    const entries = Object.entries(cookieJar);
    return entries.length ? entries.map(([k, v]) => `${k}=${v}`).join("; ") : "";
  }

  function baseHeaders() {
    const h = {
      "User-Agent": USER_AGENT,
      "Accept": "application/json, text/plain, */*",
      "Accept-Language": "fr-FR,fr;q=0.9,en;q=0.8",
      "Origin": ORIGIN,
      "Referer": ORIGIN + "/",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8"
    };
    const cookieStr = buildCookieHeader();
    if (cookieStr) h["Cookie"] = cookieStr;
    return h;
  }

  async function rawRequest({ url, method = "POST", headers = {}, body = null, responseType = "json" }) {
    const capHttp = window.Capacitor?.Plugins?.CapacitorHttp;

    if (capHttp) {
      const options = {
        url,
        method,
        headers,
        responseType: responseType === "blob" ? "blob" : "text"
      };
      if (body !== null) {
        options.data = body;
      }
      const res = await capHttp.request(options);
      mergeCookies(res.headers);

      let parsedData = res.data;
      if (responseType === "json" && typeof res.data === "string") {
        try {
          parsedData = JSON.parse(res.data);
        } catch {
          parsedData = { code: res.status, message: res.data };
        }
      }
      return {
        status: res.status,
        headers: res.headers || {},
        data: parsedData
      };
    }

    const fetchOpts = {
      method,
      headers,
      credentials: "include"
    };
    if (body !== null) fetchOpts.body = body;

    const resp = await fetch(url, fetchOpts);
    const respHeaders = {};
    resp.headers.forEach((v, k) => {
      respHeaders[k.toLowerCase()] = v;
    });
    mergeCookies(respHeaders);

    if (responseType === "blob") {
      return { status: resp.status, headers: respHeaders, data: await resp.blob() };
    }

    const text = await resp.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = { code: resp.status, message: text };
    }
    return { status: resp.status, headers: respHeaders, data: json };
  }

  /**
   * Аналог _init_gtk() из ed_client.py
   */
  async function initGtk() {
    cookieJar = {};
    gtkValue = "";
    const url = `${BASE_URL}/login.awp?gtk=1&v=${getApiVersion()}`;
    const res = await rawRequest({
      url,
      method: "GET",
      headers: baseHeaders()
    });
    gtkValue = cookieJar["GTK"] || getHeaderCaseInsensitive(res.headers, "x-gtk") || "";
    if (!gtkValue && res.data && typeof res.data === "object") {
      gtkValue = res.data.gtk || res.data.GTK || res.data.token || "";
    }
    if (gtkValue && !cookieJar["GTK"]) {
      cookieJar["GTK"] = gtkValue;
    }
  }

  /**
   * Аналог _post() из ed_client.py
   */
  async function edPost(path, payloadObj = {}, paramsObj = {}, auth = true) {
    const isLogin = path === "/login.awp";
    if (isLogin && !gtkValue) {
      await initGtk();
    }

    const session = Storage.getSession() || {};
    const headers = baseHeaders();

    if (isLogin && gtkValue) {
      headers["X-Gtk"] = gtkValue;
    }
    if (auth && session.token) {
      headers["X-Token"] = session.token;
    }
    if (twoFaToken) {
      headers["2fa-token"] = twoFaToken;
    }

    const queryParams = new URLSearchParams({ v: getApiVersion(), ...paramsObj });
    const sep = path.includes("?") ? "&" : "?";
    const url = `${BASE_URL}${path}${sep}${queryParams.toString()}`;
    const body = "data=" + JSON.stringify(payloadObj || {});

    const res = await rawRequest({ url, method: "POST", headers, body });
    const data = res.data || {};

    // Обновляем x-token и 2fa-token из заголовков ответа, как в _post()
    const newToken = getHeaderCaseInsensitive(res.headers, "x-token");
    if (newToken) {
      Storage.setSession({ ...(Storage.getSession() || {}), token: newToken });
    }
    const new2fa = getHeaderCaseInsensitive(res.headers, "2fa-token");
    if (new2fa) {
      twoFaToken = new2fa;
    }

    return { body: data, headers: res.headers, status: res.status };
  }

  /**
   * Аналог _login_request() из ed_client.py
   */
  async function loginRequest(username, password, fa = []) {
    const payload = {
      identifiant: username.trim(),
      motdepasse: encodeEdPassword(password),
      isReLogin: false,
      uuid: "",
      fa
    };

    const { body, headers } = await edPost("/login.awp", payload, {}, false);

    if (body.token) {
      Storage.setSession({ ...(Storage.getSession() || {}), token: body.token });
    }

    const dataObj = body.data || {};
    if (dataObj && typeof dataObj === "object" && dataObj["2faToken"]) {
      twoFaToken = String(dataObj["2faToken"]);
    } else {
      const hdr2fa = getHeaderCaseInsensitive(headers, "2fa-token");
      if (hdr2fa) twoFaToken = hdr2fa;
    }

    return body;
  }

  /**
   * Авторизованный запрос к эндпоинтам API с авто-релогином при 401/520/525
   */
  async function apiGet(path, payloadObj = {}, allowRelogin = true) {
    const { body } = await edPost(path, payloadObj, { verbe: "get" }, true);

    if ((body.code === 401 || body.code === 520 || body.code === 525) && allowRelogin) {
      const creds = Storage.getCredentials();
      if (creds) {
        const reloginRes = await login(creds.username, creds.password, true);
        if (reloginRes.status === "ok") {
          return apiGet(path, payloadObj, false);
        }
      }
    }

    return body;
  }

  /**
   * Вход в аккаунт (аналог login() из ed_client.py)
   */
  async function login(username, password, isSilentRelogin = false) {
    try {
      twoFaToken = "";
      await initGtk();

      const prevSession = Storage.getSession() || {};
      const fa =
        prevSession.fa && Array.isArray(prevSession.fa) && prevSession.fa.length > 0
          ? prevSession.fa
          : [];

      const body = await loginRequest(username, password, fa);

      // Код 250 = Требуется QCM 2FA
      if (body.code === 250) {
        const qcmRes = await edPost("/connexion/doubleauth.awp", {}, { verbe: "get" }, true);
        const qBody = qcmRes.body || {};

        if (qBody.code && qBody.code !== 200) {
          return {
            status: "error",
            message: `[2FA get code ${qBody.code}] ${qBody.message || "Erreur doubleauth"}`
          };
        }

        const q = qBody.data || {};
        const question = decodeBase64Utf8(q.question || "");
        const propositions = (q.propositions || []).map(p => ({
          raw: p,
          label: decodeBase64Utf8(p)
        }));

        return {
          status: "2fa_required",
          question,
          propositions
        };
      }

      if (body.code !== 200 || !body.data?.accounts?.length) {
        return {
          status: "error",
          message: body.message || `Erreur de connexion (code ${body.code ?? "?"})`
        };
      }

      const accounts = body.data.accounts;
      const studentAcc = accounts.find(a => a.typeCompte === "E") || accounts[0];
      const profile = studentAcc.profile || {};
      const classeObj = profile.classe || {};

      const cleanAccount = {
        id: studentAcc.id,
        idLogin: studentAcc.idLogin,
        typeCompte: studentAcc.typeCompte,
        firstName: studentAcc.prenom || "",
        lastName: studentAcc.nom || "",
        fullName: `${studentAcc.prenom || ""} ${studentAcc.nom || ""}`.trim(),
        schoolName: studentAcc.nomEtablissement || profile.nomEtablissement || "",
        className: classeObj.libelle || "",
        classCode: classeObj.code || "",
        photoUrl: profile.photo ? (profile.photo.startsWith("http") ? profile.photo : "https:" + profile.photo) : ""
      };

      twoFaToken = "";
      Storage.setAccount(cleanAccount);

      if (!isSilentRelogin) {
        Storage.saveCredentials(username.trim(), password);
      }

      return { status: "ok", account: cleanAccount };
    } catch (err) {
      return {
        status: "error",
        message: err?.message || "Impossible de joindre ÉcoleDirecte"
      };
    }
  }

  /**
   * Отправка ответа QCM 2FA (аналог submit_qcm() из ed_client.py)
   */
  async function submit2faAnswer(rawChoiceBase64, username, password) {
    try {
      const { body: resBody } = await edPost(
        "/connexion/doubleauth.awp",
        { choix: rawChoiceBase64 },
        { verbe: "post" },
        true
      );

      if (resBody.code !== 200 || !resBody.data?.cn || !resBody.data?.cv) {
        return {
          status: "error",
          message: `[2FA post code ${resBody.code ?? "?"}] ${resBody.message || "Réponse incorrecte."}`
        };
      }

      const faPair = [{ cn: resBody.data.cn, cv: resBody.data.cv }];
      Storage.setSession({
        ...(Storage.getSession() || {}),
        fa: faPair
      });

      // Как в Python: сбрасываем 2FA-токен и GTK, заново инициализируем GTK и логинимся с fa
      twoFaToken = "";
      gtkValue = "";
      await initGtk();

      const loginBody = await loginRequest(username, password, faPair);
      if (loginBody.code === 250) {
        return { status: "error", message: "Повторный запрос 2FA после ответа." };
      }
      if (loginBody.code !== 200 || !loginBody.data?.accounts?.length) {
        return {
          status: "error",
          message: loginBody.message || `Erreur login après 2FA (code ${loginBody.code ?? "?"})`
        };
      }

      const accounts = loginBody.data.accounts;
      const studentAcc = accounts.find(a => a.typeCompte === "E") || accounts[0];
      const profile = studentAcc.profile || {};
      const classeObj = profile.classe || {};

      const cleanAccount = {
        id: studentAcc.id,
        idLogin: studentAcc.idLogin,
        typeCompte: studentAcc.typeCompte,
        firstName: studentAcc.prenom || "",
        lastName: studentAcc.nom || "",
        fullName: `${studentAcc.prenom || ""} ${studentAcc.nom || ""}`.trim(),
        schoolName: studentAcc.nomEtablissement || profile.nomEtablissement || "",
        className: classeObj.libelle || "",
        classCode: classeObj.code || "",
        photoUrl: profile.photo ? (profile.photo.startsWith("http") ? profile.photo : "https:" + profile.photo) : ""
      };

      twoFaToken = "";
      Storage.setAccount(cleanAccount);
      Storage.saveCredentials(username.trim(), password);

      return { status: "ok", account: cleanAccount };
    } catch (err) {
      return {
        status: "error",
        message: err?.message || "Erreur lors de la vérification 2FA"
      };
    }
  }

  /**
   * Загрузка оценок
   */
  async function fetchGrades(studentId) {
    const data = await apiGet(`/eleves/${studentId}/notes.awp`, { anneeScolaire: "" });
    if (data.code !== 200 || !data.data) {
      throw new Error(data.message || "Erreur lors du chargement des notes");
    }

    const rawPeriods = data.data.periodes || [];
    const rawGrades = data.data.notes || [];

    // Убираем промежуточные выписки "Relevé"
    const cleanRawPeriods = rawPeriods.filter(p => {
      const title = String(p.periode || p.libelle || "").trim();
      const code = String(p.codePeriode || "");
      if (p.releve === true) return false;
      if (/relev[ée]/i.test(title)) return false;
      if (/R\d+$/i.test(code)) return false;
      return true;
    });

    const periods = cleanRawPeriods.map(p => {
      const disciplines = p.ensembleMatieres?.disciplines || [];
      const mainSubjects = [];
      const subSubjectsByParentCode = new Map();

      // Сначала собираем подпредметы (например, Physique и SVT внутри Enseignement Scientifique)
      for (const d of disciplines) {
        if (!d.sousMatiere) continue;
        const parentCode = String(d.codeMatiere || "");
        if (!parentCode) continue;
        if (!subSubjectsByParentCode.has(parentCode)) {
          subSubjectsByParentCode.set(parentCode, []);
        }
        subSubjectsByParentCode.get(parentCode).push({
          code: String(d.codeSousMatiere || d.id || d.discipline),
          parentCode,
          name: d.discipline || d.codeSousMatiere || "",
          studentAvg: d.moyenne ?? null,
          classAvg: d.moyenneClasse ?? null,
          teachers: (d.professeurs || []).map(prof => prof.nom || "").filter(Boolean)
        });
      }

      const seenNames = new Set();
      for (const d of disciplines) {
        if (d.sousMatiere) continue;
        if (d.groupeMatiere === true) continue;

        const upName = String(d.discipline || "").trim().toUpperCase();
        if (upName === "SPECIALITES" || upName === "SPÉCIALITÉS" || upName === "TRONC COMMUN") {
          continue;
        }
        if (!d.codeMatiere && upName) continue;
        if (seenNames.has(upName)) continue;
        seenNames.add(upName);

        const code = String(d.codeMatiere || d.id || d.discipline);
        mainSubjects.push({
          code,
          name: d.discipline || d.codeMatiere || "",
          group: d.groupeMatiere || "",
          coef: d.coef ?? 1,
          studentAvg: d.moyenne ?? null,
          classAvg: d.moyenneClasse ?? null,
          minAvg: d.moyenneMin ?? null,
          maxAvg: d.moyenneMax ?? null,
          teachers: (d.professeurs || []).map(prof => prof.nom || "").filter(Boolean),
          subSubjects: subSubjectsByParentCode.get(code) || []
        });
      }

      return {
        code: String(p.codePeriode || p.idPeriode),
        name: p.periode || p.libelle || p.codePeriode,
        isClosed: Boolean(p.cloture),
        dateStart: p.dateDebut || "",
        dateEnd: p.dateFin || "",
        subjects: mainSubjects
      };
    });

    const grades = rawGrades.map(n => ({
      id: String(n.id || `${n.codePeriode}_${n.codeMatiere}_${n.date}_${n.valeur}`),
      periodCode: String(n.codePeriode || ""),
      subjectCode: String(n.codeMatiere || n.libelleMatiere || ""),
      subjectName: n.libelleMatiere || n.codeMatiere || "",
      subSubjectCode: String(n.codeSousMatiere || ""),
      subSubjectName: n.sousMatiere || "",
      title: n.devoir || "Évaluation",
      value: n.valeur ?? "",
      scale: n.noteSur ?? "20",
      coef: n.coef ?? "1",
      classAvg: n.moyenneClasse ?? null,
      minAvg: n.minClasse ?? null,
      maxAvg: n.maxClasse ?? null,
      date: n.date || "",
      dateSaisie: n.dateSaisie || "",
      typeDevoir: n.typeDevoir || "",
      comment: n.commentaire || "",
      nonSignificatif: Boolean(n.nonSignificatif),
      enLettre: Boolean(n.enLettre)
    }));

    const result = { periods, grades, updatedAt: Date.now() };
    Storage.setGradesCache(result);
    return result;
  }

  /**
   * Загрузка домашнего задания
   */
  async function fetchHomework(studentId) {
    const data = await apiGet(`/Eleves/${studentId}/cahierdetexte.awp`, {});
    if (data.code !== 200 || !data.data) {
      throw new Error(data.message || "Erreur lors du chargement des devoirs");
    }

    const rawByDate = data.data;
    const allTasks = [];

    const dates = Object.keys(rawByDate).sort();
    for (const dateStr of dates) {
      const dayItems = Array.isArray(rawByDate[dateStr]) ? rawByDate[dateStr] : [];
      for (const item of dayItems) {
        const hwId = String(item.idDevoir || item.id);
        const subject = item.matiere || item.codeMatiere || "Matière";
        const contentHtml = item.aFaire?.contenu ? decodeBase64Utf8(item.aFaire.contenu) : "";
        const contentText = stripHtml(contentHtml);
        const title = item.devoir || contentText.split("\n")[0]?.slice(0, 80) || subject;
        const files = (item.aFaire?.documents || item.documents || []).map(doc => ({
          id: doc.id,
          name: doc.libelle || doc.nom || "Document",
          type: doc.type || "FICHIER_CDT"
        }));

        allTasks.push({
          id: hwId,
          date: dateStr,
          subject,
          subjectCode: item.codeMatiere || "",
          title,
          content: contentText,
          doneInEd: Boolean(item.effectue),
          isDs: isDsTask(title, contentText, Boolean(item.interrogation)),
          files
        });
      }
    }

    const todayIso = new Date().toISOString().slice(0, 10);
    const upcomingDates = dates.filter(d => d >= todayIso).slice(0, 10);
    const needsDetails = allTasks.some(t => upcomingDates.includes(t.date) && !t.content);

    if (needsDetails && upcomingDates.length > 0) {
      for (const dStr of upcomingDates) {
        try {
          const dayResp = await apiGet(`/Eleves/${studentId}/cahierdetexte/${dStr}.awp`, {});
          const matieres = dayResp?.data?.matieres || [];
          for (const m of matieres) {
            const idStr = String(m.id || m.idDevoir || "");
            const rawHtml = m.aFaire?.contenu ? decodeBase64Utf8(m.aFaire.contenu) : "";
            const text = stripHtml(rawHtml);
            const docs = (m.aFaire?.documents || []).map(doc => ({
              id: doc.id,
              name: doc.libelle || doc.nom || "Document",
              type: doc.type || "FICHIER_CDT"
            }));

            const existing = allTasks.find(x => x.id === idStr && x.date === dStr);
            if (existing) {
              if (text) existing.content = text;
              if (docs.length) existing.files = docs;
              existing.isDs = isDsTask(existing.title, existing.content, Boolean(m.interrogation));
            }
          }
        } catch {
          // Игнорируем ошибку отдельного дня
        }
      }
    }

    Storage.setHomeworkCache(allTasks);
    return allTasks;
  }

  /**
   * Отметка выполнения ДЗ
   */
  async function setHomeworkDone(studentId, hwId, isDone) {
    Storage.toggleLocalHomeworkDone(hwId, isDone);
    try {
      await edPost(
        `/Eleves/${studentId}/cahierdetexte.awp`,
        {
          idDevoirsEffectues: isDone ? [Number(hwId)] : [],
          idDevoirsNonEffectues: !isDone ? [Number(hwId)] : []
        },
        { verbe: "put" },
        true
      );
    } catch {
      // Локально галочка уже сохранена
    }
  }

  /**
   * Загрузка расписания
   */
  async function fetchTimetable(studentId, mondayIsoDate) {
    const start = new Date(mondayIsoDate + "T00:00:00");
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    const endIso = end.toISOString().slice(0, 10);

    const data = await apiGet(`/E/${studentId}/emploidutemps.awp`, {
      dateDebut: mondayIsoDate,
      dateFin: endIso,
      avecTrous: false
    });

    if (data.code !== 200 || !Array.isArray(data.data)) {
      throw new Error(data.message || "Erreur lors du chargement de l'emploi du temps");
    }

    const events = data.data
      .map(ev => {
        const startStr = String(ev.start_date || "");
        const endStr = String(ev.end_date || "");
        const date = startStr.slice(0, 10);
        const startTime = startStr.slice(11, 16);
        const endTime = endStr.slice(11, 16);

        return {
          id: String(ev.id || `${startStr}_${ev.codeMatiere}`),
          date,
          startTime,
          endTime,
          subject: ev.matiere || ev.text || "Cours",
          subjectCode: ev.codeMatiere || "",
          teacher: ev.prof || "",
          room: ev.salle || "",
          color: ev.color || "",
          isCancelled: Boolean(ev.isAnnule),
          isModified: Boolean(ev.isModifie),
          dispense: Boolean(ev.dispense),
          typeCours: ev.typeCours || ""
        };
      })
      .sort((a, b) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`));

    const payload = { weekStart: mondayIsoDate, events };
    Storage.setTimetableCache(payload);
    return payload;
  }

  /**
   * Скачивание вложения (поддержка Android через Filesystem + Share и браузерный fallback)
   */
  async function downloadAttachment(fileId, fileType = "FICHIER_CDT", fileName = "document") {
    const session = Storage.getSession() || {};
    const url = `${BASE_URL}/telechargement.awp?v=${getApiVersion()}&verbe=get&leTypeDeFichier=${encodeURIComponent(fileType)}&fichierId=${encodeURIComponent(fileId)}`;
    const headers = baseHeaders();
    if (session.token) headers["X-Token"] = session.token;

    const isNative = Boolean(window.Capacitor?.isNativePlatform?.());
    const Filesystem = window.Capacitor?.Plugins?.Filesystem;
    const Share = window.Capacitor?.Plugins?.Share;

    const res = await rawRequest({
      url,
      method: "POST",
      headers,
      body: "data={}",
      responseType: "blob"
    });

    if (isNative && Filesystem) {
      let base64Data = "";
      if (typeof res.data === "string") {
        base64Data = res.data;
      } else if (res.data instanceof Blob) {
        base64Data = await blobToBase64(res.data);
      } else if (res.data instanceof ArrayBuffer) {
        base64Data = arrayBufferToBase64(res.data);
      }

      if (!base64Data) return false;

      const safeName = fileName.replace(/[\\/:*?"<>|]/g, "_");
      const saved = await Filesystem.writeFile({
        path: safeName,
        data: base64Data,
        directory: "CACHE"
      });

      if (Share) {
        await Share.share({
          title: safeName,
          url: saved.uri,
          dialogTitle: "Ouvrir ou enregistrer le fichier"
        });
      }
      return true;
    }

    // Fallback для браузера
    if (res.data instanceof Blob) {
      const blobUrl = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
      return true;
    }

    return false;
  }

  /**
   * Полная синхронизация
   */
  async function syncAll(mondayIsoDate) {
    const account = Storage.getAccount();
    if (!account?.id) throw new Error("Non connecté");

    const [gradesData, hwData, ttData] = await Promise.all([
      fetchGrades(account.id),
      fetchHomework(account.id),
      fetchTimetable(account.id, mondayIsoDate)
    ]);

    Storage.setLastSync(Date.now());
    return { gradesData, hwData, ttData };
  }

  return {
    getApiVersion,
    setApiVersion,
    login,
    submit2faAnswer,
    fetchGrades,
    fetchHomework,
    setHomeworkDone,
    fetchTimetable,
    downloadAttachment,
    syncAll
  };
})();

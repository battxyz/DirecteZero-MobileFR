/**
 * DirecteZero Mobile — Клиент API ÉcoleDirecte
 * Поддержка: login, GTK handshake + cookies, 2FA QCM (doubleauth), авто-релогин, оценки, ДЗ, расписание, вложения
 */

const EDClient = (() => {
  const BASE_URL = "https://api.ecoledirecte.com/v3";
  const API_VER = "4.96.3";
  const USER_AGENT =
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

  const DS_KEYWORDS = [
    "devoir surveille", "devoir surveillé", "ds ", "ds:", "d.s.",
    "controle", "contrôle", "evaluation", "évaluation", "interrogation",
    "interro", "bilan", "bac blanc", "brevet blanc", "epreuve", "épreuve",
    "test ", "partiel", "dst"
  ];

  // Временное состояние текущей попытки входа (чтобы 2FA использовал те же GTK и куки)
  let activeAuthContext = {
    gtkToken: "",
    cookies: {}
  };

  function encodeEdPassword(password) {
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

  function mergeCookiesFromHeaders(respHeaders, cookieJar) {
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

  function buildCookieHeader(cookieJar) {
    const entries = Object.entries(cookieJar || {});
    if (!entries.length) return "";
    return entries.map(([k, v]) => `${k}=${v}`).join("; ");
  }

  function extractTokenFromResponse(data, respHeaders) {
    if (data?.token) return String(data.token);
    if (!respHeaders) return "";
    for (const [k, v] of Object.entries(respHeaders)) {
      const lk = k.toLowerCase();
      if (lk === "x-token" || lk === "2fa-token") {
        return Array.isArray(v) ? String(v[0] || "") : String(v || "");
      }
    }
    return "";
  }

  /**
   * Универсальный HTTP-запрос (CapacitorHttp в APK / fetch в браузере)
   */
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
   * Шаг 1: Получение GTK токена и куки перед логином
   */
  async function fetchGtkHandshake() {
    const cookieJar = {};
    const url = `${BASE_URL}/login.awp?gtk=1&v=${API_VER}`;
    const res = await rawRequest({
      url,
      method: "GET",
      headers: {
        "User-Agent": USER_AGENT,
        "Accept": "application/json, text/plain, */*"
      }
    });

    mergeCookiesFromHeaders(res.headers, cookieJar);

    let gtkToken = cookieJar.GTK || "";
    for (const [k, v] of Object.entries(res.headers || {})) {
      if (k.toLowerCase() === "x-gtk") {
        gtkToken = Array.isArray(v) ? v[0] : String(v);
      }
    }
    if (!gtkToken && res.data && typeof res.data === "object") {
      gtkToken = res.data.gtk || res.data.GTK || res.data.token || "";
    }
    if (gtkToken && !cookieJar.GTK) {
      cookieJar.GTK = gtkToken;
    }

    activeAuthContext = { gtkToken, cookies: cookieJar };
    return activeAuthContext;
  }

  /**
   * Выполняет авторизованный POST запрос к API ED с авто-перелогином при коде 520/525
   */
  async function apiPost(endpoint, payloadObj = {}, extraHeaders = {}, allowRelogin = true) {
    const session = Storage.getSession();
    const token = session?.token || "";
    const twoFaToken = session?.twoFaToken || "";

    const url = `${BASE_URL}${endpoint}${endpoint.includes("?") ? "&" : "?"}verbe=get&v=${API_VER}`;
    const body = "data=" + encodeURIComponent(JSON.stringify(payloadObj));

    const headers = {
      "User-Agent": USER_AGENT,
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "Accept": "application/json, text/plain, */*",
      ...extraHeaders
    };
    if (token) headers["X-Token"] = token;
    if (twoFaToken) headers["2FA-Token"] = twoFaToken;

    const res = await rawRequest({ url, method: "POST", headers, body });
    const data = res.data || {};

    if (data.token) {
      Storage.setSession({ ...(Storage.getSession() || {}), token: data.token });
    }

    if ((data.code === 520 || data.code === 525) && allowRelogin) {
      const creds = Storage.getCredentials();
      if (creds) {
        const reloginRes = await login(creds.username, creds.password, true);
        if (reloginRes.status === "ok") {
          return apiPost(endpoint, payloadObj, extraHeaders, false);
        }
      }
    }

    return data;
  }

  /**
   * Вход в аккаунт ÉcoleDirecte
   */
  async function login(username, password, isSilentRelogin = false) {
    try {
      const authCtx = await fetchGtkHandshake();
      const prevSession = Storage.getSession() || {};

      const payload = {
        identifiant: username.trim(),
        motdepasse: encodeEdPassword(password),
        isReLogin: false,
        uuid: prevSession.deviceUuid || ""
      };

      if (prevSession.fa && Array.isArray(prevSession.fa) && prevSession.fa.length > 0) {
        payload.fa = prevSession.fa;
      }

      const headers = {
        "User-Agent": USER_AGENT,
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "Accept": "application/json, text/plain, */*"
      };
      if (authCtx.gtkToken) {
        headers["X-Gtk"] = authCtx.gtkToken;
        headers["X-GTK"] = authCtx.gtkToken;
      }
      const cookieStr = buildCookieHeader(authCtx.cookies);
      if (cookieStr) {
        headers["Cookie"] = cookieStr;
      }

      const url = `${BASE_URL}/login.awp?v=${API_VER}`;
      const body = "data=" + JSON.stringify(payload);
      const res = await rawRequest({ url, method: "POST", headers, body });
      mergeCookiesFromHeaders(res.headers, authCtx.cookies);

      const data = res.data || {};
      const respToken = extractTokenFromResponse(data, res.headers);

      // Код 250 = Требуется проверка безопасности (QCM 2FA)
      if (data.code === 250) {
        const tempToken = respToken || prevSession.token || "";
        Storage.setSession({ ...prevSession, token: tempToken });
        const qcm = await fetch2faQuestion(tempToken);
        return {
          status: "2fa_required",
          question: qcm.question,
          propositions: qcm.propositions,
          tempToken
        };
      }

      if (data.code !== 200 || !data.data?.accounts?.length) {
        return {
          status: "error",
          message: data.message || `Erreur de connexion (code ${data.code || "?"})`
        };
      }

      const accounts = data.data.accounts;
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

      Storage.setAccount(cleanAccount);
      Storage.setSession({
        ...prevSession,
        token: respToken || prevSession.token || "",
        twoFaToken: data["2FA-Token"] || prevSession.twoFaToken || ""
      });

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
   * Запрос вопроса QCM для двухфакторной аутентификации (2FA)
   */
  async function fetch2faQuestion(tempToken) {
    const url = `${BASE_URL}/connexion/doubleauth.awp?verbe=get&v=${API_VER}`;
    const headers = {
      "User-Agent": USER_AGENT,
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "Accept": "application/json, text/plain, */*",
      "X-Token": tempToken
    };
    if (activeAuthContext.gtkToken) {
      headers["X-Gtk"] = activeAuthContext.gtkToken;
      headers["X-GTK"] = activeAuthContext.gtkToken;
    }
    const cookieStr = buildCookieHeader(activeAuthContext.cookies);
    if (cookieStr) {
      headers["Cookie"] = cookieStr;
    }

    const res = await rawRequest({
      url,
      method: "POST",
      headers,
      body: "data=" + encodeURIComponent(JSON.stringify({}))
    });
    mergeCookiesFromHeaders(res.headers, activeAuthContext.cookies);

    const body = res.data || {};
    if (body.code && body.code !== 200) {
      throw new Error(`[2FA get code ${body.code}] ${body.message || "Erreur doubleauth"}`);
    }

    const freshToken = extractTokenFromResponse(body, res.headers);
    if (freshToken) {
      Storage.setSession({ ...(Storage.getSession() || {}), token: freshToken });
    }

    const raw = body.data || {};
    const question = decodeBase64Utf8(raw.question || "");
    const propositions = (raw.propositions || []).map(p => ({
      raw: p,
      label: decodeBase64Utf8(p)
    }));

    if (!question && propositions.length === 0) {
      throw new Error("Question 2FA vide reçue du serveur.");
    }

    return { question, propositions };
  }

  /**
   * Отправка ответа на вопрос 2FA и повторный вход с полученными cn/cv
   */
  async function submit2faAnswer(rawChoiceBase64, username, password) {
    const prevSession = Storage.getSession() || {};
    const url = `${BASE_URL}/connexion/doubleauth.awp?verbe=post&v=${API_VER}`;
    const headers = {
      "User-Agent": USER_AGENT,
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "Accept": "application/json, text/plain, */*",
      "X-Token": prevSession.token || ""
    };
    if (activeAuthContext.gtkToken) {
      headers["X-Gtk"] = activeAuthContext.gtkToken;
      headers["X-GTK"] = activeAuthContext.gtkToken;
    }
    const cookieStr = buildCookieHeader(activeAuthContext.cookies);
    if (cookieStr) {
      headers["Cookie"] = cookieStr;
    }

    const res = await rawRequest({
      url,
      method: "POST",
      headers,
      body: "data=" + encodeURIComponent(JSON.stringify({ choix: rawChoiceBase64 }))
    });

    const data = res.data || {};
    if (data.code !== 200 || !data.data?.cn || !data.data?.cv) {
      return {
        status: "error",
        message: data.message || "Réponse incorrecte à la question de sécurité."
      };
    }

    const faPair = [{ cn: data.data.cn, cv: data.data.cv }];
    Storage.setSession({
      ...prevSession,
      token: data.token || prevSession.token,
      fa: faPair
    });

    return login(username, password, false);
  }

  /**
   * Загрузка и парсинг оценок и триместров
   */
  async function fetchGrades(studentId) {
    const data = await apiPost(`/eleves/${studentId}/notes.awp`, { anneeScolaire: "" });
    if (data.code !== 200 || !data.data) {
      throw new Error(data.message || "Erreur lors du chargement des notes");
    }

    const rawPeriods = data.data.periodes || [];
    const rawGrades = data.data.notes || [];

    const periods = rawPeriods.map(p => {
      const disciplines = p.ensembleMatieres?.disciplines || [];
      const subjects = disciplines
        .filter(d => !d.sousMatiere)
        .map(d => ({
          code: String(d.codeMatiere || d.id || d.discipline),
          name: d.discipline || d.codeMatiere || "",
          group: d.groupeMatiere || "",
          coef: d.coef ?? 1,
          studentAvg: d.moyenne ?? null,
          classAvg: d.moyenneClasse ?? null,
          minAvg: d.moyenneMin ?? null,
          maxAvg: d.moyenneMax ?? null,
          teachers: (d.professeurs || []).map(prof => prof.nom || "").filter(Boolean)
        }));

      return {
        code: String(p.codePeriode || p.idPeriode),
        name: p.periode || p.libelle || p.codePeriode,
        isClosed: Boolean(p.cloture),
        dateStart: p.dateDebut || "",
        dateEnd: p.dateFin || "",
        subjects
      };
    });

    const grades = rawGrades.map(n => ({
      id: String(n.id || `${n.codePeriode}_${n.codeMatiere}_${n.date}_${n.valeur}`),
      periodCode: String(n.codePeriode || ""),
      subjectCode: String(n.codeMatiere || n.libelleMatiere || ""),
      subjectName: n.libelleMatiere || n.codeMatiere || "",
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
   * Загрузка домашнего задания (cahier de textes)
   */
  async function fetchHomework(studentId) {
    const data = await apiPost(`/Eleves/${studentId}/cahierdetexte.awp`, {});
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
          const dayResp = await apiPost(`/Eleves/${studentId}/cahierdetexte/${dStr}.awp`, {});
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
   * Отметка выполнения ДЗ в самом ÉcoleDirecte + локально
   */
  async function setHomeworkDone(studentId, hwId, isDone) {
    Storage.toggleLocalHomeworkDone(hwId, isDone);
    try {
      await apiPost(
        `/Eleves/${studentId}/cahierdetexte.awp?verbe=put`,
        {
          idDevoirsEffectues: isDone ? [Number(hwId)] : [],
          idDevoirsNonEffectues: !isDone ? [Number(hwId)] : []
        }
      );
    } catch {
      // Даже если офлайн, локально галочка уже сохранена
    }
  }

  /**
   * Загрузка расписания (emploi du temps) на неделю
   */
  async function fetchTimetable(studentId, mondayIsoDate) {
    const start = new Date(mondayIsoDate + "T00:00:00");
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    const endIso = end.toISOString().slice(0, 10);

    const data = await apiPost(`/E/${studentId}/emploidutemps.awp`, {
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
   * Скачивание прикреплённого файла из домашки
   */
  async function downloadAttachment(fileId, fileType = "FICHIER_CDT", fileName = "document") {
    const session = Storage.getSession() || {};
    const url = `${BASE_URL}/telechargement.awp?verbe=get&fichierId=${encodeURIComponent(fileId)}&leTypeDeFichier=${encodeURIComponent(fileType)}&v=${API_VER}`;

    const res = await rawRequest({
      url,
      method: "POST",
      headers: {
        "User-Agent": USER_AGENT,
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "X-Token": session.token || ""
      },
      body: "data=" + encodeURIComponent(JSON.stringify({ forceDownload: 0 })),
      responseType: "blob"
    });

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
   * Полная синхронизация всех разделов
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

/**
 * DirecteZero Mobile — Локальное хранилище (порт backend/storage.py)
 * Управляет профилем, сессией, кэшем ED, настройками тем/весов и локальными DS
 */

const Storage = (() => {
  const PREFIX = "dz_mobile_v1_";

  const KEYS = {
    ACCOUNT: PREFIX + "account",
    CREDENTIALS: PREFIX + "credentials",
    SESSION: PREFIX + "session",
    CACHE_GRADES: PREFIX + "cache_grades",
    CACHE_HOMEWORK: PREFIX + "cache_homework",
    CACHE_TIMETABLE: PREFIX + "cache_timetable",
    SETTINGS: PREFIX + "settings",
    LOCAL_DONE_HW: PREFIX + "local_done_hw",
    MANUAL_DS: PREFIX + "manual_ds",
    LAST_SYNC: PREFIX + "last_sync"
  };

  const DEFAULT_SETTINGS = {
    theme: "amoled",         // 'amoled' | 'sakura' | 'tactical' | 'mono'
    weightMode: "ed",        // 'ed' (как в журнале) | 'bac' (веса реформы Bac для 1ère/Tle)
    customSpeCodes: [],      // массив кодов предметов, вручную помеченных как SPÉ
    selectedPeriodCode: "",  // активный триместр/семестр
    autoLogin: true
  };

  function readJson(key, fallback = null) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch (e) {
      console.warn("[Storage] Read error:", key, e);
      return fallback;
    }
  }

  function writeJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      console.error("[Storage] Write error:", key, e);
      return false;
    }
  }

  // --- Настройки ---
  function getSettings() {
    const saved = readJson(KEYS.SETTINGS, {});
    return { ...DEFAULT_SETTINGS, ...saved };
  }

  function updateSettings(patch) {
    const next = { ...getSettings(), ...patch };
    writeJson(KEYS.SETTINGS, next);
    return next;
  }

  // --- Аккаунт и сессия ---
  function getAccount() {
    return readJson(KEYS.ACCOUNT, null);
  }

  function setAccount(accountData) {
    return writeJson(KEYS.ACCOUNT, accountData);
  }

  function getSession() {
    return readJson(KEYS.SESSION, null);
  }

  function setSession(sessionData) {
    return writeJson(KEYS.SESSION, sessionData);
  }

  function saveCredentials(username, password) {
    if (!username || !password) return false;
    // Кодируем в base64 + храним локально на устройстве (для автообновления истёкшего токена ED)
    const payload = {
      u: username,
      p: btoa(unescape(encodeURIComponent(password))),
      savedAt: Date.now()
    };
    return writeJson(KEYS.CREDENTIALS, payload);
  }

  function getCredentials() {
    const raw = readJson(KEYS.CREDENTIALS, null);
    if (!raw || !raw.u || !raw.p) return null;
    try {
      return {
        username: raw.u,
        password: decodeURIComponent(escape(atob(raw.p)))
      };
    } catch {
      return null;
    }
  }

  function clearCredentials() {
    localStorage.removeItem(KEYS.CREDENTIALS);
  }

  // --- Кэш данных ÉcoleDirecte ---
  function getGradesCache() {
    return readJson(KEYS.CACHE_GRADES, null);
  }

  function setGradesCache(data) {
    return writeJson(KEYS.CACHE_GRADES, data);
  }

  function getHomeworkCache() {
    return readJson(KEYS.CACHE_HOMEWORK, []);
  }

  function setHomeworkCache(items) {
    return writeJson(KEYS.CACHE_HOMEWORK, Array.isArray(items) ? items : []);
  }

  function getTimetableCache() {
    return readJson(KEYS.CACHE_TIMETABLE, { weekStart: "", events: [] });
  }

  function setTimetableCache(data) {
    return writeJson(KEYS.CACHE_TIMETABLE, data);
  }

  function getLastSync() {
    return Number(localStorage.getItem(KEYS.LAST_SYNC) || 0);
  }

  function setLastSync(ts = Date.now()) {
    localStorage.setItem(KEYS.LAST_SYNC, String(ts));
  }

  // --- Локальные статусы ДЗ и пользовательские DS ---
  function getLocalDoneHomeworkIds() {
    return readJson(KEYS.LOCAL_DONE_HW, {});
  }

  function toggleLocalHomeworkDone(hwId, isDone) {
    const map = getLocalDoneHomeworkIds();
    const key = String(hwId);
    if (isDone) {
      map[key] = true;
    } else {
      delete map[key];
    }
    writeJson(KEYS.LOCAL_DONE_HW, map);
    return map;
  }

  function getManualDsList() {
    return readJson(KEYS.MANUAL_DS, []);
  }

  function addManualDs(item) {
    const list = getManualDsList();
    const entry = {
      id: "mds_" + Date.now(),
      subject: item.subject || "Devoir Surveillé",
      title: item.title || "DS",
      date: item.date || "",
      done: false,
      checklist: Array.isArray(item.checklist)
        ? item.checklist.map((text, i) => ({ id: "chk_" + i, text, done: false }))
        : []
    };
    list.push(entry);
    writeJson(KEYS.MANUAL_DS, list);
    return entry;
  }

  function toggleManualDsDone(id) {
    const list = getManualDsList();
    const target = list.find(x => x.id === id);
    if (target) {
      target.done = !target.done;
      writeJson(KEYS.MANUAL_DS, list);
    }
    return list;
  }

  function toggleManualDsChecklistItem(dsId, chkId) {
    const list = getManualDsList();
    const target = list.find(x => x.id === dsId);
    if (target && Array.isArray(target.checklist)) {
      const chk = target.checklist.find(c => c.id === chkId);
      if (chk) chk.done = !chk.done;
      writeJson(KEYS.MANUAL_DS, list);
    }
    return list;
  }

  function deleteManualDs(id) {
    const next = getManualDsList().filter(x => x.id !== id);
    writeJson(KEYS.MANUAL_DS, next);
    return next;
  }

  // --- Полный выход из аккаунта ---
  function clearAllUserData() {
    const settings = getSettings(); // тему сохраняем
    Object.values(KEYS).forEach(k => localStorage.removeItem(k));
    writeJson(KEYS.SETTINGS, { ...DEFAULT_SETTINGS, theme: settings.theme });
  }

  return {
    getSettings,
    updateSettings,
    getAccount,
    setAccount,
    getSession,
    setSession,
    saveCredentials,
    getCredentials,
    clearCredentials,
    getGradesCache,
    setGradesCache,
    getHomeworkCache,
    setHomeworkCache,
    getTimetableCache,
    setTimetableCache,
    getLastSync,
    setLastSync,
    getLocalDoneHomeworkIds,
    toggleLocalHomeworkDone,
    getManualDsList,
    addManualDs,
    toggleManualDsDone,
    toggleManualDsChecklistItem,
    deleteManualDs,
    clearAllUserData
  };
})();
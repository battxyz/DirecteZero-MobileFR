/**
 * DirecteZero Mobile — Главный контроллер интерфейса
 */

(() => {
  const state = {
    activeTab: "home",
    gradesData: null,
    homeworkList: [],
    timetableData: { weekStart: "", events: [] },
    selectedPeriodCode: "",
    hwFilter: "todo", // 'todo' | 'ds' | 'done'
    ttWeekMonday: "",
    ttSelectedDate: "",
    virtualGrades: [],
    pendingLoginCreds: null,
    isSyncing: false
  };

  // --- Утилиты дат ---
  function toIsoDate(dateObj) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, "0");
    const d = String(dateObj.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function getMondayIso(refDate = new Date()) {
    const d = new Date(refDate);
    const day = d.getDay(); // 0 = Вс, 1 = Пн...
    const diff = day === 0 ? -6 : 1 - day;
    d.setDate(d.getDate() + diff);
    return toIsoDate(d);
  }

  function addDaysIso(isoStr, days) {
    const d = new Date(isoStr + "T12:00:00");
    d.setDate(d.getDate() + days);
    return toIsoDate(d);
  }

  function formatDateFr(isoStr, withWeekday = false) {
    if (!isoStr) return "";
    const d = new Date(isoStr.slice(0, 10) + "T12:00:00");
    if (Number.isNaN(d.getTime())) return isoStr;
    const opts = withWeekday
      ? { weekday: "long", day: "numeric", month: "long" }
      : { day: "numeric", month: "short" };
    return d.toLocaleDateString("fr-FR", opts);
  }

  function daysUntil(isoStr) {
    if (!isoStr) return null;
    const today = new Date(toIsoDate(new Date()) + "T00:00:00");
    const target = new Date(isoStr.slice(0, 10) + "T00:00:00");
    return Math.round((target - today) / (1000 * 60 * 60 * 24));
  }

  function timeToMinutes(hhmm) {
    if (!hhmm || !hhmm.includes(":")) return null;
    const [h, m] = hhmm.split(":").map(Number);
    return h * 60 + m;
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function showToast(msg, duration = 2600) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(el._timer);
    el._timer = setTimeout(() => el.classList.add("hidden"), duration);
  }

  // --- Навигация и модалки ---
  function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll(".tab-view").forEach(sec => {
      sec.classList.toggle("active", sec.id === `tab-${tabName}`);
    });
    document.querySelectorAll(".nav-item").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.tab === tabName);
    });
    if (tabName === "grades" && state.gradesData) {
      setTimeout(renderTrajectoryChart, 30);
    }
  }

  function openModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    if (id === "about-modal") {
      const lastSync = Storage.getLastSync();
      const infoEl = document.getElementById("about-sync-info");
      if (infoEl) {
        infoEl.textContent = lastSync
          ? `Dernière synchronisation : ${new Date(lastSync).toLocaleString("fr-FR")}`
          : "Aucune donnée synchronisée.";
      }
      const logoutBtn = document.getElementById("logout-btn");
      if (logoutBtn) {
        logoutBtn.classList.toggle("hidden", !Storage.getAccount());
      }
    }
    el.classList.remove("hidden");
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.add("hidden");
  }

  // --- Авторизация ---
  function showAuthScreen() {
    document.getElementById("auth-screen").classList.remove("hidden");
    document.getElementById("app-shell").classList.add("hidden");
    document.getElementById("auth-step-welcome")?.classList.remove("hidden");
    document.getElementById("auth-step-login")?.classList.add("hidden");
    document.getElementById("twofa-box")?.classList.add("hidden");
    document.getElementById("login-form")?.classList.remove("hidden");
  }

  function showAppShell(account) {
    document.getElementById("auth-screen").classList.add("hidden");
    document.getElementById("app-shell").classList.remove("hidden");

    const levelInfo = GradeMath.detectSchoolLevel(account.className, account.classCode);
    document.getElementById("user-fullname").textContent = account.fullName || "Élève";
    document.getElementById("user-level-badge").textContent = levelInfo.label;
    document.getElementById("user-class-school").textContent = [
      account.className,
      account.schoolName
    ].filter(Boolean).join(" • ");
  }

  async function handleLoginSubmit(e) {
    e.preventDefault();
    const username = document.getElementById("login-username").value.trim();
    const password = document.getElementById("login-password").value;
    const errorBox = document.getElementById("login-error");
    const btn = document.getElementById("login-btn");

    errorBox.classList.add("hidden");
    btn.disabled = true;
    btn.classList.add("is-loading");

    try {
      const loginPromise = EDClient.login(username, password, false);
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error("Délai dépassé (timeout 15s)")), 15000)
      );

      const res = await Promise.race([loginPromise, timeoutPromise]);

      if (res.status === "ok") {
        state.pendingLoginCreds = null;
        showAppShell(res.account);
        await runFullSync(true);
        return;
      }

      if (res.status === "2fa_required") {
        state.pendingLoginCreds = { username, password };
        document.getElementById("login-form").classList.add("hidden");
        const twoFaBox = document.getElementById("twofa-box");
        twoFaBox.classList.remove("hidden");
        document.getElementById("twofa-question").textContent = res.question || "Question de sécurité";

        const optionsWrap = document.getElementById("twofa-options");
        optionsWrap.innerHTML = "";
        (res.propositions || []).forEach(prop => {
          const optBtn = document.createElement("button");
          optBtn.type = "button";
          optBtn.className = "twofa-option-btn";
          optBtn.textContent = prop.label;
          optBtn.addEventListener("click", () => handle2faChoice(prop.raw));
          optionsWrap.appendChild(optBtn);
        });
        return;
      }

      errorBox.textContent = res.message || "Échec de la connexion.";
      errorBox.classList.remove("hidden");
    } catch (err) {
      errorBox.textContent = err?.message || "Erreur de connexion.";
      errorBox.classList.remove("hidden");
    } finally {
      btn.disabled = false;
      btn.classList.remove("is-loading");
    }
  }

  async function handle2faChoice(rawChoiceBase64) {
    if (!state.pendingLoginCreds) return;
    const { username, password } = state.pendingLoginCreds;
    const optionsWrap = document.getElementById("twofa-options");
    optionsWrap.innerHTML = `<div class="empty-text">Vérification en cours...</div>`;

    const res = await EDClient.submit2faAnswer(rawChoiceBase64, username, password);
    if (res.status === "ok") {
      document.getElementById("twofa-box").classList.add("hidden");
      document.getElementById("login-form").classList.remove("hidden");
      state.pendingLoginCreds = null;
      showAppShell(res.account);
      await runFullSync(true);
    } else {
      document.getElementById("twofa-box").classList.add("hidden");
      document.getElementById("login-form").classList.remove("hidden");
      const errorBox = document.getElementById("login-error");
      errorBox.textContent = res.message || "Erreur 2FA.";
      errorBox.classList.remove("hidden");
    }
  }

  // --- Синхронизация и загрузка кэша ---
  function loadFromCache() {
    const gradesCache = Storage.getGradesCache();
    if (gradesCache) {
      state.gradesData = gradesCache;
      pickDefaultPeriod();
    }
    state.homeworkList = Storage.getHomeworkCache();
    const ttCache = Storage.getTimetableCache();
    if (ttCache && ttCache.events) {
      state.timetableData = ttCache;
    }
    renderAll();
  }

  async function runFullSync(silent = false) {
    if (state.isSyncing) return;
    state.isSyncing = true;
    const syncBtn = document.getElementById("sync-btn");
    if (syncBtn) syncBtn.classList.add("spinning");

    try {
      const monday = state.ttWeekMonday || getMondayIso();
      const { gradesData, hwData, ttData } = await EDClient.syncAll(monday);
      state.gradesData = gradesData;
      state.homeworkList = hwData;
      state.timetableData = ttData;
      pickDefaultPeriod();
      renderAll();
      if (!silent) showToast("Données mises à jour");
    } catch (err) {
      showToast(err?.message || "Erreur de synchronisation");
    } finally {
      state.isSyncing = false;
      if (syncBtn) syncBtn.classList.remove("spinning");
    }
  }

  function pickDefaultPeriod() {
    const periods = state.gradesData?.periods || [];
    const allGrades = state.gradesData?.grades || [];
    if (!periods.length) return;

    const settings = Storage.getSettings();
    if (
      settings.selectedPeriodCode &&
      periods.some(p => p.code === settings.selectedPeriodCode)
    ) {
      state.selectedPeriodCode = settings.selectedPeriodCode;
      return;
    }

    // Исключаем годовой период ("Année" / A003)
    const realTerms = periods.filter(
      p => !/ann[ée]e/i.test(p.name || "") && p.code !== "A003"
    );
    const pool = realTerms.length ? realTerms : periods;

    // 1. Берём последний период, в котором реально есть оценки
    const termsWithGrades = pool.filter(p =>
      allGrades.some(g => g.periodCode === p.code)
    );
    if (termsWithGrades.length > 0) {
      state.selectedPeriodCode = termsWithGrades[termsWithGrades.length - 1].code;
      return;
    }

    // 2. Иначе первый открытый семестр/триместр
    const openPeriods = pool.filter(p => !p.isClosed);
    const chosen = openPeriods.length ? openPeriods[0] : pool[0];
    state.selectedPeriodCode = chosen.code;
  }

  function getActivePeriodData() {
    const periods = state.gradesData?.periods || [];
    const allGrades = state.gradesData?.grades || [];
    const period = periods.find(p => p.code === state.selectedPeriodCode) || periods[0];
    if (!period) return { period: null, subjects: [], grades: [] };

    const isAnnual = /ann[ée]e/i.test(period.name || "") || period.code === "A003";
    const periodGrades = isAnnual
      ? allGrades
      : allGrades.filter(g => g.periodCode === period.code);

    return {
      period,
      subjects: period.subjects || [],
      grades: periodGrades
    };
  }

  function getMathOptions() {
    const account = Storage.getAccount() || {};
    return {
      className: account.className || "",
      classCode: account.classCode || ""
    };
  }

  // --- Рендер всего интерфейса ---
  function renderAll() {
    renderHomeTab();
    renderGradesTab();
    renderHomeworkTab();
    renderTimetableTab();
  }

  // ==================== 1. ACCUEIL ====================
  function renderHomeTab() {
    const { subjects, grades } = getActivePeriodData();
    const opts = getMathOptions();
    const summary = GradeMath.computePeriodSummary(subjects, grades, opts);

    // 1. Ближайший DS (из ED или ручной)
    const todayIso = toIsoDate(new Date());
    const doneMap = Storage.getLocalDoneHomeworkIds();
    const edDs = state.homeworkList
      .filter(h => h.isDs && h.date >= todayIso && !(h.doneInEd || doneMap[h.id]))
      .map(h => ({ subject: h.subject, title: h.title, date: h.date }));
    const manualDs = Storage.getManualDsList()
      .filter(m => !m.done && m.date >= todayIso)
      .map(m => ({ subject: m.subject, title: m.title, date: m.date }));

    const upcomingDs = [...edDs, ...manualDs].sort((a, b) => a.date.localeCompare(b.date));
    const dsBanner = document.getElementById("home-next-ds");
    if (upcomingDs.length > 0) {
      const next = upcomingDs[0];
      const diffDays = daysUntil(next.date);
      dsBanner.classList.remove("hidden");
      document.getElementById("home-ds-countdown").textContent =
        diffDays === 0 ? "Aujourd'hui" : diffDays === 1 ? "Demain" : `Dans ${diffDays} j.`;

      const cleanTitle =
        next.title && next.title.trim().toLowerCase() !== next.subject.trim().toLowerCase()
          ? `${next.subject} — ${next.title}`
          : next.subject;
      document.getElementById("home-ds-title").textContent = cleanTitle;
      document.getElementById("home-ds-date").textContent = formatDateFr(next.date, true);
    } else {
      dsBanner.classList.add("hidden");
    }

    // 2. Карточки KPI средних баллов
    document.getElementById("kpi-gen-avg").textContent =
      summary.generalAverage !== null ? summary.generalAverage.toFixed(2) : "—";
    document.getElementById("kpi-class-avg").textContent =
      summary.classGeneralAverage !== null ? `Classe : ${summary.classGeneralAverage.toFixed(2)}` : "Classe : —";

    const diffEl = document.getElementById("kpi-gen-diff");
    if (summary.generalDiff !== null) {
      const sign = summary.generalDiff > 0 ? "+" : "";
      diffEl.textContent = `${sign}${summary.generalDiff.toFixed(2)}`;
      diffEl.className = `kpi-diff ${summary.generalDiff >= 0 ? "pos" : "neg"}`;
    } else {
      diffEl.textContent = "—";
      diffEl.className = "kpi-diff neutral";
    }

    // Вторая карточка адаптируется под уровень (1ère/Terminale vs Collège/2nde)
    const secLabel = document.getElementById("kpi-sec-label");
    const secAvg = document.getElementById("kpi-sec-avg");
    const secSub = document.getElementById("kpi-sec-sub");

    if (summary.levelInfo.hasSpe) {
      secLabel.textContent = "Spécialités (SPÉ)";
      secAvg.textContent = summary.speAverage !== null ? summary.speAverage.toFixed(2) : "—";
      secSub.textContent =
        summary.troncCommunAverage !== null
          ? `Tronc commun : ${summary.troncCommunAverage.toFixed(2)}`
          : "Tronc commun : —";
    } else {
      secLabel.textContent = "Meilleure matière";
      if (summary.bestSubject) {
        secAvg.textContent = summary.bestSubject.average.toFixed(2);
        secSub.textContent = summary.bestSubject.name;
      } else {
        secAvg.textContent = "—";
        secSub.textContent = "Aucune note";
      }
    }

    // 3. Расписание на сегодня
    const todayLessonsEl = document.getElementById("home-today-lessons");
    const nowMins = new Date().getHours() * 60 + new Date().getMinutes();
    const todayEvents = (state.timetableData.events || []).filter(ev => {
      if (ev.date !== todayIso) return false;
      const endM = timeToMinutes(ev.endTime);
      return endM === null || endM >= nowMins - 15;
    });

    if (todayEvents.length === 0) {
      todayLessonsEl.innerHTML = `<div class="empty-text">Aucun cours restant aujourd'hui.</div>`;
    } else {
      todayLessonsEl.innerHTML = todayEvents
        .slice(0, 4)
        .map(ev => {
          const statusTag = ev.isCancelled
            ? `<span class="badge badge-danger">ANNULÉ</span>`
            : ev.room
              ? `<span class="badge badge-neutral">Salle ${escapeHtml(ev.room)}</span>`
              : "";
          return `
            <div class="compact-row">
              <div class="compact-row-main">
                <div class="compact-row-title">${escapeHtml(ev.subject)}</div>
                <div class="compact-row-sub">${escapeHtml(ev.startTime)} – ${escapeHtml(ev.endTime)}${ev.teacher ? " • " + escapeHtml(ev.teacher) : ""}</div>
              </div>
              ${statusTag}
            </div>
          `;
        })
        .join("");
    }

    // 4. Последние 4 оценки
    const recentGradesEl = document.getElementById("home-recent-grades");
    const sortedGrades = grades
      .slice()
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));

    if (sortedGrades.length === 0) {
      recentGradesEl.innerHTML = `<div class="empty-text">Aucune note sur cette période.</div>`;
    } else {
      recentGradesEl.innerHTML = sortedGrades
        .slice(0, 4)
        .map(g => {
          const subjLabel = g.subSubjectName
            ? `${g.subjectName} — ${g.subSubjectName}`
            : g.subjectName;
          return `
            <div class="compact-row">
              <div class="compact-row-main">
                <div class="compact-row-title">${escapeHtml(subjLabel)}</div>
                <div class="compact-row-sub">${escapeHtml(g.title)} • ${formatDateFr(g.date)}</div>
              </div>
              <div class="grade-pill">${escapeHtml(g.value)}/${escapeHtml(g.scale)}</div>
            </div>
          `;
        })
        .join("");
    }

    // 5. Ближайшие 4 домашних задания
    const upcomingHwEl = document.getElementById("home-upcoming-hw");
    const todoHw = state.homeworkList
      .filter(h => !(h.doneInEd || doneMap[h.id]) && h.date >= todayIso)
      .sort((a, b) => a.date.localeCompare(b.date));

    if (todoHw.length === 0) {
      upcomingHwEl.innerHTML = `<div class="empty-text">Tous les devoirs sont à jour.</div>`;
    } else {
      upcomingHwEl.innerHTML = todoHw
        .slice(0, 4)
        .map(h => `
          <div class="compact-row">
            <div class="compact-row-main">
              <div class="compact-row-title">${h.isDs ? "DS · " : ""}${escapeHtml(h.subject)}</div>
              <div class="compact-row-sub">${escapeHtml(h.content || h.title)}</div>
            </div>
            <span class="badge badge-neutral">${formatDateFr(h.date)}</span>
          </div>
        `)
        .join("");
    }
  }

  // ==================== 2. NOTES & SIMULATEUR ====================
  function renderGradesTab() {
    const periods = state.gradesData?.periods || [];
    const periodSelect = document.getElementById("period-select");
    periodSelect.innerHTML = periods
      .map(p => `<option value="${escapeHtml(p.code)}" ${p.code === state.selectedPeriodCode ? "selected" : ""}>${escapeHtml(p.name)}</option>`)
      .join("");

    const { subjects, grades } = getActivePeriodData();
    const opts = getMathOptions();
    const summary = GradeMath.computePeriodSummary(subjects, grades, opts);

    // Сводная полоска под селектором
    const stripParts = [];
    if (summary.generalAverage !== null) {
      stripParts.push(`<span>Générale : <strong>${summary.generalAverage.toFixed(2)}</strong></span>`);
    }
    if (summary.classGeneralAverage !== null) {
      stripParts.push(`<span>Classe : <strong>${summary.classGeneralAverage.toFixed(2)}</strong></span>`);
    }
    if (summary.levelInfo.hasSpe && summary.speAverage !== null) {
      stripParts.push(`<span>SPÉ : <strong>${summary.speAverage.toFixed(2)}</strong></span>`);
    }
    if (summary.levelInfo.hasSpe && summary.troncCommunAverage !== null) {
      stripParts.push(`<span>Tronc commun : <strong>${summary.troncCommunAverage.toFixed(2)}</strong></span>`);
    }
    document.getElementById("grades-summary-strip").innerHTML = stripParts.join(" • ");

    // Селекты предметов для What-If и Sniper
    const subjOptionsHtml = summary.subjects
      .map(s => `<option value="${escapeHtml(s.code)}">${escapeHtml(s.name)}</option>`)
      .join("");
    document.getElementById("sim-subject-select").innerHTML = subjOptionsHtml;
    document.getElementById("sniper-subject-select").innerHTML = subjOptionsHtml;

    const renderSubjectCard = s => {
      const speTag = s.isSpe ? `<span class="badge badge-accent">SPÉ</span>` : "";
      const coefText = `Coef ${s.effectiveCoef}`;
      const diffText =
        s.diffFromClass !== null
          ? ` (${s.diffFromClass >= 0 ? "+" : ""}${s.diffFromClass.toFixed(2)})`
          : "";

      // Подпредметы (например, Physique и SVT внутри Enseignement Scientifique)
      const subsHtml =
        Array.isArray(s.subBreakdown) && s.subBreakdown.length > 0
          ? `<div class="subject-subs">
              ${s.subBreakdown
                .map(
                  sub => `
                  <div class="subject-sub-row">
                    <span>${escapeHtml(sub.name)} (${sub.count} note${sub.count > 1 ? "s" : ""})</span>
                    <strong>${sub.average !== null ? sub.average.toFixed(2) : "—"}</strong>
                  </div>
                `
                )
                .join("")}
            </div>`
          : "";

      return `
        <div class="subject-item subject-item-col">
          <div class="subject-main-row">
            <div class="subject-left">
              <div class="subject-name-row">
                <span class="subject-name">${escapeHtml(s.name)}</span>
                ${speTag}
              </div>
              <div class="subject-meta">${coefText} • ${s.countableCount} note(s)${diffText}</div>
            </div>
            <div class="subject-right">
              <div class="subject-avg">${s.average !== null ? s.average.toFixed(2) : "—"}</div>
              <div class="subject-class-avg">${s.classAverage !== null ? "Cl. " + s.classAverage.toFixed(2) : ""}</div>
            </div>
          </div>
          ${subsHtml}
        </div>
      `;
    };

    const subjectsListEl = document.getElementById("subjects-list");
    if (summary.subjects.length === 0) {
      subjectsListEl.innerHTML = `<div class="empty-text">Aucune matière disponible.</div>`;
    } else if (summary.levelInfo.hasSpe) {
      // Для 1ère и Terminale делим на Spécialités и Tronc commun
      const speSubjects = summary.subjects.filter(s => s.isSpe);
      const tcSubjects = summary.subjects.filter(s => !s.isSpe);

      let groupedHtml = "";
      if (speSubjects.length > 0) {
        const speAvgBadge =
          summary.speAverage !== null
            ? `<span class="badge badge-accent">Moy. ${summary.speAverage.toFixed(2)}</span>`
            : "";
        groupedHtml += `
          <div class="subject-group-header">
            <span class="subject-group-title is-accent">Spécialités</span>
            ${speAvgBadge}
          </div>
          ${speSubjects.map(renderSubjectCard).join("")}
        `;
      }

      if (tcSubjects.length > 0) {
        const tcAvgBadge =
          summary.troncCommunAverage !== null
            ? `<span class="badge badge-neutral">Moy. ${summary.troncCommunAverage.toFixed(2)}</span>`
            : "";
        groupedHtml += `
          <div class="subject-group-header is-secondary">
            <span class="subject-group-title">Tronc commun</span>
            ${tcAvgBadge}
          </div>
          ${tcSubjects.map(renderSubjectCard).join("")}
        `;
      }

      subjectsListEl.innerHTML = groupedHtml;
    } else {
      subjectsListEl.innerHTML = summary.subjects.map(renderSubjectCard).join("");
    }

    // Все оценки периода
    const sortedGrades = grades.slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
    document.getElementById("grades-count-badge").textContent = String(sortedGrades.length);

    const allGradesEl = document.getElementById("all-grades-list");
    if (sortedGrades.length === 0) {
      allGradesEl.innerHTML = `<div class="empty-text">Aucune note enregistrée.</div>`;
    } else {
      allGradesEl.innerHTML = sortedGrades
        .map(g => {
          const subjLabel = g.subSubjectName
            ? `${g.subjectName} — ${g.subSubjectName}`
            : g.subjectName;
          const metaParts = [
            formatDateFr(g.date),
            `Coef ${g.coef}`,
            g.classAvg !== null ? `Cl. ${g.classAvg}` : ""
          ].filter(Boolean);

          return `
            <div class="grade-item">
              <div class="grade-item-left">
                <div class="grade-item-subj">${escapeHtml(subjLabel)}</div>
                <div class="grade-item-title">${escapeHtml(g.title)}</div>
                <div class="grade-item-meta">${metaParts.join(" • ")}</div>
              </div>
              <div class="grade-pill">${escapeHtml(g.value)}/${escapeHtml(g.scale)}</div>
            </div>
          `;
        })
        .join("");
    }

    renderTrajectoryChart();
  }

  function renderTrajectoryChart() {
    const canvas = document.getElementById("trajectory-canvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");

    const { subjects, grades } = getActivePeriodData();
    const points = GradeMath.buildAverageTrajectory(subjects, grades, getMathOptions());

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(rect.width, 280);
    const height = 150;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);

    const styles = getComputedStyle(document.documentElement);
    const colorAccent = styles.getPropertyValue("--accent").trim() || "#8b5cf6";
    const colorMuted = styles.getPropertyValue("--muted").trim() || "#828294";
    const colorBorder = styles.getPropertyValue("--border").trim() || "rgba(255,255,255,0.08)";

    ctx.clearRect(0, 0, width, height);

    const trendBadge = document.getElementById("trajectory-trend");
    if (points.length < 2) {
      trendBadge.textContent = "Données insuffisantes";
      ctx.fillStyle = colorMuted;
      ctx.font = "12px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Ajoute au moins 2 dates de notes pour afficher la courbe", width / 2, height / 2);
      return;
    }

    const firstVal = points[0].average;
    const lastVal = points[points.length - 1].average;
    const delta = GradeMath.round2(lastVal - firstVal);
    trendBadge.textContent = `${delta >= 0 ? "+" : ""}${delta.toFixed(2)} pts`;

    const vals = points.map(p => p.average);
    const minVal = Math.max(0, Math.floor(Math.min(...vals) - 1));
    const maxVal = Math.min(20, Math.ceil(Math.max(...vals) + 1));
    const range = Math.max(1, maxVal - minVal);

    const padLeft = 32;
    const padRight = 14;
    const padTop = 16;
    const padBottom = 22;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    ctx.strokeStyle = colorBorder;
    ctx.lineWidth = 1;
    ctx.fillStyle = colorMuted;
    ctx.font = "10px sans-serif";
    ctx.textAlign = "right";

    for (let i = 0; i <= 2; i++) {
      const ratio = i / 2;
      const y = padTop + plotH * ratio;
      const valLabel = (maxVal - range * ratio).toFixed(1);
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(width - padRight, y);
      ctx.stroke();
      ctx.fillText(valLabel, padLeft - 6, y + 3);
    }

    ctx.strokeStyle = colorAccent;
    ctx.lineWidth = 2;
    ctx.lineJoin = "round";
    ctx.beginPath();

    const coords = points.map((pt, idx) => {
      const x = padLeft + (idx / (points.length - 1)) * plotW;
      const y = padTop + ((maxVal - pt.average) / range) * plotH;
      return { x, y, pt };
    });

    coords.forEach((c, i) => {
      if (i === 0) ctx.moveTo(c.x, c.y);
      else ctx.lineTo(c.x, c.y);
    });
    ctx.stroke();

    ctx.fillStyle = colorAccent;
    coords.forEach(c => {
      ctx.beginPath();
      ctx.arc(c.x, c.y, 2.8, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  function updateSimulationUi() {
    const { subjects, grades } = getActivePeriodData();
    const tagsEl = document.getElementById("sim-virtual-list");
    const resBox = document.getElementById("sim-result-box");

    tagsEl.innerHTML = state.virtualGrades
      .map(
        (vg, idx) => `
        <span class="v-tag">
          ${escapeHtml(vg.subjectName)}: <strong>${vg.value}/${vg.scale}</strong> (c.${vg.coef})
          <button type="button" data-remove-sim="${idx}">×</button>
        </span>
      `
      )
      .join("");

    if (state.virtualGrades.length === 0) {
      resBox.classList.add("hidden");
      return;
    }

    const sim = GradeMath.simulateWhatIf(subjects, grades, state.virtualGrades, getMathOptions());
    resBox.classList.remove("hidden");
    const sign = sim.deltaGeneral > 0 ? "+" : "";
    resBox.innerHTML = `Nouvelle moyenne simulée : <strong>${sim.simulatedGeneral?.toFixed(2) ?? "—"}</strong> (${sign}${sim.deltaGeneral?.toFixed(2) ?? "0.00"})`;
  }

  // ==================== 3. DEVOIRS & DS ====================
  function renderHomeworkTab() {
    const doneMap = Storage.getLocalDoneHomeworkIds();
    const manualDs = Storage.getManualDsList();

    const combined = [
      ...state.homeworkList.map(h => ({
        ...h,
        isManual: false,
        isCompleted: Boolean(h.doneInEd || doneMap[h.id])
      })),
      ...manualDs.map(m => ({
        id: m.id,
        date: m.date,
        subject: m.subject,
        title: m.title,
        content: "",
        isDs: true,
        isManual: true,
        isCompleted: Boolean(m.done),
        checklist: m.checklist || [],
        files: []
      }))
    ];

    const filtered = combined
      .filter(item => {
        if (state.hwFilter === "done") return item.isCompleted;
        if (state.hwFilter === "ds") return item.isDs && !item.isCompleted;
        return !item.isCompleted;
      })
      .sort((a, b) => String(a.date).localeCompare(String(b.date)));

    const listEl = document.getElementById("homework-list");
    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="card empty-text">Aucun élément dans cette catégorie.</div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map(item => {
        const filesHtml = (item.files || [])
          .map(
            f => `
            <button type="button" class="file-chip" data-dl-id="${escapeHtml(f.id)}" data-dl-type="${escapeHtml(f.type)}" data-dl-name="${escapeHtml(f.name)}">
              ${escapeHtml(f.name)}
            </button>
          `
          )
          .join("");

        const checklistHtml =
          item.isManual && item.checklist?.length
            ? `<div class="ds-checklist">
                ${item.checklist
                  .map(
                    c => `
                    <label class="ds-chk-row">
                      <input type="checkbox" ${c.done ? "checked" : ""} data-mds-id="${item.id}" data-chk-id="${c.id}" />
                      <span>${escapeHtml(c.text)}</span>
                    </label>
                  `
                  )
                  .join("")}
              </div>`
            : "";

        const deleteBtn = item.isManual
          ? `<button type="button" class="link-btn hw-delete-btn" data-del-mds="${item.id}">Supprimer</button>`
          : "";

        return `
          <article class="hw-card ${item.isDs ? "is-ds" : ""} ${item.isCompleted ? "is-done" : ""}">
            <div class="hw-top">
              <input
                type="checkbox"
                class="hw-checkbox"
                ${item.isCompleted ? "checked" : ""}
                data-toggle-hw="${escapeHtml(item.id)}"
                data-is-manual="${item.isManual ? "1" : "0"}"
              />
              <div class="hw-body">
                <div class="hw-header-row">
                  <span class="hw-subject">${item.isDs ? "DS · " : ""}${escapeHtml(item.subject)}</span>
                  <span class="hw-date">${formatDateFr(item.date, true)}</span>
                </div>
                <div class="hw-content">${escapeHtml(item.content || item.title)}</div>
                ${filesHtml ? `<div class="hw-files">${filesHtml}</div>` : ""}
                ${checklistHtml}
                ${deleteBtn ? `<div class="hw-delete-row">${deleteBtn}</div>` : ""}
              </div>
            </div>
          </article>
        `;
      })
      .join("");
  }

  // ==================== 4. EMPLOI DU TEMPS ====================
  function renderTimetableTab() {
    if (!state.ttWeekMonday) {
      state.ttWeekMonday = getMondayIso();
    }
    const todayIso = toIsoDate(new Date());
    if (!state.ttSelectedDate) {
      const dayOfWeek = new Date().getDay();
      state.ttSelectedDate = dayOfWeek === 0 ? state.ttWeekMonday : todayIso;
    }

    const saturdayIso = addDaysIso(state.ttWeekMonday, 5);
    const weekLabelEl = document.getElementById("tt-today-btn");
    if (weekLabelEl) {
      weekLabelEl.textContent =
        `Semaine du ${formatDateFr(state.ttWeekMonday)} au ${formatDateFr(saturdayIso)}`;
    }

    const dayNames = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam"];
    const stripEl = document.getElementById("tt-days-strip");
    stripEl.innerHTML = dayNames
      .map((label, idx) => {
        const dIso = addDaysIso(state.ttWeekMonday, idx);
        const dayNum = dIso.slice(8, 10);
        const isActive = dIso === state.ttSelectedDate;
        const isToday = dIso === todayIso;
        return `
          <button type="button" class="day-pill ${isActive ? "active" : ""} ${isToday ? "is-today" : ""}" data-tt-day="${dIso}">
            <span class="day-pill-name">${label}</span>
            <span class="day-pill-num">${dayNum}</span>
          </button>
        `;
      })
      .join("");

    const dayEvents = (state.timetableData.events || []).filter(
      ev => ev.date === state.ttSelectedDate
    );

    const lessonsEl = document.getElementById("tt-lessons-list");
    if (dayEvents.length === 0) {
      lessonsEl.innerHTML = `<div class="card empty-text">Aucun cours prévu ce jour.</div>`;
      return;
    }

    let html = "";
    for (let i = 0; i < dayEvents.length; i++) {
      const ev = dayEvents[i];
      if (i > 0) {
        const prevEnd = timeToMinutes(dayEvents[i - 1].endTime);
        const currStart = timeToMinutes(ev.startTime);
        if (prevEnd !== null && currStart !== null && currStart - prevEnd >= 35) {
          const gapMins = currStart - prevEnd;
          const h = Math.floor(gapMins / 60);
          const m = gapMins % 60;
          const gapStr = h > 0 ? `${h}h${m > 0 ? String(m).padStart(2, "0") : ""}` : `${m} min`;
          html += `<div class="gap-pill">Pause / Permanence (${gapStr})</div>`;
        }
      }

      const cardClass = ev.isCancelled ? "cancelled" : ev.isModified ? "modified" : "";
      const badgeHtml = ev.isCancelled
        ? `<span class="badge badge-danger">ANNULÉ</span>`
        : ev.isModified
          ? `<span class="badge badge-warn">MODIFIÉ</span>`
          : ev.room
            ? `<span class="badge badge-neutral">Salle ${escapeHtml(ev.room)}</span>`
            : "";

      html += `
        <div class="lesson-card ${cardClass}">
          <div class="lesson-time">
            <span>${escapeHtml(ev.startTime)}</span>
            <span>${escapeHtml(ev.endTime)}</span>
          </div>
          <div class="lesson-info">
            <div class="lesson-subj-row">
              <span class="lesson-subj">${escapeHtml(ev.subject)}</span>
              ${badgeHtml}
            </div>
            <div class="lesson-meta">${escapeHtml(ev.teacher || "")}</div>
          </div>
        </div>
      `;
    }

    lessonsEl.innerHTML = html;
  }

  async function changeTimetableWeek(offsetWeeks) {
    const base = state.ttWeekMonday || getMondayIso();
    state.ttWeekMonday = addDaysIso(base, offsetWeeks * 7);
    state.ttSelectedDate = state.ttWeekMonday;
    renderTimetableTab();

    const account = Storage.getAccount();
    if (account?.id) {
      try {
        state.timetableData = await EDClient.fetchTimetable(account.id, state.ttWeekMonday);
        renderTimetableTab();
      } catch {
        showToast("Impossible de charger cette semaine");
      }
    }
  }

  // --- Инициализация событий ---
  function bindEvents() {
    document.getElementById("auth-go-login-btn")?.addEventListener("click", () => {
      document.getElementById("auth-step-welcome")?.classList.add("hidden");
      document.getElementById("auth-step-login")?.classList.remove("hidden");
    });

    document.getElementById("auth-back-btn")?.addEventListener("click", () => {
      document.getElementById("auth-step-login")?.classList.add("hidden");
      document.getElementById("auth-step-welcome")?.classList.remove("hidden");
    });

    document.getElementById("login-form")?.addEventListener("submit", handleLoginSubmit);

    document.getElementById("toggle-password-btn")?.addEventListener("click", () => {
      const input = document.getElementById("login-password");
      const iconOff = document.getElementById("eye-icon-off");
      const iconOn = document.getElementById("eye-icon-on");
      if (!input) return;
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      iconOff?.classList.toggle("hidden", show);
      iconOn?.classList.toggle("hidden", !show);
    });

    document.getElementById("twofa-cancel-btn")?.addEventListener("click", () => {
      document.getElementById("twofa-box").classList.add("hidden");
      document.getElementById("login-form").classList.remove("hidden");
      state.pendingLoginCreds = null;
    });

    document.getElementById("sync-btn")?.addEventListener("click", () => runFullSync(false));

    document.querySelectorAll("[data-tab]").forEach(btn => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });
    document.querySelectorAll("[data-nav]").forEach(btn => {
      btn.addEventListener("click", () => switchTab(btn.dataset.nav));
    });

    document.querySelectorAll("[data-open-about]").forEach(btn => {
      btn.addEventListener("click", () => openModal("about-modal"));
    });
    document.querySelectorAll("[data-close-modal]").forEach(btn => {
      btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
    });

    document.getElementById("logout-btn")?.addEventListener("click", () => {
      Storage.clearAllUserData();
      closeModal("about-modal");
      showAuthScreen();
      showToast("Déconnecté");
    });

    document.getElementById("period-select")?.addEventListener("change", e => {
      state.selectedPeriodCode = e.target.value;
      state.virtualGrades = [];
      Storage.updateSettings({ selectedPeriodCode: state.selectedPeriodCode });
      renderGradesTab();
      renderHomeTab();
      updateSimulationUi();
    });

    document.getElementById("sim-add-btn")?.addEventListener("click", () => {
      const subjSelect = document.getElementById("sim-subject-select");
      const val = Number(document.getElementById("sim-grade-val").value);
      const scale = Number(document.getElementById("sim-grade-scale").value) || 20;
      const coef = Number(document.getElementById("sim-grade-coef").value) || 1;
      if (!Number.isFinite(val) || val < 0 || val > scale) {
        showToast("Note invalide");
        return;
      }
      state.virtualGrades.push({
        subjectCode: subjSelect.value,
        subjectName: subjSelect.options[subjSelect.selectedIndex]?.text || subjSelect.value,
        value: val,
        scale,
        coef
      });
      document.getElementById("sim-grade-val").value = "";
      updateSimulationUi();
    });

    document.getElementById("sim-clear-btn")?.addEventListener("click", () => {
      state.virtualGrades = [];
      updateSimulationUi();
    });

    document.getElementById("sim-virtual-list")?.addEventListener("click", e => {
      const rmBtn = e.target.closest("[data-remove-sim]");
      if (!rmBtn) return;
      state.virtualGrades.splice(Number(rmBtn.dataset.removeSim), 1);
      updateSimulationUi();
    });

    document.getElementById("sniper-calc-btn")?.addEventListener("click", () => {
      const { subjects, grades } = getActivePeriodData();
      const subjectCode = document.getElementById("sniper-subject-select").value;
      const targetAverage = Number(document.getElementById("sniper-target-avg").value);
      const targetScope = document.getElementById("sniper-scope-select").value;
      const coef = Number(document.getElementById("sniper-coef").value) || 1;

      if (!Number.isFinite(targetAverage) || targetAverage <= 0 || targetAverage > 20) {
        showToast("Entre une moyenne cible entre 0 et 20");
        return;
      }

      const res = GradeMath.calculateSniperTarget({
        subjects,
        grades,
        subjectCode,
        targetAverage,
        targetScope,
        coef,
        scale: 20,
        options: getMathOptions()
      });

      const box = document.getElementById("sniper-result-box");
      box.classList.remove("hidden");
      if (res.isAlreadyReached) {
        box.textContent = "Objectif déjà atteint.";
      } else if (!res.possible) {
        box.textContent = `Impossible en un seul devoir (il faudrait ${res.neededGrade}/20).`;
      } else {
        box.innerHTML = `Note requise (coef ${coef}) : <strong>${res.neededGrade}/20</strong>`;
      }
    });

    document.querySelectorAll("#hw-filter-group .seg-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        state.hwFilter = btn.dataset.hwFilter;
        document.querySelectorAll("#hw-filter-group .seg-btn").forEach(b => {
          b.classList.toggle("active", b === btn);
        });
        renderHomeworkTab();
      });
    });

    document.getElementById("homework-list")?.addEventListener("click", async e => {
      const dlBtn = e.target.closest("[data-dl-id]");
      if (dlBtn) {
        showToast("Téléchargement...");
        const ok = await EDClient.downloadAttachment(
          dlBtn.dataset.dlId,
          dlBtn.dataset.dlType,
          dlBtn.dataset.dlName
        );
        if (!ok) showToast("Erreur lors du téléchargement");
        return;
      }

      const delBtn = e.target.closest("[data-del-mds]");
      if (delBtn) {
        Storage.deleteManualDs(delBtn.dataset.delMds);
        renderHomeworkTab();
        renderHomeTab();
      }
    });

    document.getElementById("homework-list")?.addEventListener("change", async e => {
      const hwChk = e.target.closest("[data-toggle-hw]");
      if (hwChk) {
        const id = hwChk.dataset.toggleHw;
        const isManual = hwChk.dataset.isManual === "1";
        if (isManual) {
          Storage.toggleManualDsDone(id);
        } else {
          const account = Storage.getAccount();
          if (account?.id) {
            await EDClient.setHomeworkDone(account.id, id, hwChk.checked);
          } else {
            Storage.toggleLocalHomeworkDone(id, hwChk.checked);
          }
        }
        renderHomeworkTab();
        renderHomeTab();
        return;
      }

      const subChk = e.target.closest("[data-mds-id]");
      if (subChk) {
        Storage.toggleManualDsChecklistItem(subChk.dataset.mdsId, subChk.dataset.chkId);
      }
    });

    document.getElementById("open-add-ds-btn")?.addEventListener("click", () => {
      document.getElementById("ds-date-input").value = toIsoDate(new Date());
      openModal("add-ds-modal");
    });

    document.getElementById("add-ds-form")?.addEventListener("submit", e => {
      e.preventDefault();
      const subject = document.getElementById("ds-subject-input").value.trim();
      const title = document.getElementById("ds-title-input").value.trim();
      const date = document.getElementById("ds-date-input").value;
      const rawChecklist = document.getElementById("ds-checklist-input").value;
      const checklist = rawChecklist
        .split(",")
        .map(s => s.trim())
        .filter(Boolean);

      Storage.addManualDs({ subject, title, date, checklist });
      e.target.reset();
      closeModal("add-ds-modal");
      renderHomeworkTab();
      renderHomeTab();
      showToast("DS ajouté");
    });

    document.getElementById("tt-prev-week")?.addEventListener("click", () => changeTimetableWeek(-1));
    document.getElementById("tt-next-week")?.addEventListener("click", () => changeTimetableWeek(1));
    document.getElementById("tt-today-btn")?.addEventListener("click", () => {
      state.ttWeekMonday = getMondayIso();
      state.ttSelectedDate = toIsoDate(new Date());
      changeTimetableWeek(0);
    });

    document.getElementById("tt-days-strip")?.addEventListener("click", e => {
      const pill = e.target.closest("[data-tt-day]");
      if (!pill) return;
      state.ttSelectedDate = pill.dataset.ttDay;
      renderTimetableTab();
    });

    window.Capacitor?.Plugins?.App?.addListener("backButton", () => {
      const openModals = document.querySelectorAll(".modal-backdrop:not(.hidden)");
      if (openModals.length > 0) {
        openModals.forEach(m => m.classList.add("hidden"));
        return;
      }

      const authScreen = document.getElementById("auth-screen");
      const loginStep = document.getElementById("auth-step-login");
      if (
        authScreen &&
        !authScreen.classList.contains("hidden") &&
        loginStep &&
        !loginStep.classList.contains("hidden")
      ) {
        loginStep.classList.add("hidden");
        document.getElementById("auth-step-welcome")?.classList.remove("hidden");
        return;
      }

      if (state.activeTab !== "home") {
        switchTab("home");
      } else {
        window.Capacitor?.Plugins?.App?.exitApp();
      }
    });
  }

  // --- Старт приложения ---
  async function init() {
    bindEvents();

    state.ttWeekMonday = getMondayIso();
    const account = Storage.getAccount();

    if (account && account.id) {
      showAppShell(account);
      loadFromCache();
      runFullSync(true);
    } else {
      showAuthScreen();
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();

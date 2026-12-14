/**
 * DirecteZero Mobile — Математика оценок (порт backend/grade_math.py)
 * Поддержка: Collège (6e-3e), Seconde, Première, Terminale + режимы весов ED / Bac
 */

const GradeMath = (() => {
  const NUMERIC_STATUS_CODES = new Set([
    "", "0", "note", "valide", "validé", "noted"
  ]);

  const NON_NUMERIC_STATUS_CODES = new Set([
    "abs", "absent", "disp", "dispense", "dispensé",
    "ne", "non evalue", "non évalué", "non_evalue",
    "nn", "non note", "non noté", "non_note",
    "inapt", "inapte", "def", "defaillant", "défaillant",
    "nr", "non rendu", "non_rendu"
  ]);

  // Ключевые слова для распознавания специальностей (SPÉ) в 1ère и Terminale
  const SPE_KEYWORDS = [
    "specialite", "spécialité", "spe ", "spé ", "(spe)", "(spé)",
    "numerique et sc.inform", "nsi",
    "sciences economiques et sociales", "ses",
    "histoire-geographie, geopolitique", "hggsp",
    "humanites, litterature et philosophie", "hlp",
    "sciences de la vie et de la terre", "svt",
    "physique-chimie", "sciences de l'ingenieur", "biologie-ecologie",
    "llcer", "langues, litteratures et cultures etrangeres",
    "litterature et langues et cultures de l'antiquite", "llca",
    "education physique, pratiques et culture sportives", "eppcs",
    "arts plastiques", "cinema-audiovisuel", "theatre", "musique"
  ];

  // Исключения, которые в 1ère/Terminale относятся к Tronc Commun, если не помечены как SPÉ
  const TRONC_COMMUN_STRICT = [
    "enseignement scientifique",
    "education physique et sportive",
    "eps",
    "enseignement moral et civique",
    "emc",
    "francais",
    "français",
    "philosophie",
    "histoire-geographie",
    "histoire-géographie"
  ];

  function normalizeText(str) {
    return String(str || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim();
  }

  function parseNumber(val) {
    if (val === null || val === undefined || val === "") return null;
    if (typeof val === "number") return Number.isFinite(val) ? val : null;
    const cleaned = String(val).trim().replace(",", ".");
    if (!cleaned) return null;
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : null;
  }

  function round2(num) {
    if (num === null || num === undefined || !Number.isFinite(num)) return null;
    return Math.round((num + Number.EPSILON) * 100) / 100;
  }

  /**
   * Определяет уровень обучения по названию/коду класса из ED
   * Возвращает: { level: 'college' | 'seconde' | 'premiere' | 'terminale', label: string, hasSpe: boolean }
   */
  function detectSchoolLevel(className = "", classCode = "") {
    const raw = `${className} ${classCode}`.trim();
    const norm = normalizeText(raw);

    // Terminale (Tle, Term, T1, TG2, TSTI2D...)
    if (
      /\b(terminale|term|tle)\b/.test(norm) ||
      /^t[0-9a-z]{1,4}\b/.test(norm) ||
      /\btg\d*\b/.test(norm)
    ) {
      return { level: "terminale", label: "Terminale", hasSpe: true };
    }

    // Première (1ere, 1re, 1G2, 1S, 1STI...)
    if (
      /\b(premiere|1ere|1re|1er)\b/.test(norm) ||
      /^1[gse]\d*\b/.test(norm) ||
      /\b1g\d*\b/.test(norm)
    ) {
      return { level: "premiere", label: "Première", hasSpe: true };
    }

    // Seconde (2nde, 2de, 2D4, 2GT...)
    if (
      /\b(seconde|2nde|2de|2nd)\b/.test(norm) ||
      /^2[dg]\d*\b/.test(norm) ||
      /\b2gt\d*\b/.test(norm)
    ) {
      return { level: "seconde", label: "Seconde", hasSpe: false };
    }

    // Collège (6e, 5e, 4e, 3e, 6eme...)
    const collegeMatch = norm.match(/\b([3456])(e|eme|ieme)\b/) || norm.match(/^([3456])[a-z]\d*\b/);
    if (collegeMatch) {
      return {
        level: "college",
        label: `Collège (${collegeMatch[1]}e)`,
        hasSpe: false
      };
    }

    // По умолчанию (если класс не указан)
    return { level: "lycee_other", label: className || "Lycée", hasSpe: false };
  }

  /**
   * Проверяет, является ли предмет специальностью (SPÉ)
   */
  function isSubjectSpe(subject, levelInfo, customSpeCodes = []) {
    if (!levelInfo || !levelInfo.hasSpe) return false;

    const code = String(subject.code || subject.codeMatiere || "");
    if (Array.isArray(customSpeCodes) && customSpeCodes.includes(code)) {
      return true;
    }

    const nameNorm = normalizeText(subject.name || subject.discipline || "");
    const groupNorm = normalizeText(subject.group || subject.groupe || "");

    // Явная метка из API ÉcoleDirecte
    if (
      nameNorm.includes("specialite") ||
      groupNorm.includes("specialite") ||
      /\bspe\b/.test(nameNorm)
    ) {
      return true;
    }

    // Исключаем базовые предметы Tronc Commun (кроме Maths, т.к. в 1ère/Tle Maths — это SPÉ, если не "Maths spécifiques")
    if (nameNorm.includes("mathematiques") && !nameNorm.includes("specifique")) {
      return true;
    }

    for (const tc of TRONC_COMMUN_STRICT) {
      if (nameNorm === tc || nameNorm.startsWith(tc + " ")) {
        return false;
      }
    }

    for (const kw of SPE_KEYWORDS) {
      if (nameNorm.includes(kw)) return true;
    }

    return false;
  }

  /**
   * Возвращает коэффициент предмета с учётом выбранного режима ('ed' или 'bac')
   */
  function getEffectiveSubjectCoef(subject, levelInfo, weightMode = "ed", isSpe = false) {
    const apiCoef = parseNumber(subject.coef ?? subject.discipline_coef);
    const validApiCoef = apiCoef !== null && apiCoef > 0 ? apiCoef : 1;

    if (weightMode !== "bac" || !levelInfo || !levelInfo.hasSpe) {
      return validApiCoef;
    }

    const nameNorm = normalizeText(subject.name || subject.discipline || "");

    if (levelInfo.level === "premiere") {
      if (isSpe) return 8;
      if (nameNorm.includes("francais")) return 10; // EAF (5 écrit + 5 oral)
      if (nameNorm.includes("emc") || nameNorm.includes("moral et civique")) return 1;
      return 6; // Tronc commun contrôle continu
    }

    if (levelInfo.level === "terminale") {
      if (isSpe) return 16;
      if (nameNorm.includes("philosophie")) return 8;
      if (nameNorm.includes("emc") || nameNorm.includes("moral et civique")) return 1;
      return 6;
    }

    return validApiCoef;
  }

  /**
   * Проверяет, учитывается ли конкретная оценка в расчёте
   */
  function isGradeCountable(grade) {
    if (!grade) return false;
    if (grade.nonSignificatif === true || grade.isNonSignificatif === true) return false;

    const status = normalizeText(grade.status || grade.valeur || "");
    if (NON_NUMERIC_STATUS_CODES.has(status)) return false;

    const val = parseNumber(grade.value ?? grade.valeur);
    const scale = parseNumber(grade.scale ?? grade.noteSur);
    const coef = parseNumber(grade.coef ?? grade.coefficient);

    if (val === null || scale === null || scale <= 0) return false;
    if (coef !== null && coef <= 0) return false;

    if (status && !NUMERIC_STATUS_CODES.has(status) && parseNumber(status) === null) {
      return false;
    }

    return true;
  }

  /**
   * Переводит оценку в формат /20
   */
  function gradeTo20(grade) {
    if (!isGradeCountable(grade)) return null;
    const val = parseNumber(grade.value ?? grade.valeur);
    const scale = parseNumber(grade.scale ?? grade.noteSur);
    return (val / scale) * 20;
  }

  /**
   * Считает среднюю по списку оценок одного предмета
   */
  function computeSubjectAverage(grades) {
    let weightedSum = 0;
    let totalCoef = 0;

    for (const g of grades) {
      const val20 = gradeTo20(g);
      if (val20 === null) continue;
      const coef = parseNumber(g.coef ?? g.coefficient) ?? 1;
      weightedSum += val20 * coef;
      totalCoef += coef;
    }

    if (totalCoef <= 0) return null;
    return weightedSum / totalCoef;
  }

  /**
   * Главный расчёт по периоду (триместру / семестру)
   * options: { className, classCode, weightMode: 'ed' | 'bac', customSpeCodes: [] }
   */
  function computePeriodSummary(subjects = [], grades = [], options = {}) {
    const levelInfo = detectSchoolLevel(options.className, options.classCode);
    const weightMode = options.weightMode || "ed";
    const customSpeCodes = options.customSpeCodes || [];

    // Группируем оценки по коду предмета (или названию)
    const gradesBySubject = new Map();
    for (const g of grades) {
      const key = String(g.subjectCode || g.codeMatiere || g.subjectName || "OTHER");
      if (!gradesBySubject.has(key)) gradesBySubject.set(key, []);
      gradesBySubject.get(key).push(g);
    }

    // Собираем полный список предметов из subjects + любых предметов из grades, которых не было в списке
    const subjectMap = new Map();
    for (const s of subjects) {
      const key = String(s.code || s.codeMatiere || s.name);
      subjectMap.set(key, {
        code: key,
        name: s.name || s.discipline || key,
        group: s.group || s.groupe || "",
        apiCoef: parseNumber(s.coef ?? s.discipline_coef) ?? 1,
        apiStudentAvg: parseNumber(s.studentAvg ?? s.moyenne),
        apiClassAvg: parseNumber(s.classAvg ?? s.moyenneClasse),
        apiMinAvg: parseNumber(s.minAvg ?? s.moyenneMin),
        apiMaxAvg: parseNumber(s.maxAvg ?? s.moyenneMax),
        teachers: s.teachers || []
      });
    }

    for (const [key, gList] of gradesBySubject.entries()) {
      if (!subjectMap.has(key)) {
        const first = gList[0] || {};
        subjectMap.set(key, {
          code: key,
          name: first.subjectName || first.libelleMatiere || key,
          group: "",
          apiCoef: 1,
          apiStudentAvg: null,
          apiClassAvg: null,
          apiMinAvg: null,
          apiMaxAvg: null,
          teachers: []
        });
      }
    }

    const enrichedSubjects = [];
    let genWeightedSum = 0, genCoefSum = 0;
    let classWeightedSum = 0, classCoefSum = 0;
    let speWeightedSum = 0, speCoefSum = 0;
    let tcWeightedSum = 0, tcCoefSum = 0;

    for (const subj of subjectMap.values()) {
      const subjGrades = gradesBySubject.get(subj.code) || [];
      const countableGrades = subjGrades.filter(isGradeCountable);

      // Если есть оценки — считаем точно по ним; если оценок нет, но ED отдал среднюю предмета — берём её
      let computedAvg = computeSubjectAverage(subjGrades);
      if (computedAvg === null && subj.apiStudentAvg !== null) {
        computedAvg = subj.apiStudentAvg;
      }

      // Средняя класса по предмету: из API или по средним класса в оценках
      let classAvg = subj.apiClassAvg;
      if (classAvg === null && countableGrades.length > 0) {
        let cSum = 0, cCoef = 0;
        for (const g of countableGrades) {
          const cg = parseNumber(g.classAvg ?? g.moyenneClasse);
          const sc = parseNumber(g.scale ?? g.noteSur);
          const cf = parseNumber(g.coef ?? g.coefficient) ?? 1;
          if (cg !== null && sc && sc > 0) {
            cSum += ((cg / sc) * 20) * cf;
            cCoef += cf;
          }
        }
        if (cCoef > 0) classAvg = cSum / cCoef;
      }

      const isSpe = isSubjectSpe(subj, levelInfo, customSpeCodes);
      const effectiveCoef = getEffectiveSubjectCoef(subj, levelInfo, weightMode, isSpe);

      if (computedAvg !== null) {
        genWeightedSum += computedAvg * effectiveCoef;
        genCoefSum += effectiveCoef;

        if (levelInfo.hasSpe) {
          if (isSpe) {
            speWeightedSum += computedAvg * effectiveCoef;
            speCoefSum += effectiveCoef;
          } else {
            tcWeightedSum += computedAvg * effectiveCoef;
            tcCoefSum += effectiveCoef;
          }
        }
      }

      if (classAvg !== null) {
        classWeightedSum += classAvg * effectiveCoef;
        classCoefSum += effectiveCoef;
      }

      enrichedSubjects.push({
        ...subj,
        grades: subjGrades,
        countableCount: countableGrades.length,
        average: round2(computedAvg),
        classAverage: round2(classAvg),
        diffFromClass: (computedAvg !== null && classAvg !== null) ? round2(computedAvg - classAvg) : null,
        isSpe,
        effectiveCoef
      });
    }

    // Сортировка: сначала SPÉ (если 1ère/Terminale), затем по алфавиту
    enrichedSubjects.sort((a, b) => {
      if (a.isSpe !== b.isSpe) return a.isSpe ? -1 : 1;
      return a.name.localeCompare(b.name, "fr");
    });

    const generalAverage = genCoefSum > 0 ? round2(genWeightedSum / genCoefSum) : null;
    const classGeneralAverage = classCoefSum > 0 ? round2(classWeightedSum / classCoefSum) : null;
    const speAverage = speCoefSum > 0 ? round2(speWeightedSum / speCoefSum) : null;
    const troncCommunAverage = tcCoefSum > 0 ? round2(tcWeightedSum / tcCoefSum) : null;

    // Лучший предмет (полезно для Collège и Seconde)
    const ranked = enrichedSubjects.filter(s => s.average !== null).sort((a, b) => b.average - a.average);
    const bestSubject = ranked.length > 0 ? ranked[0] : null;

    return {
      levelInfo,
      weightMode,
      generalAverage,
      classGeneralAverage,
      generalDiff: (generalAverage !== null && classGeneralAverage !== null)
        ? round2(generalAverage - classGeneralAverage)
        : null,
      speAverage,
      troncCommunAverage,
      bestSubject,
      subjects: enrichedSubjects
    };
  }

  /**
   * Симулятор What-If: добавляет виртуальные оценки и пересчитывает среднюю
   */
  function simulateWhatIf(subjects, grades, virtualGrades = [], options = {}) {
    const baseline = computePeriodSummary(subjects, grades, options);
    const simulatedGrades = [
      ...grades,
      ...virtualGrades.map((vg, idx) => ({
        id: `sim_${idx}`,
        subjectCode: vg.subjectCode,
        subjectName: vg.subjectName,
        value: vg.value,
        scale: vg.scale || 20,
        coef: vg.coef || 1,
        isSimulated: true
      }))
    ];
    const simulated = computePeriodSummary(subjects, simulatedGrades, options);

    return {
      baselineGeneral: baseline.generalAverage,
      simulatedGeneral: simulated.generalAverage,
      deltaGeneral: (baseline.generalAverage !== null && simulated.generalAverage !== null)
        ? round2(simulated.generalAverage - baseline.generalAverage)
        : null,
      simulatedSummary: simulated
    };
  }

  /**
   * Sniper: какую оценку (по шкале `scale` с коэффициентом `coef`) нужно получить по предмету `subjectCode`,
   * чтобы общая средняя (или средняя по предмету) достигла `targetAverage`
   */
  function calculateSniperTarget({
    subjects,
    grades,
    subjectCode,
    targetAverage,
    targetScope = "general", // 'general' или 'subject'
    coef = 1,
    scale = 20,
    options = {}
  }) {
    const currentSummary = computePeriodSummary(subjects, grades, options);
    const subj = currentSummary.subjects.find(s => s.code === String(subjectCode));
    if (!subj) return { possible: false, reason: "Matière introuvable" };

    // Считаем текущую сумму и сумму весов внутри предмета
    let subjWeightedSum = 0;
    let subjTotalCoef = 0;
    for (const g of subj.grades) {
      const v20 = gradeTo20(g);
      if (v20 === null) continue;
      const c = parseNumber(g.coef ?? g.coefficient) ?? 1;
      subjWeightedSum += v20 * c;
      subjTotalCoef += c;
    }

    if (targetScope === "subject") {
      const neededVal20 = (targetAverage * (subjTotalCoef + coef) - subjWeightedSum) / coef;
      const neededOnScale = round2((neededVal20 / 20) * scale);
      return {
        possible: neededOnScale <= scale,
        neededGrade: neededOnScale,
        scale,
        isAlreadyReached: neededOnScale <= 0
      };
    }

    // Расчёт для общей средней (general)
    let otherWeightedSum = 0;
    let totalEffectiveCoef = 0;
    for (const s of currentSummary.subjects) {
      if (s.code === subj.code) {
        totalEffectiveCoef += s.effectiveCoef;
      } else if (s.average !== null) {
        otherWeightedSum += s.average * s.effectiveCoef;
        totalEffectiveCoef += s.effectiveCoef;
      }
    }

    if (totalEffectiveCoef <= 0 || subj.effectiveCoef <= 0) {
      return { possible: false, reason: "Données insuffisantes" };
    }

    const neededSubjAvg = (targetAverage * totalEffectiveCoef - otherWeightedSum) / subj.effectiveCoef;
    const neededVal20 = (neededSubjAvg * (subjTotalCoef + coef) - subjWeightedSum) / coef;
    const neededOnScale = round2((neededVal20 / 20) * scale);

    return {
      possible: neededOnScale <= scale,
      neededGrade: neededOnScale,
      scale,
      isAlreadyReached: neededOnScale <= 0
    };
  }

  /**
   * Хронологическая траектория общей средней для графика
   */
  function buildAverageTrajectory(subjects, grades, options = {}) {
    const dated = grades
      .filter(g => isGradeCountable(g) && g.date)
      .slice()
      .sort((a, b) => String(a.date).localeCompare(String(b.date)));

    if (dated.length === 0) return [];

    // Группируем по датам, чтобы на один день была одна точка графика
    const byDate = new Map();
    for (const g of dated) {
      const d = String(g.date).slice(0, 10);
      if (!byDate.has(d)) byDate.set(d, []);
      byDate.get(d).push(g);
    }

    const accumulated = [];
    const points = [];
    for (const [date, dayGrades] of byDate.entries()) {
      accumulated.push(...dayGrades);
      const snap = computePeriodSummary(subjects, accumulated, options);
      if (snap.generalAverage !== null) {
        points.push({
          date,
          average: snap.generalAverage,
          classAverage: snap.classGeneralAverage,
          count: accumulated.length
        });
      }
    }
    return points;
  }

  return {
    detectSchoolLevel,
    isSubjectSpe,
    getEffectiveSubjectCoef,
    isGradeCountable,
    gradeTo20,
    computeSubjectAverage,
    computePeriodSummary,
    simulateWhatIf,
    calculateSniperTarget,
    buildAverageTrajectory,
    round2
  };
})();
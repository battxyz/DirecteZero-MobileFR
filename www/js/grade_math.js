/**
 * DirecteZero Mobile — Математика оценок
 * Поддержка: Collège (6e-3e), Seconde, Première, Terminale (всегда с весами Bac)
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
    "numerique et sc.inform", "numerique sc.inform", "nsi",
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

  // Предметы Tronc Commun в 1ère и Terminale
  const TRONC_COMMUN_STRICT = [
    "enseignement scientifique",
    "enseign.scientifique",
    "education physique et sportive",
    "ed.physique & sport",
    "eps",
    "enseignement moral et civique",
    "ens. moral & civique",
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
      .replace(/[^a-z0-9]+/g, " ")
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
   */
  function detectSchoolLevel(className = "", classCode = "") {
    const raw = `${className} ${classCode}`.trim();
    const norm = normalizeText(raw);

    if (
      /\b(terminale|term|tle)\b/.test(norm) ||
      /^t[0-9a-z]{1,4}\b/.test(norm) ||
      /\btg\d*\b/.test(norm)
    ) {
      return { level: "terminale", label: "Terminale", hasSpe: true };
    }

    if (
      /\b(premiere|1ere|1re|1er)\b/.test(norm) ||
      /^1[gse]\d*\b/.test(norm) ||
      /\b1g\d*\b/.test(norm)
    ) {
      return { level: "premiere", label: "Première", hasSpe: true };
    }

    if (
      /\b(seconde|2nde|2de|2nd)\b/.test(norm) ||
      /^2[dg]\d*\b/.test(norm) ||
      /\b2gt\d*\b/.test(norm)
    ) {
      return { level: "seconde", label: "Seconde", hasSpe: false };
    }

    const collegeMatch = norm.match(/\b([3456])(e|eme|ieme)\b/) || norm.match(/^([3456])[a-z]\d*\b/);
    if (collegeMatch) {
      return {
        level: "college",
        label: `Collège (${collegeMatch[1]}e)`,
        hasSpe: false
      };
    }

    return { level: "lycee_other", label: className || "Lycée", hasSpe: false };
  }

  /**
   * Проверяет, является ли предмет специальностью (SPÉ)
   */
  function isSubjectSpe(subject, levelInfo) {
    if (!levelInfo || !levelInfo.hasSpe) return false;

    const nameNorm = normalizeText(subject.name || subject.discipline || "");
    const groupNorm = normalizeText(subject.group || subject.groupe || "");

    // Enseignement scientifique (включая его подпредметы Physique / SVT) — строго Tronc Commun
    if (nameNorm.includes("enseignement scientifique") || nameNorm.includes("enseign scientifique")) {
      return false;
    }

    for (const tc of TRONC_COMMUN_STRICT) {
      const tcNorm = normalizeText(tc);
      if (nameNorm === tcNorm || nameNorm.startsWith(tcNorm + " ")) {
        return false;
      }
    }

    if (
      nameNorm.includes("specialite") ||
      groupNorm.includes("specialite") ||
      /\bspe\b/.test(nameNorm)
    ) {
      return true;
    }

    if (nameNorm.includes("mathematiques") && !nameNorm.includes("specifique")) {
      return true;
    }

    for (const kw of SPE_KEYWORDS) {
      if (nameNorm.includes(normalizeText(kw))) return true;
    }

    return false;
  }

  /**
   * Возвращает коэффициент предмета по системе Bac (для 1ère и Terminale) или ED (для Collège/2nde)
   */
  function getEffectiveSubjectCoef(subject, levelInfo, isSpe = false) {
    const apiCoef = parseNumber(subject.coef ?? subject.discipline_coef);
    const validApiCoef = apiCoef !== null && apiCoef > 0 ? apiCoef : 1;

    if (!levelInfo || !levelInfo.hasSpe) {
      return validApiCoef;
    }

    const nameNorm = normalizeText(subject.name || subject.discipline || "");

    if (levelInfo.level === "premiere") {
      if (isSpe) return 7;
      if (nameNorm.includes("francais")) return 5;
      if (nameNorm.includes("emc") || nameNorm.includes("moral et civique")) return 1;
      return 3;
    }

    if (levelInfo.level === "terminale") {
      if (isSpe) return 16;
      if (nameNorm.includes("philosophie")) return 8;
      if (nameNorm.includes("emc") || nameNorm.includes("moral et civique")) return 1;
      return 6;
    }

    return validApiCoef;
  }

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

  function gradeTo20(grade) {
    if (!isGradeCountable(grade)) return null;
    const val = parseNumber(grade.value ?? grade.valeur);
    const scale = parseNumber(grade.scale ?? grade.noteSur);
    return (val / scale) * 20;
  }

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
   * Считает средние по подпредметам (например, Physique и SVT внутри Enseignement Scientifique)
   */
  function computeSubSubjectsBreakdown(subj, subjGrades) {
    const rawSubs = Array.isArray(subj.subSubjects) ? subj.subSubjects : [];
    const subMap = new Map();

    for (const sub of rawSubs) {
      const key = normalizeText(sub.name || sub.code);
      if (!key) continue;
      subMap.set(key, {
        code: String(sub.code || key),
        name: sub.name || sub.code,
        apiStudentAvg: parseNumber(sub.studentAvg),
        apiClassAvg: parseNumber(sub.classAvg),
        grades: []
      });
    }

    // Распределяем оценки родительского предмета по подпредметам
    for (const g of subjGrades) {
      const subName = String(g.subSubjectName || "").trim();
      const subCode = String(g.subSubjectCode || "").trim();
      if (!subName && !subCode) continue;

      const key = normalizeText(subName || subCode);
      if (!subMap.has(key)) {
        subMap.set(key, {
          code: subCode || key,
          name: subName || subCode,
          apiStudentAvg: null,
          apiClassAvg: null,
          grades: []
        });
      }
      subMap.get(key).grades.push(g);
    }

    const result = [];
    for (const item of subMap.values()) {
      const countable = item.grades.filter(isGradeCountable);
      let avg = computeSubjectAverage(item.grades);
      if (avg === null && item.apiStudentAvg !== null) {
        avg = item.apiStudentAvg;
      }
      result.push({
        code: item.code,
        name: item.name,
        count: countable.length,
        average: round2(avg),
        classAverage: round2(item.apiClassAvg)
      });
    }

    return result;
  }

  /**
   * Главный расчёт по периоду (триместру / семестру)
   */
  function computePeriodSummary(subjects = [], grades = [], options = {}) {
    const levelInfo = detectSchoolLevel(options.className, options.classCode);

    const subjectMap = new Map();
    const codeToCanonicalKey = new Map();
    const normNameToCanonicalKey = new Map();

    for (const s of subjects) {
      const upName = String(s.name || s.discipline || "").trim().toUpperCase();
      if (upName === "SPECIALITES" || upName === "SPÉCIALITÉS" || upName === "TRONC COMMUN") {
        continue;
      }

      const code = String(s.code || s.codeMatiere || s.name);
      const normName = normalizeText(s.name || s.discipline || code);
      const canonicalKey = normName || code;

      if (!subjectMap.has(canonicalKey)) {
        subjectMap.set(canonicalKey, {
          code,
          name: s.name || s.discipline || code,
          group: s.group || s.groupe || "",
          apiCoef: parseNumber(s.coef ?? s.discipline_coef) ?? 1,
          apiStudentAvg: parseNumber(s.studentAvg ?? s.moyenne),
          apiClassAvg: parseNumber(s.classAvg ?? s.moyenneClasse),
          apiMinAvg: parseNumber(s.minAvg ?? s.moyenneMin),
          apiMaxAvg: parseNumber(s.maxAvg ?? s.moyenneMax),
          teachers: s.teachers || [],
          subSubjects: Array.isArray(s.subSubjects) ? s.subSubjects : []
        });
      }
      codeToCanonicalKey.set(code, canonicalKey);
      if (normName) normNameToCanonicalKey.set(normName, canonicalKey);
    }

    const gradesByCanonicalKey = new Map();
    for (const g of grades) {
      const gCode = String(g.subjectCode || g.codeMatiere || "");
      const gName = String(g.subjectName || g.libelleMatiere || gCode);
      const gNorm = normalizeText(gName);

      // Привязываем сначала по codeMatiere (чтобы оценки подпредметов Enseignement Scientifique
      // шли строго в Enseignement Scientifique, а не в SPÉ Physique/SVT)
      let canonicalKey =
        (gCode && codeToCanonicalKey.get(gCode)) ||
        (gNorm && normNameToCanonicalKey.get(gNorm)) ||
        gNorm ||
        gCode ||
        "other";

      if (!subjectMap.has(canonicalKey)) {
        subjectMap.set(canonicalKey, {
          code: gCode || canonicalKey,
          name: gName,
          group: "",
          apiCoef: 1,
          apiStudentAvg: null,
          apiClassAvg: null,
          apiMinAvg: null,
          apiMaxAvg: null,
          teachers: [],
          subSubjects: []
        });
        if (gCode) codeToCanonicalKey.set(gCode, canonicalKey);
        if (gNorm) normNameToCanonicalKey.set(gNorm, canonicalKey);
      }

      if (!gradesByCanonicalKey.has(canonicalKey)) {
        gradesByCanonicalKey.set(canonicalKey, []);
      }
      gradesByCanonicalKey.get(canonicalKey).push(g);
    }

    const enrichedSubjects = [];
    let genWeightedSum = 0, genCoefSum = 0;
    let classWeightedSum = 0, classCoefSum = 0;
    let speWeightedSum = 0, speCoefSum = 0;
    let tcWeightedSum = 0, tcCoefSum = 0;

    for (const [canonicalKey, subj] of subjectMap.entries()) {
      const subjGrades = gradesByCanonicalKey.get(canonicalKey) || [];
      const countableGrades = subjGrades.filter(isGradeCountable);

      let computedAvg = computeSubjectAverage(subjGrades);
      if (computedAvg === null && subj.apiStudentAvg !== null) {
        computedAvg = subj.apiStudentAvg;
      }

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

      const isSpe = isSubjectSpe(subj, levelInfo);
      const effectiveCoef = getEffectiveSubjectCoef(subj, levelInfo, isSpe);
      const subBreakdown = computeSubSubjectsBreakdown(subj, subjGrades);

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

        if (classAvg !== null) {
          classWeightedSum += classAvg * effectiveCoef;
          classCoefSum += effectiveCoef;
        }
      }

      enrichedSubjects.push({
        ...subj,
        grades: subjGrades,
        countableCount: countableGrades.length,
        average: round2(computedAvg),
        classAverage: round2(classAvg),
        diffFromClass: (computedAvg !== null && classAvg !== null) ? round2(computedAvg - classAvg) : null,
        isSpe,
        effectiveCoef,
        subBreakdown
      });
    }

    enrichedSubjects.sort((a, b) => {
      if (a.isSpe !== b.isSpe) return a.isSpe ? -1 : 1;
      return a.name.localeCompare(b.name, "fr");
    });

    const generalAverage = genCoefSum > 0 ? round2(genWeightedSum / genCoefSum) : null;
    const classGeneralAverage = classCoefSum > 0 ? round2(classWeightedSum / classCoefSum) : null;
    const speAverage = speCoefSum > 0 ? round2(speWeightedSum / speCoefSum) : null;
    const troncCommunAverage = tcCoefSum > 0 ? round2(tcWeightedSum / tcCoefSum) : null;

    const ranked = enrichedSubjects.filter(s => s.average !== null).sort((a, b) => b.average - a.average);
    const bestSubject = ranked.length > 0 ? ranked[0] : null;

    return {
      levelInfo,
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
   * Симулятор What-If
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
   * Sniper
   */
  function calculateSniperTarget({
    subjects,
    grades,
    subjectCode,
    targetAverage,
    targetScope = "general",
    coef = 1,
    scale = 20,
    options = {}
  }) {
    const currentSummary = computePeriodSummary(subjects, grades, options);
    const subj = currentSummary.subjects.find(s => s.code === String(subjectCode));
    if (!subj) return { possible: false, reason: "Matière introuvable" };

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

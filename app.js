const STORAGE_KEYS = {
  PROFILE: "internpilot_profile_v1",
  JOB_FLAGS: "internpilot_job_flags_v1",
  CUSTOM_JOBS: "internpilot_custom_jobs_v1",
  LOCAL_GEMINI_KEY: "internpilot_local_gemini_key"
};

const CV_LABELS = {
  fr: {
    phone: "Téléphone",
    email: "Courriel",
    education: "Formation",
    experience: "Expérience professionnelle",
    projects: "Expérience et réalisations supplémentaires",
    skills: "Compétences linguistiques et informatiques",
    langPrefix: "Langues :",
    itPrefix: "Informatique :",
    interests: "Centres d'intérêt"
  },
  en: {
    phone: "Phone",
    email: "E-mail",
    education: "Education",
    experience: "Professional Experience",
    projects: "Strategic & Analytical Project",
    skills: "Languages & IT Skills",
    langPrefix: "Languages:",
    itPrefix: "IT Skills:",
    interests: "Hobbies & Interests"
  },
  zh: {
    phone: "电话",
    email: "邮箱",
    education: "教育背景",
    experience: "实习与工作经历",
    projects: "战略与分析项目",
    skills: "语言与技能",
    langPrefix: "语言能力：",
    itPrefix: "工具技能：",
    interests: "兴趣爱好"
  }
};

const state = {
  defaultProfile: null,
  profile: null,
  jobs: [],
  jobsMeta: {},
  jobFlags: {}, // { [jobId]: { saved: boolean, applied: boolean } }
  activeJobId: null,
  resumeLang: "fr",
  profileEditLang: "fr",
  theme: "burgundy",
  showCoursework: true,
  showInterests: true,
  compact: false,
  // Draft editable copy shown on the A4 sheet
  draft: {
    headline: "",
    experiences: [], // [{ id, included, company, dates, role, bullets }]
    projects: [] // [{ id, included, title, dates, bullets }]
  }
};

/* ---------- Utilities ---------- */
function $(id) {
  return document.getElementById(id);
}

function showToast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), 2800);
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function detectLanguage(text) {
  const s = String(text || "");
  const zhCount = (s.match(/[\u4e00-\u9fff]/g) || []).length;
  if (zhCount >= 12) return "zh";
  const frHints = (
    s.match(
      /\b(stage|stagiaire|au sein|missions?|profil|recherché|entreprise|compétences|français|vous|équipe|gestion|analyse|développement|école)\b|[éèêàçùôî]/gi
    ) || []
  ).length;
  const enHints = (
    s.match(
      /\b(intern|internship|responsibilities|requirements|skills|team|business|analysis|financial|experience|you will|seeking|fluent)\b/gi
    ) || []
  ).length;
  return frHints >= enHints ? "fr" : "en";
}

function extractKeywords(jdText) {
  const stop = new Set([
    "the", "and", "for", "with", "you", "will", "are", "our", "your", "from", "this", "that",
    "have", "months", "paris", "france", "intern", "internship", "stage", "vous", "dans", "pour",
    "avec", "des", "les", "une", "sur", "par", "est", "qui", "sont", "vos", "aux", "nous", "sein",
    "plus", "strong", "skills", "experience", "profile", "profil", "entreprise", "équipe"
  ]);
  const words = String(jdText || "")
    .toLowerCase()
    .match(/[a-zà-ÿ0-9+&-]{3,}|[\u4e00-\u9fff]{2,}/g) || [];
  const freq = new Map();
  for (const w of words) {
    if (stop.has(w) || /^\d+$/.test(w)) continue;
    freq.set(w, (freq.get(w) || 0) + 1);
  }
  return Array.from(freq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 14)
    .map(([w]) => w);
}

/* ---------- Persistence ---------- */
function loadSavedState() {
  try {
    state.jobFlags = JSON.parse(localStorage.getItem(STORAGE_KEYS.JOB_FLAGS) || "{}");
  } catch {
    state.jobFlags = {};
  }
}

function saveJobFlags() {
  localStorage.setItem(STORAGE_KEYS.JOB_FLAGS, JSON.stringify(state.jobFlags));
}

function saveProfile() {
  localStorage.setItem(STORAGE_KEYS.PROFILE, JSON.stringify(state.profile));
}

function loadCustomJobs() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEYS.CUSTOM_JOBS) || "[]");
  } catch {
    return [];
  }
}

function saveCustomJobs(list) {
  localStorage.setItem(STORAGE_KEYS.CUSTOM_JOBS, JSON.stringify(list));
}

/* ---------- Data Bootstrap ---------- */
async function init() {
  loadSavedState();
  bindNavigation();
  bindJobsControls();
  bindStudioControls();
  bindProfileControls();

  try {
    const [profResp, jobsResp] = await Promise.all([
      fetch("./profile.json", { cache: "no-store" }),
      fetch("./data/jobs_today.json", { cache: "no-store" })
    ]);

    if (profResp.ok) {
      state.defaultProfile = await profResp.json();
    }
    const localProf = localStorage.getItem(STORAGE_KEYS.PROFILE);
    state.profile = localProf ? JSON.parse(localProf) : structuredClone(state.defaultProfile);

    if (jobsResp.ok) {
      const payload = await jobsResp.json();
      state.jobsMeta = payload;
      const custom = loadCustomJobs();
      state.jobs = [...custom, ...(payload.jobs || [])];
    } else {
      state.jobs = loadCustomJobs();
    }
  } catch (err) {
    console.error("Bootstrap error:", err);
    showToast("加载数据失败，请使用本地服务或 GitHub Pages 打开");
  }

  updateTopbarMeta();
  renderJobs();
  populateStudioJobSelect();
  renderProfileForm();

  if (state.jobs.length > 0) {
    loadJobIntoStudio(state.jobs[0].id, false);
  } else {
    buildDraftFromProfile(state.resumeLang);
    renderStudioEditors();
    renderA4Preview();
  }
}

function updateTopbarMeta() {
  const pill = $("data-updated-pill");
  const countBadge = $("badge-jobs-count");
  countBadge.textContent = String(state.jobs.length);

  if (state.jobsMeta.updated_at) {
    const dt = new Date(state.jobsMeta.updated_at);
    const formatted = dt.toLocaleString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit"
    });
    pill.textContent = `最近更新：${formatted}`;
  } else {
    pill.textContent = "本地模式";
  }

  if (state.jobsMeta.is_demo) {
    $("demo-banner").classList.remove("hidden");
  } else {
    $("demo-banner").classList.add("hidden");
  }
}

/* ---------- Navigation ---------- */
function switchTab(tabName) {
  document.querySelectorAll(".nav-tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tabName);
  });
  document.querySelectorAll(".tab-panel").forEach((p) => {
    p.classList.toggle("active", p.id === `tab-${tabName}`);
  });
  if (tabName === "studio") {
    checkA4Fit();
  }
}

function bindNavigation() {
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });
}

/* ---------- Tab 1: Daily Paris Jobs ---------- */
function bindJobsControls() {
  ["job-search", "filter-lang", "filter-score", "filter-start", "filter-status"].forEach((id) => {
    $(id).addEventListener("input", renderJobs);
    $(id).addEventListener("change", renderJobs);
  });

  $("import-jobs-input").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const list = Array.isArray(parsed) ? parsed : parsed.jobs || [];
      state.jobs = [...loadCustomJobs(), ...list];
      state.jobsMeta = {
        updated_at: parsed.updated_at || new Date().toISOString(),
        is_demo: false
      };
      updateTopbarMeta();
      renderJobs();
      populateStudioJobSelect();
      showToast(`成功导入 ${list.length} 条岗位数据`);
    } catch {
      showToast("JSON 格式无效");
    }
    e.target.value = "";
  });

  // Add Custom Job Modal
  const closeModal = () => $("add-job-modal").classList.add("hidden");
  $("btn-open-add-job").addEventListener("click", () => $("add-job-modal").classList.remove("hidden"));
  $("btn-close-modal").addEventListener("click", closeModal);
  $("btn-cancel-modal").addEventListener("click", closeModal);

  $("add-job-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const title = $("new-job-title").value.trim();
    const company = $("new-job-company").value.trim();
    const location = $("new-job-location").value.trim() || "Paris, France";
    const desc = $("new-job-desc").value.trim();
    const url = $("new-job-url").value.trim();
    const langChoice = $("new-job-lang").value;
    const lang = langChoice === "auto" ? detectLanguage(title + " " + desc) : langChoice;

    const newJob = {
      id: `custom-${Date.now()}`,
      title,
      company,
      location,
      url,
      posted_at: new Date().toISOString(),
      employment_type: "Custom Internship",
      language: lang,
      category: "Custom",
      match_score: computeLocalScore(desc, lang).score,
      match_summary: "自定义添加岗位：已自动检测语言，可在简历工坊中进行关键词匹配或 Gemini 实时改写。",
      matched_keywords: computeLocalScore(desc, lang).matched,
      missing_keywords: computeLocalScore(desc, lang).missing,
      description: desc
    };

    const custom = [newJob, ...loadCustomJobs()];
    saveCustomJobs(custom);
    state.jobs = [newJob, ...state.jobs];
    updateTopbarMeta();
    renderJobs();
    populateStudioJobSelect();
    e.target.reset();
    closeModal();
    loadJobIntoStudio(newJob.id, true);
    showToast("岗位已添加并自动切换简历语言");
  });
}

function renderJobs() {
  const q = $("job-search").value.trim().toLowerCase();
  const lang = $("filter-lang").value;
  const minScore = Number($("filter-score").value || 0);
  const startFilter = $("filter-start")?.value || "all";
  const status = $("filter-status").value;

  const filtered = state.jobs.filter((job) => {
    const flags = state.jobFlags[job.id] || {};
    if (lang !== "all" && job.language !== lang) return false;
    if ((job.match_score || 0) < minScore) return false;
    if (startFilter === "exact" && job.start_date_match !== "exact") return false;
    if (status === "saved" && !flags.saved) return false;
    if (status === "applied" && !flags.applied) return false;
    if (status === "new" && flags.applied) return false;
    if (q) {
      const hay = `${job.title} ${job.company} ${job.category || ""} ${job.description || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // Stats
  $("stat-matched").textContent = String(state.jobs.length);
  $("stat-high").textContent = String(state.jobs.filter((j) => (j.match_score || 0) >= 80).length);
  $("stat-saved").textContent = String(
    state.jobs.filter((j) => state.jobFlags[j.id]?.saved).length
  );
  $("stat-applied").textContent = String(
    state.jobs.filter((j) => state.jobFlags[j.id]?.applied).length
  );

  const container = $("jobs-list");
  if (filtered.length === 0) {
    container.innerHTML = `<div class="panel-card"><p class="muted">没有符合当前筛选条件的岗位。</p></div>`;
    return;
  }

  container.innerHTML = filtered
    .map((job) => {
      const score = job.match_score ?? 0;
      const scoreClass = score >= 80 ? "score-high" : score >= 65 ? "score-mid" : "score-low";
      const flags = state.jobFlags[job.id] || {};
      const matched = (job.matched_keywords || []).slice(0, 5);
      const missing = (job.missing_keywords || []).slice(0, 3);
      const posted = job.posted_at
        ? new Date(job.posted_at).toLocaleDateString("zh-CN", { month: "short", day: "numeric" })
        : "24h内";

      return `
        <article class="job-card" data-id="${escapeHtml(job.id)}">
          <div class="job-card-top">
            <div>
              <h3 class="job-title">${escapeHtml(job.title)}</h3>
              <div class="job-meta">
                <span>🏢 ${escapeHtml(job.company)}</span>
                <span>📍 ${escapeHtml(job.location)}</span>
                <span>🕒 ${escapeHtml(posted)}</span>
              </div>
            </div>
            <div class="score-pill ${scoreClass}">${score} 分</div>
          </div>

          <div class="tag-row">
            <span class="pill pill-lang">${escapeHtml((job.language || "en").toUpperCase())}</span>
            ${
              job.start_date_label
                ? `<span class="pill ${job.start_date_match === "exact" ? "pill-matched" : ""}">📅 ${escapeHtml(job.start_date_label)}</span>`
                : ""
            }
            ${job.category ? `<span class="pill">${escapeHtml(job.category)}</span>` : ""}
            ${matched.map((k) => `<span class="pill pill-matched">✓ ${escapeHtml(k)}</span>`).join("")}
            ${missing.map((k) => `<span class="pill pill-missing">+ ${escapeHtml(k)}</span>`).join("")}
          </div>

          ${job.match_summary ? `<p class="job-summary">${escapeHtml(job.match_summary)}</p>` : ""}

          <div class="job-actions">
            <div class="job-actions-left">
              <button class="btn btn-secondary btn-xs icon-toggle ${flags.saved ? "active" : ""}" data-action="save" data-id="${escapeHtml(job.id)}">
                ${flags.saved ? "★ 已收藏" : "☆ 收藏"}
              </button>
              <button class="btn btn-secondary btn-xs icon-toggle ${flags.applied ? "applied-active" : ""}" data-action="apply" data-id="${escapeHtml(job.id)}">
                ${flags.applied ? "✓ 已投递" : "标记已投"}
              </button>
              ${
                job.url
                  ? `<a class="btn btn-ghost btn-xs" href="${escapeHtml(job.url)}" target="_blank" rel="noopener">LinkedIn ↗</a>`
                  : ""
              }
            </div>
            <button class="btn btn-primary btn-sm" data-action="tailor" data-id="${escapeHtml(job.id)}">
              生成 ${escapeHtml((job.language || "en").toUpperCase())} 定制简历 →
            </button>
          </div>
        </article>
      `;
    })
    .join("");

  container.querySelectorAll("[data-action]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.id;
      const action = btn.dataset.action;
      if (action === "save") {
        state.jobFlags[id] = { ...(state.jobFlags[id] || {}), saved: !state.jobFlags[id]?.saved };
        saveJobFlags();
        renderJobs();
      } else if (action === "apply") {
        state.jobFlags[id] = { ...(state.jobFlags[id] || {}), applied: !state.jobFlags[id]?.applied };
        saveJobFlags();
        renderJobs();
      } else if (action === "tailor") {
        loadJobIntoStudio(id, true);
      }
    });
  });
}

/* ---------- Tab 2: Studio & A4 PDF ---------- */
function populateStudioJobSelect() {
  const select = $("studio-job-select");
  const options = [
    `<option value="">— 自由模式（基于基础经历库）—</option>`,
    ...state.jobs.map(
      (j) =>
        `<option value="${escapeHtml(j.id)}">[${(j.language || "en").toUpperCase()} · ${j.match_score ?? "--"}分] ${escapeHtml(j.company)} — ${escapeHtml(j.title)}</option>`
    )
  ];
  select.innerHTML = options.join("");
  if (state.activeJobId) select.value = state.activeJobId;
}

function buildDraftFromProfile(lang, job = null) {
  const p = state.profile;
  if (!p) return;

  const tailoredExpMap = new Map(
    (job?.tailored_experiences || []).map((item) => [item.id, item])
  );
  const tailoredProjMap = new Map(
    (job?.tailored_projects || []).map((item) => [item.id, item])
  );

  // Order experiences by tailored_experiences order if provided by AI
  const orderedExps = [...p.experiences];
  if (job?.tailored_experiences?.length) {
    const orderIdx = new Map(job.tailored_experiences.map((e, idx) => [e.id, idx]));
    orderedExps.sort((a, b) => (orderIdx.get(a.id) ?? 99) - (orderIdx.get(b.id) ?? 99));
  }

  state.draft = {
    headline:
      job?.tailored_headline && job.language === lang
        ? job.tailored_headline
        : p.personal.headline[lang] || p.personal.headline.en,
    experiences: orderedExps.map((exp) => {
      const t = job && job.language === lang ? tailoredExpMap.get(exp.id) : null;
      return {
        id: exp.id,
        included: true,
        company: exp.company[lang] || exp.company.en,
        dates: exp.dates[lang] || exp.dates.en,
        role: t?.role || exp.role[lang] || exp.role.en,
        bullets: t?.bullets?.length ? [...t.bullets] : [...(exp.bullets[lang] || exp.bullets.en || [])]
      };
    }),
    projects: p.projects.map((proj, idx) => {
      const t = job && job.language === lang ? tailoredProjMap.get(proj.id) : null;
      return {
        id: proj.id,
        included: t && typeof t.included === "boolean" ? t.included : idx === 0,
        title: t?.title || proj.title[lang] || proj.title.en,
        dates: proj.dates[lang] || proj.dates.en,
        bullets: t?.bullets?.length ? [...t.bullets] : [...(proj.bullets[lang] || proj.bullets.en || [])]
      };
    })
  };
}

function loadJobIntoStudio(jobId, navigate = true) {
  state.activeJobId = jobId || null;
  const job = state.jobs.find((j) => j.id === jobId) || null;
  $("studio-job-select").value = jobId || "";

  if (job) {
    const lang = ["fr", "en", "zh"].includes(job.language)
      ? job.language
      : detectLanguage(job.description);
    state.resumeLang = lang;
    syncLangButtons("resume-lang-switch", lang);
    $("studio-jd-text").value = job.description || "";
    buildDraftFromProfile(lang, job);
    renderMatchBox({
      score: job.match_score,
      matched: job.matched_keywords || [],
      missing: job.missing_keywords || []
    });
  } else {
    $("studio-jd-text").value = "";
    buildDraftFromProfile(state.resumeLang, null);
    renderMatchBox({ score: null, matched: [], missing: [] });
  }

  renderStudioEditors();
  renderA4Preview();
  if (navigate) switchTab("studio");
}

function syncLangButtons(containerId, lang) {
  $(containerId)
    .querySelectorAll(".lang-btn")
    .forEach((b) => b.classList.toggle("active", b.dataset.lang === lang));
}

function computeLocalScore(jdText, lang) {
  const kws = extractKeywords(jdText);
  const p = state.profile;
  const resumeText = [
    state.draft.headline,
    ...state.draft.experiences.flatMap((e) => [e.role, ...e.bullets]),
    ...state.draft.projects.flatMap((pr) => [pr.title, ...pr.bullets]),
    p?.skills?.it?.[lang] || "",
    p?.skills?.languages?.[lang] || "",
    ...(p?.education || []).map((ed) => ed.coursework?.[lang] || "")
  ]
    .join(" ")
    .toLowerCase();

  const matched = [];
  const missing = [];
  for (const kw of kws) {
    if (resumeText.includes(kw)) matched.push(kw);
    else missing.push(kw);
  }
  const score = kws.length ? Math.min(98, Math.round(45 + (matched.length / kws.length) * 53)) : 0;
  return { score, matched: matched.slice(0, 8), missing: missing.slice(0, 8) };
}

function renderMatchBox({ score, matched, missing }) {
  $("studio-match-score").textContent = score != null ? `${score} / 100` : "--";
  $("studio-matched-kws").innerHTML =
    matched.length > 0
      ? matched.map((k) => `<span class="pill pill-matched">${escapeHtml(k)}</span>`).join("")
      : `<span class="muted">无</span>`;
  $("studio-missing-kws").innerHTML =
    missing.length > 0
      ? missing.map((k) => `<span class="pill pill-missing">${escapeHtml(k)}</span>`).join("")
      : `<span class="muted">无明显缺失</span>`;
}

function bindStudioControls() {
  $("studio-job-select").addEventListener("change", (e) => {
    loadJobIntoStudio(e.target.value, false);
  });

  $("resume-lang-switch")
    .querySelectorAll(".lang-btn")
    .forEach((btn) => {
      btn.addEventListener("click", () => {
        const lang = btn.dataset.lang;
        state.resumeLang = lang;
        syncLangButtons("resume-lang-switch", lang);
        const activeJob = state.jobs.find((j) => j.id === state.activeJobId) || null;
        buildDraftFromProfile(lang, activeJob);
        renderStudioEditors();
        renderA4Preview();
      });
    });

  $("studio-headline").addEventListener("input", (e) => {
    state.draft.headline = e.target.value;
    renderA4Preview();
  });

  $("btn-reset-tailored").addEventListener("click", () => {
    buildDraftFromProfile(state.resumeLang, null);
    renderStudioEditors();
    renderA4Preview();
    showToast("已恢复为基础经历库内容");
  });

  $("btn-analyze-jd").addEventListener("click", () => {
    const jd = $("studio-jd-text").value.trim();
    if (!jd) return showToast("请先粘贴 JD 内容");
    const detected = detectLanguage(jd);
    if (detected !== state.resumeLang) {
      state.resumeLang = detected;
      syncLangButtons("resume-lang-switch", detected);
      buildDraftFromProfile(detected, null);
      renderStudioEditors();
      renderA4Preview();
    }
    const res = computeLocalScore(jd, state.resumeLang);
    renderMatchBox(res);
    showToast(`已切换为 ${detected.toUpperCase()} 并完成关键词分析`);
  });

  $("btn-live-ai-tailor").addEventListener("click", runLiveGeminiTailor);

  $("theme-picker")
    .querySelectorAll(".theme-chip")
    .forEach((btn) => {
      btn.addEventListener("click", () => {
        state.theme = btn.dataset.theme;
        $("theme-picker")
          .querySelectorAll(".theme-chip")
          .forEach((b) => b.classList.toggle("active", b === btn));
        renderA4Preview();
      });
    });

  $("toggle-coursework").addEventListener("change", (e) => {
    state.showCoursework = e.target.checked;
    renderA4Preview();
  });
  $("toggle-interests").addEventListener("change", (e) => {
    state.showInterests = e.target.checked;
    renderA4Preview();
  });
  $("toggle-compact").addEventListener("change", (e) => {
    state.compact = e.target.checked;
    renderA4Preview();
  });

  $("btn-print-pdf").addEventListener("click", () => {
    const activeJob = state.jobs.find((j) => j.id === state.activeJobId);
    const oldTitle = document.title;
    const companySlug = activeJob ? `_${activeJob.company.replace(/[^a-zA-Z0-9\u4e00-\u9fff]+/g, "_")}` : "";
    document.title = `Yingqi_SUN_CV_${state.resumeLang.toUpperCase()}${companySlug}`;
    window.print();
    setTimeout(() => {
      document.title = oldTitle;
    }, 500);
  });

  $("btn-download-pdf").addEventListener("click", () => {
    if (typeof window.html2pdf === "undefined") {
      showToast("PDF 库未加载，请使用上方的“打印 / 导出高清矢量 PDF”");
      return;
    }
    const activeJob = state.jobs.find((j) => j.id === state.activeJobId);
    const companySlug = activeJob ? `_${activeJob.company.replace(/[^a-zA-Z0-9\u4e00-\u9fff]+/g, "_")}` : "";
    const filename = `Yingqi_SUN_CV_${state.resumeLang.toUpperCase()}${companySlug}.pdf`;
    const element = $("resume-preview");
    window
      .html2pdf()
      .set({
        margin: 0,
        filename,
        image: { type: "jpeg", quality: 0.98 },
        html2canvas: { scale: 2, useCORS: true },
        jsPDF: { unit: "mm", format: "a4", orientation: "portrait" }
      })
      .from(element)
      .save();
    showToast(`正在导出 ${filename}...`);
  });
}

async function runLiveGeminiTailor() {
  const jd = $("studio-jd-text").value.trim();
  if (!jd) return showToast("请先粘贴岗位 JD");

  let apiKey = localStorage.getItem(STORAGE_KEYS.LOCAL_GEMINI_KEY) || "";
  if (!apiKey) {
    apiKey = window.prompt("请输入你的 Gemini API Key（仅保存在本地浏览器，用于实时改写）：") || "";
    if (!apiKey.trim()) return;
    localStorage.setItem(STORAGE_KEYS.LOCAL_GEMINI_KEY, apiKey.trim());
    $("prof-local-gemini-key").value = apiKey.trim();
  }

  const btn = $("btn-live-ai-tailor");
  btn.disabled = true;
  btn.textContent = "AI 改写中...";

  const prompt = `
你是一位巴黎商科求职顾问。请严格基于以下【真实经历库】，针对【岗位 JD】进行语言检测、打分与过往经历要点改写（严禁编造经历或数据）。
必须以与 JD 主体语言一致的语言输出 tailored_headline、tailored_experiences 和 tailored_projects。

【真实经历库】
${JSON.stringify(state.profile)}

【岗位 JD】
${jd.slice(0, 4000)}

仅返回合法 JSON：
{
  "language": "fr" | "en" | "zh",
  "match_score": 0-100,
  "matched_keywords": ["..."],
  "missing_keywords": ["..."],
  "tailored_headline": "...",
  "tailored_experiences": [
    { "id": "exp-cgn", "role": "...", "bullets": ["..."] },
    { "id": "exp-pyed", "role": "...", "bullets": ["..."] },
    { "id": "exp-oss", "role": "...", "bullets": ["..."] }
  ],
  "tailored_projects": [
    { "id": "proj-easysales", "included": true, "title": "...", "bullets": ["..."] },
    { "id": "proj-nus", "included": false, "title": "...", "bullets": ["..."] }
  ]
}`.trim();

  const endpoints = [
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent?key=${encodeURIComponent(apiKey)}`,
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent?key=${encodeURIComponent(apiKey)}`,
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`
  ];

  try {
    let data = null;
    for (const url of endpoints) {
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.25, responseMimeType: "application/json" }
        })
      });
      if (resp.ok) {
        data = await resp.json();
        break;
      }
    }
    if (!data) throw new Error("Gemini API 请求失败，请检查 Key 是否有效");

    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
    const parsed = JSON.parse(text.replace(/^```json\s*/i, "").replace(/```$/i, "").trim());

    const lang = ["fr", "en", "zh"].includes(parsed.language) ? parsed.language : state.resumeLang;
    state.resumeLang = lang;
    syncLangButtons("resume-lang-switch", lang);
    buildDraftFromProfile(lang, parsed);
    renderMatchBox({
      score: parsed.match_score,
      matched: parsed.matched_keywords || [],
      missing: parsed.missing_keywords || []
    });
    renderStudioEditors();
    renderA4Preview();
    showToast(`Gemini 已完成 ${lang.toUpperCase()} 简历定制！`);
  } catch (err) {
    console.error(err);
    showToast(`实时改写失败：${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = "Gemini 实时改写经历";
  }
}

function renderStudioEditors() {
  $("studio-headline").value = state.draft.headline;

  const expWrap = $("studio-experiences-editor");
  expWrap.innerHTML = state.draft.experiences
    .map(
      (exp, idx) => `
      <div class="exp-editor-item">
        <div class="exp-editor-head">
          <label class="checkbox-label">
            <input type="checkbox" data-exp-toggle="${idx}" ${exp.included ? "checked" : ""} />
            <span class="exp-editor-title">${escapeHtml(exp.company)}</span>
          </label>
        </div>
        <input type="text" class="input full-width" data-exp-role="${idx}" value="${escapeHtml(exp.role)}" />
        ${exp.bullets
          .map(
            (b, bIdx) =>
              `<textarea class="bullet-textarea" rows="2" data-exp-bullet="${idx}:${bIdx}">${escapeHtml(b)}</textarea>`
          )
          .join("")}
      </div>
    `
    )
    .join("");

  expWrap.querySelectorAll("[data-exp-toggle]").forEach((el) => {
    el.addEventListener("change", () => {
      state.draft.experiences[Number(el.dataset.expToggle)].included = el.checked;
      renderA4Preview();
    });
  });
  expWrap.querySelectorAll("[data-exp-role]").forEach((el) => {
    el.addEventListener("input", () => {
      state.draft.experiences[Number(el.dataset.expRole)].role = el.value;
      renderA4Preview();
    });
  });
  expWrap.querySelectorAll("[data-exp-bullet]").forEach((el) => {
    el.addEventListener("input", () => {
      const [i, j] = el.dataset.expBullet.split(":").map(Number);
      state.draft.experiences[i].bullets[j] = el.value;
      renderA4Preview();
    });
  });

  const projWrap = $("studio-projects-editor");
  projWrap.innerHTML = state.draft.projects
    .map(
      (proj, idx) => `
      <div class="exp-editor-item">
        <div class="exp-editor-head">
          <label class="checkbox-label">
            <input type="checkbox" data-proj-toggle="${idx}" ${proj.included ? "checked" : ""} />
            <span class="exp-editor-title">战略项目</span>
          </label>
        </div>
        <input type="text" class="input full-width" data-proj-title="${idx}" value="${escapeHtml(proj.title)}" />
        ${proj.bullets
          .map(
            (b, bIdx) =>
              `<textarea class="bullet-textarea" rows="2" data-proj-bullet="${idx}:${bIdx}">${escapeHtml(b)}</textarea>`
          )
          .join("")}
      </div>
    `
    )
    .join("");

  projWrap.querySelectorAll("[data-proj-toggle]").forEach((el) => {
    el.addEventListener("change", () => {
      state.draft.projects[Number(el.dataset.projToggle)].included = el.checked;
      renderA4Preview();
    });
  });
  projWrap.querySelectorAll("[data-proj-title]").forEach((el) => {
    el.addEventListener("input", () => {
      state.draft.projects[Number(el.dataset.projTitle)].title = el.value;
      renderA4Preview();
    });
  });
  projWrap.querySelectorAll("[data-proj-bullet]").forEach((el) => {
    el.addEventListener("input", () => {
      const [i, j] = el.dataset.projBullet.split(":").map(Number);
      state.draft.projects[i].bullets[j] = el.value;
      renderA4Preview();
    });
  });
}

function renderA4Preview() {
  const p = state.profile;
  if (!p) return;
  const lang = state.resumeLang;
  const labels = CV_LABELS[lang] || CV_LABELS.en;
  const sheet = $("resume-preview");

  sheet.className = `a4-sheet theme-${state.theme}${state.compact ? " compact" : ""}`;

  const eduHtml = (p.education || [])
    .map((ed) => {
      const cw = ed.coursework?.[lang] || "";
      return `
        <div class="cv-entry">
          <div class="cv-entry-row">
            <div class="cv-entry-org">${escapeHtml(ed.school[lang] || ed.school.en)}</div>
            <div class="cv-entry-date">${escapeHtml(ed.dates[lang] || ed.dates.en)}</div>
          </div>
          <div class="cv-entry-role">${escapeHtml(ed.degree[lang] || ed.degree.en)}</div>
          ${state.showCoursework && cw ? `<div class="cv-entry-sub">${escapeHtml(cw)}</div>` : ""}
        </div>
      `;
    })
    .join("");

  const expHtml = state.draft.experiences
    .filter((e) => e.included)
    .map(
      (exp) => `
      <div class="cv-entry">
        <div class="cv-entry-row">
          <div class="cv-entry-org">${escapeHtml(exp.company)}</div>
          <div class="cv-entry-date">${escapeHtml(exp.dates)}</div>
        </div>
        <div class="cv-entry-role">${escapeHtml(exp.role)}</div>
        <ul class="cv-bullets">
          ${exp.bullets
            .filter((b) => b.trim())
            .map((b) => `<li>${escapeHtml(b)}</li>`)
            .join("")}
        </ul>
      </div>
    `
    )
    .join("");

  const projItems = state.draft.projects.filter((pr) => pr.included);
  const projHtml =
    projItems.length > 0
      ? `
      <section class="cv-section">
        <h2 class="cv-section-title">${escapeHtml(labels.projects)}</h2>
        ${projItems
          .map(
            (pr) => `
          <div class="cv-entry">
            <div class="cv-entry-row">
              <div class="cv-entry-org">${escapeHtml(pr.title)}</div>
              <div class="cv-entry-date">${escapeHtml(pr.dates)}</div>
            </div>
            <ul class="cv-bullets">
              ${pr.bullets
                .filter((b) => b.trim())
                .map((b) => `<li>${escapeHtml(b)}</li>`)
                .join("")}
            </ul>
          </div>
        `
          )
          .join("")}
      </section>
    `
      : "";

  const interestsHtml =
    state.showInterests && p.interests?.[lang]
      ? `
      <section class="cv-section">
        <h2 class="cv-section-title">${escapeHtml(labels.interests)}</h2>
        <div class="cv-plain-line">${escapeHtml(p.interests[lang])}</div>
      </section>
    `
      : "";

  sheet.innerHTML = `
    <header class="cv-header">
      <h1 class="cv-name">${escapeHtml(p.personal.name)}</h1>
      <p class="cv-headline">${escapeHtml(state.draft.headline)}</p>
      <p class="cv-contact">${escapeHtml(labels.phone)} : ${escapeHtml(p.personal.phone)} | ${escapeHtml(labels.email)} : ${escapeHtml(p.personal.email)}</p>
    </header>

    <section class="cv-section">
      <h2 class="cv-section-title">${escapeHtml(labels.education)}</h2>
      ${eduHtml}
    </section>

    <section class="cv-section">
      <h2 class="cv-section-title">${escapeHtml(labels.experience)}</h2>
      ${expHtml}
    </section>

    ${projHtml}

    <section class="cv-section">
      <h2 class="cv-section-title">${escapeHtml(labels.skills)}</h2>
      <div class="cv-plain-line"><strong>${escapeHtml(labels.langPrefix)}</strong> ${escapeHtml(p.skills.languages[lang] || p.skills.languages.en)}</div>
      <div class="cv-plain-line"><strong>${escapeHtml(labels.itPrefix)}</strong> ${escapeHtml(p.skills.it[lang] || p.skills.it.en)}</div>
    </section>

    ${interestsHtml}
  `;

  requestAnimationFrame(checkA4Fit);
}

function checkA4Fit() {
  const sheet = $("resume-preview");
  const badge = $("a4-fit-badge");
  if (!sheet || !badge) return;
  // 297mm ≈ 1122.5px at 96dpi
  const maxPx = 1124;
  const h = sheet.scrollHeight;
  if (h <= maxPx) {
    badge.className = "fit-badge fit-ok";
    badge.textContent = "✓ 完美契合单页 A4";
  } else {
    badge.className = "fit-badge fit-warn";
    badge.textContent = "⚠ 内容略超 1 页（建议勾选“紧凑行距”）";
  }
}

/* ---------- Tab 3: Profile Library ---------- */
function bindProfileControls() {
  $("prof-local-gemini-key").value = localStorage.getItem(STORAGE_KEYS.LOCAL_GEMINI_KEY) || "";
  $("prof-local-gemini-key").addEventListener("input", (e) => {
    localStorage.setItem(STORAGE_KEYS.LOCAL_GEMINI_KEY, e.target.value.trim());
  });

  $("profile-lang-switch")
    .querySelectorAll(".lang-btn")
    .forEach((btn) => {
      btn.addEventListener("click", () => {
        state.profileEditLang = btn.dataset.lang;
        syncLangButtons("profile-lang-switch", state.profileEditLang);
        renderProfileExperiences();
      });
    });

  $("btn-export-profile").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(state.profile, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "profile.json";
    a.click();
    showToast("已导出 profile.json");
  });

  $("import-profile-input").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      state.profile = JSON.parse(await file.text());
      saveProfile();
      renderProfileForm();
      buildDraftFromProfile(state.resumeLang, state.jobs.find((j) => j.id === state.activeJobId));
      renderStudioEditors();
      renderA4Preview();
      showToast("已导入 profile.json");
    } catch {
      showToast("profile.json 格式无效");
    }
    e.target.value = "";
  });

  $("btn-reset-profile").addEventListener("click", () => {
    if (!state.defaultProfile) return;
    state.profile = structuredClone(state.defaultProfile);
    localStorage.removeItem(STORAGE_KEYS.PROFILE);
    renderProfileForm();
    buildDraftFromProfile(state.resumeLang, state.jobs.find((j) => j.id === state.activeJobId));
    renderStudioEditors();
    renderA4Preview();
    showToast("已恢复为仓库默认经历库");
  });
}

function bindField(id, getter, setter) {
  const el = $(id);
  el.value = getter() || "";
  el.oninput = () => {
    setter(el.value);
    saveProfile();
    renderA4Preview();
  };
}

function renderProfileForm() {
  const p = state.profile;
  if (!p) return;

  bindField("prof-name", () => p.personal.name, (v) => (p.personal.name = v));
  bindField("prof-phone", () => p.personal.phone, (v) => (p.personal.phone = v));
  bindField("prof-email", () => p.personal.email, (v) => (p.personal.email = v));

  bindField("prof-headline-fr", () => p.personal.headline.fr, (v) => (p.personal.headline.fr = v));
  bindField("prof-headline-en", () => p.personal.headline.en, (v) => (p.personal.headline.en = v));
  bindField("prof-headline-zh", () => p.personal.headline.zh, (v) => (p.personal.headline.zh = v));

  bindField("prof-lang-fr", () => p.skills.languages.fr, (v) => (p.skills.languages.fr = v));
  bindField("prof-lang-en", () => p.skills.languages.en, (v) => (p.skills.languages.en = v));
  bindField("prof-lang-zh", () => p.skills.languages.zh, (v) => (p.skills.languages.zh = v));

  bindField("prof-it-fr", () => p.skills.it.fr, (v) => (p.skills.it.fr = v));
  bindField("prof-it-en", () => p.skills.it.en, (v) => (p.skills.it.en = v));
  bindField("prof-it-zh", () => p.skills.it.zh, (v) => (p.skills.it.zh = v));

  bindField("prof-int-fr", () => p.interests.fr, (v) => (p.interests.fr = v));
  bindField("prof-int-en", () => p.interests.en, (v) => (p.interests.en = v));
  bindField("prof-int-zh", () => p.interests.zh, (v) => (p.interests.zh = v));

  renderProfileExperiences();
}

function renderProfileExperiences() {
  const p = state.profile;
  const lang = state.profileEditLang;
  const wrap = $("profile-experiences-container");

  wrap.innerHTML = [
    ...p.experiences.map(
      (exp, idx) => `
      <div class="prof-exp-block">
        <div class="form-grid-2">
          <div class="field">
            <label>公司 (${lang.toUpperCase()})</label>
            <input type="text" class="input full-width" data-pexp-company="${idx}" value="${escapeHtml(exp.company[lang] || "")}" />
          </div>
          <div class="field">
            <label>职位 (${lang.toUpperCase()})</label>
            <input type="text" class="input full-width" data-pexp-role="${idx}" value="${escapeHtml(exp.role[lang] || "")}" />
          </div>
        </div>
        <div class="field">
          <label>经历要点（每行一条）</label>
          <textarea class="textarea" rows="4" data-pexp-bullets="${idx}">${escapeHtml((exp.bullets[lang] || []).join("\n"))}</textarea>
        </div>
      </div>
    `
    ),
    ...p.projects.map(
      (pr, idx) => `
      <div class="prof-exp-block">
        <div class="field">
          <label>战略项目标题 (${lang.toUpperCase()})</label>
          <input type="text" class="input full-width" data-pproj-title="${idx}" value="${escapeHtml(pr.title[lang] || "")}" />
        </div>
        <div class="field">
          <label>项目要点（每行一条）</label>
          <textarea class="textarea" rows="3" data-pproj-bullets="${idx}">${escapeHtml((pr.bullets[lang] || []).join("\n"))}</textarea>
        </div>
      </div>
    `
    )
  ].join("");

  wrap.querySelectorAll("[data-pexp-company]").forEach((el) => {
    el.addEventListener("input", () => {
      p.experiences[Number(el.dataset.pexpCompany)].company[lang] = el.value;
      saveProfile();
    });
  });
  wrap.querySelectorAll("[data-pexp-role]").forEach((el) => {
    el.addEventListener("input", () => {
      p.experiences[Number(el.dataset.pexpRole)].role[lang] = el.value;
      saveProfile();
    });
  });
  wrap.querySelectorAll("[data-pexp-bullets]").forEach((el) => {
    el.addEventListener("input", () => {
      p.experiences[Number(el.dataset.pexpBullets)].bullets[lang] = el.value
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
      saveProfile();
    });
  });
  wrap.querySelectorAll("[data-pproj-title]").forEach((el) => {
    el.addEventListener("input", () => {
      p.projects[Number(el.dataset.pprojTitle)].title[lang] = el.value;
      saveProfile();
    });
  });
  wrap.querySelectorAll("[data-pproj-bullets]").forEach((el) => {
    el.addEventListener("input", () => {
      p.projects[Number(el.dataset.pprojBullets)].bullets[lang] = el.value
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
      saveProfile();
    });
  });
}

init();

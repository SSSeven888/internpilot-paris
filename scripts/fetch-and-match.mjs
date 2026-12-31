import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

/**
 * Load .env file if present (zero external dependencies)
 */
async function loadDotEnv() {
  const envPath = path.join(ROOT_DIR, ".env");
  try {
    const content = await fs.readFile(envPath, "utf8");
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eqIdx = line.indexOf("=");
      if (eqIdx === -1) continue;
      const key = line.slice(0, eqIdx).trim();
      let val = line.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  } catch {
    // .env not required (e.g., in GitHub Actions where secrets come from env)
  }
}

/**
 * Server-side Apify title exclusions (saves Apify free-tier credits)
 */
const APIFY_TITLE_EXCLUSIONS = [
  "Software",
  "Developer",
  "Développeur",
  "Développeuse",
  "Frontend",
  "Backend",
  "Fullstack",
  "Full-stack",
  "DevOps",
  "Supply Chain",
  "Procurement",
  "Purchasing",
  "Buyer",
  "Achats",
  "Acheteur",
  "Logistique",
  "Logistics",
  "Accounting",
  "Accountant",
  "Comptable",
  "Comptabilité",
  "Audit",
  "Alternance",
  "Apprentissage",
  "Apprenti",
  "Septembre 2027",
  "September 2027",
  "Juillet 2027",
  "July 2027",
  "Summer 2027"
];

/**
 * Pass 1: Local hard keyword exclusion (EN / FR / ZH)
 * Excludes: Procurement/Supply Chain, Software Engineering, Accounting
 * Preserves: Finance, Business Control / Contrôle de gestion, Marketing, Project Management, Strategy, BD
 */
const EXCLUDE_TITLE_PATTERN = new RegExp(
  [
    // Procurement & Supply Chain
    "supply\\s*chain",
    "procurement",
    "purchasing",
    "\\bbuyer\\b",
    "\\bsourcing\\b",
    "logistics?",
    "\\bachats?\\b",
    "\\bacheteur(se)?\\b",
    "approvisionnement",
    "logistique",
    "采购",
    "供应链",
    "物流",
    // Software Engineering / Dev
    "\\bsoftware\\b",
    "\\bdeveloper\\b",
    "\\bfront[-\\s]?end\\b",
    "\\bback[-\\s]?end\\b",
    "\\bfull[-\\s]?stack\\b",
    "\\bfullstack\\b",
    "\\bdevops\\b",
    "\\bsre\\b",
    "\\bios\\b",
    "\\bandroid\\b",
    "d[ée]veloppeur(se)?",
    "ing[ée]nieur\\s+logiciel",
    "ing[ée]nieur\\s+informatique",
    "\\bqa\\s+engineer\\b",
    "\\bdata\\s+engineer\\b",
    "\\bcloud\\s+engineer\\b",
    "\\bcyber\\s*security\\b",
    "软件",
    "开发工程师",
    "后端",
    "前端",
    "程序员",
    // Accounting
    "\\baccounting\\b",
    "\\baccountant\\b",
    "\\bbookkeeping\\b",
    "statutory\\s+audit",
    "\\bcomptable\\b",
    "\\bcomptabilit[ée]\\b",
    "commissariat\\s+aux\\s+comptes",
    "audit\\s+l[ée]gal",
    "会计",
    "出纳",
    "做账",
    "审计",
    // Apprenticeship (Alternance != 6-month Stage)
    "\\balternance\\b",
    "\\bapprentissage\\b",
    "\\bapprenti(e)?\\b",
    // Clearly outside Feb-Mar 2027 start window in title
    "(septembre|september|octobre|october|juillet|july|juin|june|ao[uû]t|august|summer|[ée]t[ée]|rentr[ée]e|automne|fall)\\s*2027"
  ].join("|"),
  "i"
);

async function loadProfile() {
  const profilePath = path.join(ROOT_DIR, "profile.json");
  const raw = await fs.readFile(profilePath, "utf8");
  return JSON.parse(raw);
}

/**
 * Fetch Paris internships posted in the last 24h from Apify
 */
async function fetchParisInternships24h({ token, actorId, limit }) {
  if (!token) {
    throw new Error(
      "Missing APIFY_TOKEN. Get your Personal API Token (starts with apify_api_...) from Apify Console -> Settings -> API & Integrations."
    );
  }
  if (!token.startsWith("apify_api_")) {
    console.warn(
      "[Warn] APIFY_TOKEN does not start with 'apify_api_'. Make sure you provided the Personal API Token and NOT your Apify User ID."
    );
  }

  // Apify REST API requires '~' instead of '/' in actor IDs
  const apiActorId = actorId.replace("/", "~");
  const url = `https://api.apify.com/v2/acts/${encodeURIComponent(
    apiActorId
  )}/run-sync-get-dataset-items?token=${encodeURIComponent(token)}&format=json&clean=true`;

  // Exact schema for fantastic-jobs/advanced-linkedin-job-search-api
  const runInput = {
    timeRange: "24h",
    locationSearch: ["Paris, France"],
    aiEmploymentTypeFilter: ["INTERN"],
    titleExclusionSearch: APIFY_TITLE_EXCLUSIONS,
    descriptionType: "text",
    excludeATSDuplicate: true,
    limit
  };

  console.log(
    `[Apify] Running actor ${actorId} (Paris, 24h, INTERN, limit=${limit}, server-side exclusions=${APIFY_TITLE_EXCLUSIONS.length})...`
  );
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(120_000),
    body: JSON.stringify(runInput)
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Apify API error (${resp.status}): ${errText.slice(0, 400)}`);
  }

  const items = await resp.json();
  if (!Array.isArray(items)) {
    throw new Error(`Unexpected Apify response format: ${typeof items}`);
  }
  return items;
}

/**
 * Normalize LinkedIn Actor output fields & run Pass 1 rule filtering
 */
function normalizeAndFilterJobs(rawJobs) {
  const kept = [];
  const seen = new Set();

  for (const job of rawJobs) {
    const title = String(
      job.title || job.job_title || job.positionName || job.name || ""
    ).trim();
    const company = String(
      job.organization ||
        job.company_name ||
        job.companyName ||
        job.company?.name ||
        job.company ||
        "Unknown Company"
    ).trim();
    const location = String(
      (Array.isArray(job.locations_derived) && job.locations_derived[0]) ||
        (Array.isArray(job.cities_derived) && job.cities_derived[0]) ||
        job.location ||
        job.formattedLocation ||
        "Paris, France"
    ).trim();
    const url = String(
      job.url || job.job_url || job.jobUrl || job.applyUrl || job.link || ""
    ).trim();
    const description = String(
      job.description_text ||
        job.description ||
        job.descriptionText ||
        job.jobDescription ||
        ""
    )
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    if (!title) continue;
    const dedupeKey = url || `${company.toLowerCase()}::${title.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;

    if (EXCLUDE_TITLE_PATTERN.test(title)) {
      console.log(`[Rule Exclude] ${title} @ ${company}`);
      continue;
    }

    seen.add(dedupeKey);
    kept.push({
      id: String(
        job.id ||
          job.job_id ||
          Buffer.from(dedupeKey).toString("base64url").slice(0, 16)
      ),
      title,
      company,
      location,
      url,
      posted_at:
        job.date_posted ||
        job.posted_at ||
        job.publishedAt ||
        new Date().toISOString(),
      employment_type:
        (Array.isArray(job.employment_type)
          ? job.employment_type.join(", ")
          : job.employment_type) || "Internship / Stage",
      description: description.slice(0, 4500)
    });
  }

  return kept;
}

/**
 * Call Gemini API with automatic model fallback & retry on 429/503
 */
async function callGeminiJson({ apiKey, preferredModel, prompt }) {
  if (!apiKey) {
    throw new Error("Missing GEMINI_API_KEY.");
  }

  const fallbackModels = [
    preferredModel,
    "gemini-flash-lite-latest",
    "gemini-3-flash-preview",
    "gemini-3.5-flash-lite"
  ].filter((m, idx, arr) => m && arr.indexOf(m) === idx);

  const payload = {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.25,
      responseMimeType: "application/json"
    }
  };

  let lastError = null;

  for (const model of fallbackModels) {
    const cleanModel = model.replace(/^models\//, "");
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      cleanModel
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    for (let attempt = 0; attempt < 2; attempt++) {
      let resp;
      try {
        resp = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(35_000),
          body: JSON.stringify(payload)
        });
      } catch (err) {
        lastError = `${cleanModel} (network/timeout): ${err.message}`;
        break;
      }

      if (resp.ok) {
        const data = await resp.json();
        const text =
          data?.candidates?.[0]?.content?.parts
            ?.map((p) => p.text || "")
            .join("")
            .trim() || "";
        if (!text) {
          lastError = `Empty Gemini response from ${cleanModel}`;
          break;
        }
        const cleaned = text
          .replace(/^```json\s*/i, "")
          .replace(/^```\s*/i, "")
          .replace(/\s*```$/i, "")
          .trim();
        try {
          return JSON.parse(cleaned);
        } catch (parseErr) {
          lastError = `${cleanModel} (JSON parse): ${parseErr.message}`;
          continue;
        }
      }

      const errBody = await resp.text();
      lastError = `${cleanModel} (HTTP ${resp.status}): ${errBody.slice(0, 260)}`;

      if (resp.status === 429 || resp.status === 503) {
        await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
        continue;
      }
      // 404 or unsupported -> try next model immediately
      break;
    }
  }

  throw new Error(`Gemini API failed across models. Last error: ${lastError}`);
}

/**
 * Pass 2: Gemini language detection, exclusion check, scoring, and experience-focused resume tailoring
 */
async function matchAndTailorJob(job, profile, { apiKey, model }) {
  const prompt = `
你是一位在巴黎工作的资深商科求职顾问（熟悉法国 Grande École / EDHEC 实习招聘标准）。
请严格对照【候选人真实经历库】与【LinkedIn 岗位 JD】，完成筛选、打分和定制简历改写。

【铁律 - 绝对不可违反】
1. 唯一事实来源：只能使用【候选人真实经历库】中存在的公司、项目、时间、技能和数据，严禁编造任何未提及的经历、工具或指标。
2. 语言一致：根据 JD 的主体语言判断 language（"fr" | "en" | "zh" | "other"）。tailored_headline、tailored_experiences 和 tailored_projects 必须完全使用与 JD 一致的语言撰写（若 JD 为法语则全部用法语专业职场表达；若为英语则用英语；若为中文则用中文）。
3. 排除方向判断：如果该岗位实质上属于以下任一方向，必须将 is_excluded_category 设为 true：
   - 采购 / 供应链 / 物流 (Procurement, Supply Chain, Buyer, Achats, Logistique)
   - 软件开发 / 工程师 / 程序员 / DevOps (Software Engineering, Developer, Développeur)
   - 纯会计 / 做账 / 法定审计 (Accounting, Comptabilité, Statutory Audit)
   注意：财务分析、金融、商业控制 (Business Control / Contrôle de gestion)、FP&A、市场营销、项目管理 (Chef de projet)、商业拓展 (Business Development)、定价 (Pricing)、战略咨询均属于保留方向，不可误判排除。
4. 入职时间筛选（目标：2027年2月–3月开始的实习）：
   - 请仔细阅读 JD 中的开始时间（如 février 2027、mars 2027、Feb/Mar 2027、début mars、Q1 2027、dès que possible / ASAP、juillet 2027、septembre 2027 等）。
   - start_date_match 只能取以下三个值之一：
     - "exact"：明确写明在 2027年2月 或 2027年3月 开始（含“2-3月”、“février/mars 2027”、“Q1 2027”）。
     - "compatible"：JD 未注明具体开始月份，或写明 "ASAP / dès que possible / flexible" 且与 2027年2-3月入职不冲突。
     - "mismatch"：JD 明确要求其他月份开始（如 2027年4月、5月、6月、7月、8月、9月、夏季/秋季，或明确写死仅限2027年1月初且不可推迟）。
5. 简历侧重过往经历：重点针对候选人的 3 段实习经历（exp-cgn, exp-pyed, exp-oss）和 2 个核心项目（proj-easysales, proj-nus）进行筛选与改写。
   - 请充分调用每段经历的 fact_bank，根据当前 JD 的方向灵活突出最匹配的真实战绩（例如：BD/合作/活动岗重点突出 EnerGaïa 展会零预约约见 EDF 等 3 家市场经理 + Excel 谈判追踪表 + NUS 谈判科研；财务/商业控制/定价岗重点突出 186 家企业财务尽调 + 3 家供应商定价分析 + EasySales B2B 定价模型与 KPI Dashboard；市场岗重点突出 5 类人群细分 + 74 次访问/11 次咨询 + 18 条推介视频 + 品牌运营）。
   - 控制篇幅：每段经历保留 2-3 条精炼有力、含动作动词与量化结果的 bullet，并在 tailored_projects 中通过 included (true/false) 智能决定是否展示某项目，确保整份简历完美排入一页 A4。

【候选人真实经历库 (profile.json)】
${JSON.stringify(profile, null, 2)}

【岗位 JD】
职位标题: ${job.title}
公司名称: ${job.company}
地点: ${job.location}
发布时间: ${job.posted_at}
JD 正文:
${job.description}

请严格返回以下 JSON 结构（不要包含多余说明文字）：
{
  "language": "fr" | "en" | "zh" | "other",
  "is_excluded_category": true | false,
  "exclude_reason": "若排除则用中文写明原因，否则为空字符串",
  "start_date_match": "exact" | "compatible" | "mismatch",
  "start_date_label": "简洁中文标注提取到的开始时间，如 2027年2月、2027年3月、2027年2-3月、ASAP/可协商、未注明时间、2027年9月 等",
  "category": "岗位类别标签，如 Finance / Business Control、Partnerships / BD、Marketing、Project Management、Strategy / Consulting 等",
  "match_score": 0到100的整数,
  "match_summary": "用简洁中文写 1-2 句评估：为什么匹配、核心加分项和潜在短板",
  "strengths": ["核心优势1（中文简述）", "核心优势2（中文简述）"],
  "matched_keywords": ["已命中的JD高频关键词1", "关键词2", "关键词3"],
  "missing_keywords": ["JD提到但简历较弱的关键词1", "关键词2"],
  "tailored_headline": "与JD语言一致的简历顶部定位行（保留6个月实习及2027年2-3月可入职信息）",
  "tailored_experiences": [
    {
      "id": "exp-cgn",
      "role": "与JD语言一致且符合事实的实习职位名",
      "bullets": ["改写要点1", "改写要点2", "改写要点3"]
    },
    {
      "id": "exp-pyed",
      "role": "与JD语言一致且符合事实的实习职位名",
      "bullets": ["改写要点1", "改写要点2"]
    },
    {
      "id": "exp-oss",
      "role": "与JD语言一致且符合事实的实习职位名",
      "bullets": ["改写要点1", "改写要点2"]
    }
  ],
  "tailored_projects": [
    {
      "id": "proj-easysales",
      "included": true,
      "title": "与JD语言一致的项目名称",
      "bullets": ["改写要点1", "改写要点2"]
    },
    {
      "id": "proj-nus",
      "included": true,
      "title": "与JD语言一致的项目名称",
      "bullets": ["改写要点1"]
    }
  ]
}
`.trim();

  return await callGeminiJson({ apiKey, preferredModel: model, prompt });
}

async function mergeArchive(newJobs) {
  const archivePath = path.join(ROOT_DIR, "data", "jobs_archive.json");
  let existing = [];
  try {
    const raw = await fs.readFile(archivePath, "utf8");
    const parsed = JSON.parse(raw);
    existing = Array.isArray(parsed.jobs) ? parsed.jobs : [];
  } catch {
    existing = [];
  }

  const byId = new Map();
  for (const item of existing) {
    byId.set(item.id, item);
  }
  for (const item of newJobs) {
    byId.set(item.id, item);
  }

  // Keep last 14 days, max 250 jobs
  const cutoffMs = Date.now() - 14 * 24 * 60 * 60 * 1000;
  const merged = Array.from(byId.values())
    .filter((j) => {
      const ts = Date.parse(j.fetched_at || j.posted_at || "");
      return Number.isNaN(ts) || ts >= cutoffMs;
    })
    .sort((a, b) => (b.match_score || 0) - (a.match_score || 0))
    .slice(0, 250);

  await fs.writeFile(
    archivePath,
    JSON.stringify(
      {
        updated_at: new Date().toISOString(),
        total_jobs: merged.length,
        jobs: merged
      },
      null,
      2
    ),
    "utf8"
  );
}

async function main() {
  await loadDotEnv();
  const isDryRun = process.argv.includes("--dry-run");
  const profile = await loadProfile();

  if (isDryRun) {
    console.log("[Dry Run] Profile loaded successfully:", profile.personal.name);
    console.log(
      "[Dry Run] Experiences:",
      profile.experiences.map((e) => e.id).join(", "),
      "| Projects:",
      profile.projects.map((p) => p.id).join(", ")
    );
    const sampleCheck = [
      { title: "Stage Assistant Chef de Projet Digital", company: "L'Oréal" },
      { title: "Stage Achats & Supply Chain", company: "Carrefour" },
      { title: "Full Stack Software Developer Intern", company: "Doctolib" },
      { title: "Stagiaire Comptable Général", company: "Cabinet XYZ" },
      { title: "Business Control / FP&A Intern (6 months)", company: "Schneider Electric" }
    ];
    const filtered = normalizeAndFilterJobs(sampleCheck);
    console.log(
      `[Dry Run] Rule filter test: kept ${filtered.length}/${sampleCheck.length} ->`,
      filtered.map((j) => j.title)
    );
    return;
  }

  const apifyToken = process.env.APIFY_TOKEN;
  const actorId =
    process.env.APIFY_ACTOR_ID || "fantastic-jobs/advanced-linkedin-job-search-api";
  const geminiApiKey = process.env.GEMINI_API_KEY;
  const geminiModel = process.env.GEMINI_MODEL || "gemini-flash-lite-latest";
  const limit = Number(process.env.MAX_JOBS_FETCH || 30);
  const minMatchScore = Number(process.env.MIN_MATCH_SCORE ?? 65);
  const topN = Number(process.env.TOP_N_JOBS || 15);

  const rawJobs = await fetchParisInternships24h({
    token: apifyToken,
    actorId,
    limit
  });
  console.log(`[Apify] Fetched ${rawJobs.length} raw jobs.`);

  const filteredJobs = normalizeAndFilterJobs(rawJobs);
  console.log(
    `[Filter] Kept ${filteredJobs.length} jobs after Pass 1 keyword exclusions.`
  );

  const matchedResults = [];
  const nowIso = new Date().toISOString();

  for (let i = 0; i < filteredJobs.length; i++) {
    const job = filteredJobs[i];
    console.log(
      `[Gemini ${i + 1}/${filteredJobs.length}] Analyzing: ${job.title} @ ${job.company}`
    );
    try {
      const ai = await matchAndTailorJob(job, profile, {
        apiKey: geminiApiKey,
        model: geminiModel
      });

      if (ai.is_excluded_category) {
        console.log(`  -> Excluded by AI: ${ai.exclude_reason || "Excluded category"}`);
        continue;
      }
      if (!["en", "fr", "zh"].includes(ai.language)) {
        console.log(`  -> Skipped unsupported language: ${ai.language}`);
        continue;
      }
      if (ai.start_date_match === "mismatch") {
        console.log(
          `  -> Excluded by start date (${ai.start_date_label || "not Feb-Mar 2027"})`
        );
        continue;
      }
      if (Number(ai.match_score || 0) < minMatchScore) {
        console.log(`  -> Filtered out (Score=${ai.match_score} < ${minMatchScore})`);
        continue;
      }

      matchedResults.push({
        ...job,
        ...ai,
        fetched_at: nowIso
      });
      console.log(
        `  -> Kept! Lang=${ai.language}, Score=${ai.match_score}, Start=${ai.start_date_label || ai.start_date_match || "unknown"}`
      );
    } catch (err) {
      console.error(`  -> Error analyzing "${job.title}":`, err.message);
    }

    await new Promise((r) => setTimeout(r, 400));
  }

  // Rank by match_score (giving explicit Feb-Mar 2027 start dates a slight priority tie-boost) and keep Top N
  matchedResults.sort((a, b) => {
    const rankA = (a.match_score || 0) + (a.start_date_match === "exact" ? 4 : 0);
    const rankB = (b.match_score || 0) + (b.start_date_match === "exact" ? 4 : 0);
    if (rankB !== rankA) return rankB - rankA;
    return (b.match_score || 0) - (a.match_score || 0);
  });

  const topResults = matchedResults.slice(0, topN);

  const dataDir = path.join(ROOT_DIR, "data");
  await fs.mkdir(dataDir, { recursive: true });

  const todayPayload = {
    updated_at: nowIso,
    source: "apify-linkedin-paris-24h",
    is_demo: false,
    min_match_score: minMatchScore,
    top_n: topN,
    target_start_window: "2027-02 ~ 2027-03",
    total_fetched: rawJobs.length,
    total_after_rules: filteredJobs.length,
    total_qualified: matchedResults.length,
    total_matched: topResults.length,
    jobs: topResults
  };

  await fs.writeFile(
    path.join(dataDir, "jobs_today.json"),
    JSON.stringify(todayPayload, null, 2),
    "utf8"
  );
  await mergeArchive(topResults);

  console.log(
    `[Done] Saved Top ${topResults.length}/${matchedResults.length} qualified Paris Feb-Mar 2027 internships (>=${minMatchScore}) to data/jobs_today.json.`
  );
}

main().catch((err) => {
  console.error("[Fatal]", err);
  process.exit(1);
});

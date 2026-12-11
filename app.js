/* 糖尿病改善サポート
 * Supabase URL / anon key はプロジェクト設定後に入力してください。
 * service_role key や AI API の秘密鍵をこのファイルに書かないでください。
 */
const SUPABASE_URL = "https://tctkhemzqvfvxlgmppqe.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_did2Q9iMxhcVNvYN_hXrFw_Ks_kaT4J";
const API_URL = "https://diabetes-support-api.minase-dess.workers.dev";
// Keep email confirmation links on the real GitHub Pages app, even if signup
// starts from a cached, preview, or otherwise nested URL.
const AUTH_REDIRECT_URL = "https://blue4116.github.io/tousitu_File/";
const supabaseReady = window.supabase && SUPABASE_URL.startsWith("https://") && !SUPABASE_URL.includes("YOUR_") && !SUPABASE_ANON_KEY.includes("YOUR_");
const db = supabaseReady ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

const $ = (id) => document.getElementById(id);
let currentUser = null;
let meals = [], glucoseRecords = [], bodyRecords = [];
let analysisResult = null;
let reminderTimer = null;
const MAX_MEAL_PHOTOS = 4;
const MAX_MEAL_PHOTO_BYTES = 8 * 1024 * 1024;
const MAX_MEAL_PHOTO_FILE_BYTES = 2 * 1024 * 1024;
let photoPreviewUrls = [];
let preparedMealPhotos = [];
let photoLibraryItems = [];
let photoLibrarySignedUrls = new Map();
let photoLibraryLoadedAt = 0;
let photoLibraryRequest = null;
const CARB_GOAL_KEY = "diabetes-support-carb-goal-v1";
/* 調味料の早見データ。100gあたりの炭水化物（≒糖質：調味料は食物繊維がほぼ0）とカロリー、
   小さじ1・大さじ1の重さ（g）。日本食品標準成分表（八訂）増補2023年をもとにした目安で、
   商品や種類で変わります。正確な値は商品の栄養成分表示を確認してください。 */
const SEASONINGS = [
  { id:"sugar",     name:"砂糖（上白糖）",               carbs:99.3, kcal:391, tsp:3, tbsp:9 },
  { id:"honey",     name:"はちみつ",                     carbs:81.9, kcal:329, tsp:7, tbsp:21 },
  { id:"mirin",     name:"みりん（本みりん）",           carbs:43.2, kcal:241, tsp:6, tbsp:18 },
  { id:"sake",      name:"料理酒（清酒）",               carbs:4.9,  kcal:103, tsp:5, tbsp:15 },
  { id:"shoyu",     name:"しょうゆ（こいくち）",         carbs:10.1, kcal:71,  tsp:6, tbsp:18 },
  { id:"miso",      name:"みそ（米みそ・淡色辛みそ）",   carbs:21.9, kcal:182, tsp:6, tbsp:18 },
  { id:"ketchup",   name:"トマトケチャップ",             carbs:27.6, kcal:106, tsp:6, tbsp:18 },
  { id:"worcester", name:"ウスターソース",               carbs:27.1, kcal:117, tsp:6, tbsp:18 },
  { id:"mayo",      name:"マヨネーズ（全卵型）",         carbs:3.6,  kcal:668, tsp:4, tbsp:12 },
  { id:"salad-oil", name:"サラダ油",                     carbs:0,    kcal:921, tsp:4, tbsp:12 },
  { id:"sesame-oil",name:"ごま油",                       carbs:0,    kcal:921, tsp:4, tbsp:12 },
  { id:"salt",      name:"食塩",                         carbs:0,    kcal:0,   tsp:6, tbsp:18 }
];
let pendingSeasonings = [];
const REMINDER_KEY = "diabetes-support-reminders-v1";
const localDemoKey = "diabetes-support-demo-records-v1";

function localDateTimeValue(date = new Date()) {
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60000).toISOString().slice(0,16);
}
["mealAt","glucoseAt","bodyAt"].forEach(id => { $(id).value = localDateTimeValue(); });

function setMessage(id, text, isError=false) {
  $(id).textContent = text;
  $(id).style.color = isError ? "#a3332b" : "";
}
function showApp() {
  $("appContent").classList.toggle("hidden", !currentUser);
  $("authPanel").classList.toggle("hidden", !!currentUser);
  $("logoutBtn").classList.toggle("hidden", !currentUser);
  $("userLabel").textContent = currentUser ? currentUser.email : "未ログイン";
  $("setupNotice").classList.toggle("hidden", supabaseReady);
}
function setActiveTab(name) {
  document.querySelectorAll(".tab").forEach(b => b.classList.toggle("active", b.dataset.tab === name));
  document.querySelectorAll(".tab-panel").forEach(p => p.classList.toggle("hidden", p.id !== `tab-${name}`));
}
document.querySelectorAll(".tab").forEach(b => b.addEventListener("click", () => {
  setActiveTab(b.dataset.tab);
  if (b.dataset.tab === "photos") loadPhotoLibrary();
}));

function explainAuthError(error) {
  const code = String(error?.code || error?.name || "").toLowerCase();
  const message = String(error?.message || "").toLowerCase();
  if (code.includes("email_address_not_authorized") || message.includes("email address not authorized")) return "この宛先には確認メールを送れません。キャリアメール固有の問題ではなく、現在のSupabase標準送信はプロジェクトのメンバー宛に限られています。外部宛の送信サービスをSupabaseに設定してください。";
  if (code.includes("over_email_send_rate_limit") || message.includes("email rate limit")) return "確認メールの送信上限に達しました。しばらく待つか、カスタムSMTPの設定後に再送してください。";
  if (code.includes("email_not_confirmed") || message.includes("email not confirmed")) return "確認メールのリンクを開いてから、もう一度ログインしてください。";
  if (code.includes("invalid_credentials") || code.includes("user_not_found")) return "メールアドレスまたはパスワードを確認してください。";
  if (code.includes("email_exists") || code.includes("user_already_exists")) return "このメールアドレスは登録済みの可能性があります。ログインするか、確認メールを再送してください。";
  if (code.includes("email_address_invalid") || message.includes("invalid email")) return "メールアドレスの形式を確認してください。";
  if (code.includes("weak_password") || message.includes("password should be at least")) return "パスワードは6文字以上で入力してください。";
  if (code.includes("signup_disabled")) return "現在、新規登録が停止されています。Supabaseの「新規ユーザー登録」設定を確認してください。";
  if (message.includes("failed to fetch") || message.includes("network")) return "通信できませんでした。インターネット接続を確認して、もう一度お試しください。";
  return error?.message || "処理に失敗しました。入力内容と通信状態を確認して、もう一度お試しください。";
}

async function authAction(mode) {
  if (!db) { setMessage("authMessage", "Supabase設定がまだです。READMEの手順でURLと公開キーを設定してください。", true); return; }
  const email = $("email").value.trim(), password = $("password").value;
  if (!email || password.length < 6) { setMessage("authMessage", "メールアドレスと6文字以上のパスワードを入力してください。", true); return; }
  const buttons = [$("loginBtn"), $("signupBtn"), $("resendConfirmationBtn")];
  buttons.forEach(button => button.disabled = true);
  setMessage("authMessage", "処理中です…");
  try {
    const result = mode === "signup"
      ? await db.auth.signUp({email, password, options:{emailRedirectTo:AUTH_REDIRECT_URL}})
      : await db.auth.signInWithPassword({email, password});
    if (result.error) throw result.error;
    if (mode === "signup" && !result.data.session) {
      $("resendConfirmationBtn").classList.remove("hidden");
      const likelyExisting = result.data.user?.identities?.length === 0;
      setMessage("authMessage", likelyExisting
        ? "このメールアドレスは登録済みの可能性があります。ログインするか、未確認の場合は確認メールを再送してください。"
        : "登録情報を受け付けました。確認メールのリンクを開いてからログインしてください。メールが届かない場合は、迷惑メールとSupabaseのメール送信設定を確認してください。");
      return;
    }
    currentUser = result.data.user;
    await loadRecords();
    showApp();
    setMessage("authMessage", "ログインしました。");
    startReminderLoop();
  } catch (error) {
    console.error("Authentication failed", error?.code || error?.name || "unknown");
    const code = String(error?.code || "").toLowerCase();
    if (code.includes("email_exists") || code.includes("user_already_exists") || code.includes("email_not_confirmed")) {
      $("resendConfirmationBtn").classList.remove("hidden");
    }
    setMessage("authMessage", explainAuthError(error), true);
  } finally {
    buttons.forEach(button => button.disabled = false);
  }
}
$("authForm").addEventListener("submit", e => { e.preventDefault(); authAction("login"); });
$("signupBtn").addEventListener("click", () => authAction("signup"));
$("resendConfirmationBtn").addEventListener("click", async () => {
  const email = $("email").value.trim();
  if (!db || !email) { setMessage("authMessage", "確認メールを送るメールアドレスを入力してください。", true); return; }
  const button = $("resendConfirmationBtn"); button.disabled = true;
  setMessage("authMessage", "確認メールを再送しています…");
  try {
    const {error} = await db.auth.resend({type:"signup",email,options:{emailRedirectTo:AUTH_REDIRECT_URL}});
    if (error) throw error;
    setMessage("authMessage", "再送を受け付けました。受信箱と迷惑メールを確認してください。届かない場合は、Supabaseの標準メール送信制限が原因の可能性があります。");
  } catch (error) {
    setMessage("authMessage", explainAuthError(error), true);
  } finally { button.disabled = false; }
});
$("logoutBtn").addEventListener("click", async () => {
  if (db) await db.auth.signOut();
  currentUser = null; meals=[]; glucoseRecords=[]; bodyRecords=[]; showApp(); renderAll();
});

if (db) {
  db.auth.getSession().then(async ({data}) => {
    if (data.session) {
      currentUser = data.session.user;
      await loadRecords();
      showApp();
      startReminderLoop();
    } else showApp();
  });
  db.auth.onAuthStateChange(async (_event, session) => {
    if (session && !currentUser) {
      currentUser = session.user; await loadRecords(); showApp(); startReminderLoop();
    }
  });
} else showApp();

async function getRows(table) {
  return apiRequest(table);
}
async function apiRequest(path, {method="GET", body} = {}) {
  if (!db) throw new Error("Supabaseの設定がありません。");
  const {data:{session}} = await db.auth.getSession();
  if (!session?.access_token) throw new Error("ログインし直してください。");
  const response = await fetch(`${API_URL}/api/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      ...(body ? {"Content-Type":"application/json"} : {})
    },
    ...(body ? {body:JSON.stringify(body)} : {})
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || `保存先との通信に失敗しました（${response.status}）。`);
  return result;
}
async function loadRecords() {
  if (!db || !currentUser) return;
  try {
    [meals, glucoseRecords, bodyRecords] = await Promise.all([
      getRows("meals"), getRows("glucose_records"), getRows("body_records")
    ]);
    renderAll();
  } catch (e) {
    console.error(e);
    alert("記録を読み込めませんでした。SupabaseのSQLとRLS設定を確認してください。");
  }
}
async function insertRecord(table, payload, messageId) {
  if (!db || !currentUser) { setMessage(messageId, "保存するにはログインしてください。", true); return false; }
  try {
    await apiRequest(table, {method:"POST", body:payload});
  } catch (error) {
    console.error(error);
    setMessage(messageId, "保存できませんでした: " + error.message, true);
    return false;
  }
  await loadRecords();
  setMessage(messageId, "保存しました。");
  return true;
}

function selectedMealPhotos() { return preparedMealPhotos; }
async function removeUploadedPhotos(bucket,paths) {
  if (!paths.length) return;
  try {
    const {error}=await bucket.remove(paths);
    if (error) console.warn("Uploaded photos could not be cleaned up.");
  } catch { console.warn("Uploaded photos could not be cleaned up."); }
}
function validateMealPhotos(files) {
  if (files.length > MAX_MEAL_PHOTOS) return `写真は最大${MAX_MEAL_PHOTOS}枚まで選べます。`;
  if (files.some(file => !["image/jpeg","image/png","image/webp"].includes(file.type))) return "JPEG・PNG・WebP形式の写真を選んでください。";
  if (files.reduce((sum,file)=>sum+file.size,0) > MAX_MEAL_PHOTO_BYTES) return "写真の合計サイズは8MB以下にしてください。枚数を減らすか、写真を小さくしてお試しください。";
  return "";
}
async function prepareMealPhoto(file) {
  const supported = ["image/jpeg","image/png","image/webp"].includes(file.type);
  if (supported && file.size <= MAX_MEAL_PHOTO_FILE_BYTES) return file;
  const sourceUrl = URL.createObjectURL(file);
  let bitmap = null, image = null;
  try {
    if ("createImageBitmap" in window) {
      try { bitmap = await createImageBitmap(file); } catch { /* Safari may need the image-element fallback. */ }
    }
    if (!bitmap) {
      image = await new Promise((resolve,reject) => {
        const img = new Image(); img.onload=()=>resolve(img); img.onerror=()=>reject(new Error("画像を開けませんでした。")); img.src=sourceUrl;
      });
    }
    const width = bitmap?.width || image.naturalWidth, height = bitmap?.height || image.naturalHeight;
    if (!width || !height) throw new Error("画像サイズを読み取れませんでした。");
    const scale = Math.min(1,1800/Math.max(width,height));
    const canvas = document.createElement("canvas"); canvas.width=Math.round(width*scale); canvas.height=Math.round(height*scale);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("この写真を変換できませんでした。");
    context.drawImage(bitmap || image,0,0,canvas.width,canvas.height);
    let blob = null;
    for (const quality of [0.86,0.74,0.62,0.5]) {
      blob = await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",quality));
      if (blob && blob.size <= MAX_MEAL_PHOTO_FILE_BYTES) break;
    }
    if (!blob || blob.size > MAX_MEAL_PHOTO_FILE_BYTES) throw new Error("写真を2MB以下に圧縮できませんでした。");
    const baseName = file.name.replace(/\.[^.]+$/,"" ).replace(/[^a-zA-Z0-9._-]/g,"_") || "meal-photo";
    return new File([blob],`${baseName}.jpg`,{type:"image/jpeg",lastModified:Date.now()});
  } finally {
    if (bitmap) bitmap.close();
    URL.revokeObjectURL(sourceUrl);
  }
}
function clearPhotoPreviews() {
  photoPreviewUrls.forEach(url => URL.revokeObjectURL(url));
  photoPreviewUrls = [];
  $("photoPreviewGrid").replaceChildren();
}
$("mealPhoto").addEventListener("change", async () => {
  const originals = Array.from($("mealPhoto").files || []);
  preparedMealPhotos = [];
  clearPhotoPreviews();
  if (!originals.length) { $("photoPreviewWrap").classList.add("hidden"); return; }
  if (originals.length > MAX_MEAL_PHOTOS) {
    $("mealPhoto").value = "";
    $("photoPreviewWrap").classList.add("hidden");
    setMessage("mealMessage",`写真は最大${MAX_MEAL_PHOTOS}枚まで選べます。`,true);
    return;
  }
  $("mealPhoto").disabled = true;
  document.querySelectorAll("#mealForm button").forEach(button=>button.disabled=true);
  setMessage("mealMessage","写真を準備しています…");
  try {
    for (const file of originals) preparedMealPhotos.push(await prepareMealPhoto(file));
    const problem = validateMealPhotos(preparedMealPhotos);
    if (problem) throw new Error(problem);
  } catch (error) {
    preparedMealPhotos = []; $("mealPhoto").value = ""; $("photoPreviewWrap").classList.add("hidden");
    setMessage("mealMessage",error.message || "写真を読み込めませんでした。",true);
    return;
  } finally {
    $("mealPhoto").disabled = false;
    document.querySelectorAll("#mealForm button").forEach(button=>button.disabled=false);
  }
  const files = selectedMealPhotos();
  files.forEach(file => {
    const url = URL.createObjectURL(file); photoPreviewUrls.push(url);
    const figure = document.createElement("figure"); figure.className = "photo-preview-item";
    const image = document.createElement("img"); image.src = url; image.alt = "選択した食事写真"; image.className = "photo-preview";
    const caption = document.createElement("figcaption"); caption.textContent = file.name;
    figure.append(image,caption); $("photoPreviewGrid").append(figure);
  });
  $("photoPreviewWrap").classList.remove("hidden");
  analysisResult = null;
  $("nutritionResult").classList.add("hidden");
  renderMealReview();
  setMessage("mealMessage",`${files.length}枚を準備しました（合計 ${Math.ceil(files.reduce((sum,file)=>sum+file.size,0)/1024)}KB）。`);
});
$("analyzeBtn").addEventListener("click", async () => {
  const files = selectedMealPhotos();
  if (!files.length) { setMessage("mealMessage","先に食事の写真を1枚以上選択してください。",true); return; }
  const photoProblem = validateMealPhotos(files);
  if (photoProblem) { setMessage("mealMessage",photoProblem,true); return; }
  if (!db || !currentUser) { setMessage("mealMessage","写真の栄養推定を使うには、Supabase設定とログインが必要です。",true); return; }
  const btn = $("analyzeBtn"); btn.disabled = true; btn.textContent = "分析中…";
  try {
    const {data: {session}} = await db.auth.getSession();
    const form = new FormData();
    files.forEach(file => form.append("photo", file));
    form.append("description", $("mealDescription").value);
    form.append("seasoning_note", $("seasoningNote").value);
    // 写真は認証済みWorkerへ送信。AI呼び出しと費用管理はサーバー側で行う。
    const response = await fetch(`${API_URL}/api/analyze-food`, {
      method:"POST",
      headers:{Authorization:`Bearer ${session.access_token}`},
      body:form
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "写真分析に失敗しました。");
    if (!data || typeof data.dish_name !== "string" || !Number.isFinite(Number(data.carbs_g))) {
      throw new Error("AIの返答を読み取れませんでした。もう一度お試しください。");
    }
    analysisResult = data;
    renderAnalysis(data);
    setMessage("mealMessage","推定が完了しました。料理名・量・調味料を確認してから保存してください。");
  } catch (e) {
    setMessage("mealMessage",e.message + " READMEのAI設定手順を確認してください。",true);
  } finally { btn.disabled = false; btn.textContent = "写真を分析"; }
});
function renderAnalysis(d) {
  const box = $("nutritionResult"); box.classList.remove("hidden");
  box.innerHTML = `<h3>写真からの栄養推定（確認・修正してください）</h3>
    <p><strong>${escapeHtml(d.dish_name || "料理名未特定")}</strong></p>
    <p>推定カロリー：<strong>${num(d.calories_kcal)} kcal</strong> ／ 炭水化物：${num(d.carbs_g)} g ／ たんぱく質：${num(d.protein_g)} g ／ 脂質：${num(d.fat_g)} g ／ 食物繊維：${num(d.fiber_g)} g</p>
    <p>推定の根拠・注意：${escapeHtml(d.notes || "写真からの推定値です。")}</p>
    <label>カロリー修正（kcal）<input id="editCalories" type="number" min="0" max="20000" step="1" value="${num(d.calories_kcal)}"></label>
    <label>炭水化物修正（g）<input id="editCarbs" type="number" min="0" max="3000" step="0.1" value="${num(d.carbs_g)}"></label>
    <label>たんぱく質修正（g）<input id="editProtein" type="number" min="0" max="3000" step="0.1" value="${num(d.protein_g)}"></label>
    <label>脂質修正（g）<input id="editFat" type="number" min="0" max="3000" step="0.1" value="${num(d.fat_g)}"></label>
    <p class="muted">調味料メモはAI推定に含めず、換算で追加した分は登録前の合計に加算します。</p>`;
  ["editCalories","editCarbs","editProtein","editFat"].forEach(id=>$(id).addEventListener("input",renderMealReview));
  renderMealReview();
}
function renderMealReview() {
  const box=$("mealReview"), manual=$("manualNutrition");
  if(!box) return;
  const isAi=!!analysisResult;
  if(manual) manual.disabled=isAi;
  const base={
    calories:isAi?num($("editCalories")?.value ?? analysisResult.calories_kcal):num($("manualCalories").value),
    carbs:isAi?num($("editCarbs")?.value ?? analysisResult.carbs_g):num($("manualCarbs").value),
    protein:isAi?num($("editProtein")?.value ?? analysisResult.protein_g):num($("manualProtein").value),
    fat:isAi?num($("editFat")?.value ?? analysisResult.fat_g):num($("manualFat").value),
    fiber:isAi?num(analysisResult.fiber_g):0
  };
  const added={
    calories:pendingSeasonings.reduce((sum,item)=>sum+item.calories,0),
    carbs:pendingSeasonings.reduce((sum,item)=>sum+item.carbs,0)
  };
  const totalCalories=base.calories+added.calories,totalCarbs=base.carbs+added.carbs;
  const hasCalories=isAi||$("manualCalories").value.trim()!=="";
  $("saveMealBtn").disabled=!hasCalories;
  box.innerHTML=`<h3>登録前の栄養確認</h3>
    <p class="review-total">登録予定：<strong>${Math.round(totalCalories)} kcal</strong> ／ 炭水化物 <strong>${fmt1(totalCarbs)} g</strong></p>
    <p>たんぱく質 ${fmt1(base.protein)} g ／ 脂質 ${fmt1(base.fat)} g ／ 食物繊維 ${fmt1(base.fiber)} g</p>
    <p class="muted">内訳：料理 ${Math.round(base.calories)} kcal${added.calories?` ＋ 調味料換算 ${Math.round(added.calories)} kcal`:""}。${isAi?"AIの推定値は目安です。":""}</p>
    ${!hasCalories?'<p class="review-warning">料理のカロリーはまだ計算されていません。写真を分析するか、「写真分析を使わない場合」にカロリーを入力してください。カロリーを確認すると保存できます。</p>':""}
    ${added.calories?'<p class="muted">調味料換算分は料理の値に加算しています。</p>':""}`;
}
function num(v) { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : 0; }
function fmt1(v) { return String(Math.round(num(v) * 10) / 10); }

/* ---- 糖質目標（このブラウザーにだけ保存） ---- */
function readCarbGoal() {
  const v = Number(localStorage.getItem(CARB_GOAL_KEY));
  return Number.isFinite(v) && v > 0 ? v : null;
}

/* ---- 調味料換算 ---- */
function seasoningCalc() {
  const item = SEASONINGS.find(s => s.id === $("seasoningSelect").value) || SEASONINGS[0];
  const unit = $("seasoningUnit").value;
  const amount = num($("seasoningAmount").value);
  const unitLabel = unit === "tbsp" ? "大さじ" : unit === "tsp" ? "小さじ" : "g";
  const grams = unit === "g" ? amount : amount * (unit === "tbsp" ? item.tbsp : item.tsp);
  return {
    item, unit, amount, unitLabel, grams,
    carbs: grams * item.carbs / 100,
    calories: grams * item.kcal / 100
  };
}
function renderSeasoningResult() {
  const c = seasoningCalc();
  $("seasoningResult").textContent =
    `${c.item.name} ${c.unitLabel}${c.amount} ＝ 約${fmt1(c.grams)}g ／ 糖質 約${fmt1(c.carbs)}g ／ ${Math.round(c.calories)} kcal（目安）`;
}
function renderSeasoningTable() {
  const body = $("seasoningTableBody");
  body.innerHTML = "";
  for (const s of SEASONINGS) {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td>${escapeHtml(s.name)}</td><td>${s.tbsp}g</td><td>${s.tsp}g</td><td>${fmt1(s.carbs)}g</td><td>${s.kcal} kcal</td>`;
    body.append(tr);
  }
}
function renderSeasoningAddedBox() {
  const box = $("seasoningAddedBox");
  if (!pendingSeasonings.length) { box.classList.add("hidden"); box.innerHTML = ""; return; }
  const totalCarbs = pendingSeasonings.reduce((s, p) => s + p.carbs, 0);
  const totalCalories = pendingSeasonings.reduce((s, p) => s + p.calories, 0);
  box.classList.remove("hidden");
  box.innerHTML = "";
  const h = document.createElement("h3"); h.textContent = "調味料換算から追加した分";
  const ul = document.createElement("ul");
  for (const p of pendingSeasonings) {
    const li = document.createElement("li"); li.textContent = p.line; ul.append(li);
  }
  const total = document.createElement("p");
  total.innerHTML = `<strong>合計：糖質 約${fmt1(totalCarbs)}g ／ ${Math.round(totalCalories)} kcal</strong><br>登録前の確認欄に料理分と合わせた合計を表示します。`;
  const clear = document.createElement("button");
  clear.type = "button"; clear.className = "secondary"; clear.textContent = "調味料の追加を全部消す";
  clear.addEventListener("click", () => { pendingSeasonings = []; renderSeasoningAddedBox(); renderMealReview(); });
  box.append(h, ul, total, clear);
}
function initCarbsTab() {
  const select = $("seasoningSelect");
  for (const s of SEASONINGS) {
    const opt = document.createElement("option");
    opt.value = s.id; opt.textContent = s.name; select.append(opt);
  }
  ["seasoningSelect","seasoningUnit","seasoningAmount"].forEach(id =>
    $(id).addEventListener("input", renderSeasoningResult));
  renderSeasoningTable();
  renderSeasoningResult();
  const goal = readCarbGoal();
  if (goal) $("carbGoalInput").value = goal;
  $("seasoningAddBtn").addEventListener("click", () => {
    const c = seasoningCalc();
    if (c.amount <= 0) { setMessage("seasoningMessage", "量を入力してください。", true); return; }
    const line = `${c.item.name} ${c.unitLabel}${c.amount}（約${fmt1(c.grams)}g・糖質約${fmt1(c.carbs)}g・${Math.round(c.calories)}kcal）`;
    pendingSeasonings.push({ ...c, line });
    const note = $("seasoningNote");
    note.value = note.value.trim() ? `${note.value.trim()}\n${line}` : line;
    renderSeasoningAddedBox();
    renderMealReview();
    setMessage("seasoningMessage", "食事記録に追加しました。食事記録タブで内容を確認して保存してください。");
    setActiveTab("food");
  });
  $("carbGoalForm").addEventListener("submit", e => {
    e.preventDefault();
    const v = Number($("carbGoalInput").value);
    if (!Number.isFinite(v) || v <= 0) { setMessage("carbGoalMessage", "1以上の目標（g）を入力してください。", true); return; }
    localStorage.setItem(CARB_GOAL_KEY, String(v));
    setMessage("carbGoalMessage", `1日の糖質目標を ${v}g に設定しました。`);
    renderAll();
  });
  $("carbGoalClear").addEventListener("click", () => {
    localStorage.removeItem(CARB_GOAL_KEY);
    $("carbGoalInput").value = "";
    setMessage("carbGoalMessage", "目標を消しました。");
    renderAll();
  });
}
function escapeHtml(s) { return String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
$("manualCalories").addEventListener("input",renderMealReview);
$("manualCarbs").addEventListener("input",renderMealReview);
$("manualProtein").addEventListener("input",renderMealReview);
$("manualFat").addEventListener("input",renderMealReview);

$("mealForm").addEventListener("submit", async e => {
  e.preventDefault();
  const files = selectedMealPhotos();
  const photoProblem = validateMealPhotos(files);
  if (photoProblem) { setMessage("mealMessage",photoProblem,true); return; }
  const uploadedPhotoPaths = [];
  const photoBucket = db && currentUser ? db.storage.from("meal-photos") : null;
  if (files.length && photoBucket) {
    try {
      for (const file of files) {
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g,"_");
        const photoPath = `${currentUser.id}/${crypto.randomUUID()}-${safeName}`;
        const {error} = await photoBucket.upload(photoPath,file,{upsert:false,contentType:file.type});
        if (error) throw error;
        uploadedPhotoPaths.push(photoPath);
      }
    } catch (error) {
      await removeUploadedPhotos(photoBucket,uploadedPhotoPaths);
      setMessage("mealMessage","写真を保存できませんでした。Supabase Storageのバケット・権限設定を確認してください。",true);
      return;
    }
  }
  const result = analysisResult || {};
  // AIプロンプトでは調味料換算分を栄養値に含めないため、写真分析の有無にかかわらず加算する。
  const seasoningCarbs = pendingSeasonings.reduce((s, p) => s + p.carbs, 0);
  const seasoningCalories = pendingSeasonings.reduce((s, p) => s + p.calories, 0);
  const baseCalories = analysisResult ? num($("editCalories").value) : num($("manualCalories").value);
  const baseCarbs = analysisResult ? num($("editCarbs").value) : num($("manualCarbs").value);
  const calories = baseCalories + seasoningCalories;
  const carbs = baseCarbs + seasoningCarbs;
  const protein = analysisResult ? num($("editProtein").value) : num($("manualProtein").value);
  const fat = analysisResult ? num($("editFat").value) : num($("manualFat").value);
  const payload = {
    eaten_at:new Date($("mealAt").value).toISOString(),
    meal_type:$("mealType").value,
    description:$("mealDescription").value.trim(),
    seasoning_note:$("seasoningNote").value.trim(),
    photo_path:uploadedPhotoPaths.length ? JSON.stringify(uploadedPhotoPaths) : null,
    dish_name:result.dish_name || null,
    calories_kcal:calories,
    carbs_g:carbs, protein_g:protein, fat_g:fat, fiber_g:num(result.fiber_g),
    estimate_notes:result.notes || null,
    is_ai_estimate:!!analysisResult
  };
  if (await insertRecord("meals",payload,"mealMessage")) {
    $("mealForm").reset(); preparedMealPhotos=[]; $("mealAt").value=localDateTimeValue(); clearPhotoPreviews(); $("photoPreviewWrap").classList.add("hidden"); $("nutritionResult").classList.add("hidden"); analysisResult=null;
    pendingSeasonings = []; renderSeasoningAddedBox(); renderMealReview();
  } else if (uploadedPhotoPaths.length) {
    await removeUploadedPhotos(photoBucket,uploadedPhotoPaths);
  }
});

$("glucoseForm").addEventListener("submit", async e => {
  e.preventDefault();
  const value = Number($("glucoseValue").value);
  if (!Number.isFinite(value) || value <= 0) { setMessage("glucoseMessage","1以上の血糖値を入力してください。",true); return; }
  await insertRecord("glucose_records",{
    measured_at:new Date($("glucoseAt").value).toISOString(), glucose_mg_dl:value,
    timing:$("glucoseTiming").value, related_meal:$("glucoseMeal").value, note:$("glucoseNote").value.trim()
  },"glucoseMessage");
});
function updateBmi() {
  const cm=Number($("height").value) || getKnownHeightCm(), h=cm/100,w=Number($("weight").value);
  $("bmiResult").textContent = h>0 && w>0 ? `BMI：約${(w/(h*h)).toFixed(1)}（参考値${$("height").value ? "" : "・前回の身長を使用"}）` : "BMI：身長と体重を入力すると計算します。身長は前回の記録から引き継げます。";
}
$("height").addEventListener("input",updateBmi); $("weight").addEventListener("input",updateBmi);
$("bodyForm").addEventListener("submit", async e => {
  e.preventDefault();
  const payload={
    measured_at:new Date($("bodyAt").value).toISOString(),
    height_cm:optionalNum("height") || getKnownHeightCm(), weight_kg:Number($("weight").value),
    body_fat_pct:optionalNum("bodyFat"), muscle_kg:optionalNum("muscle"),
    water_pct:optionalNum("water"), visceral_fat_level:optionalNum("visceral"),
    note:$("bodyNote").value.trim()
  };
  if (await insertRecord("body_records",payload,"bodyMessage")) {
    $("bodyForm").reset(); $("bodyAt").value=localDateTimeValue(); updateBmi();
  }
});
function optionalNum(id) { const v=$(id).value.trim(); return v===""?null:Number(v); }
function getKnownHeightCm() {
  return [...bodyRecords].sort((a,b)=>Date.parse(b.measured_at)-Date.parse(a.measured_at))
    .map(record=>Number(record.height_cm)).find(height=>Number.isFinite(height)&&height>=50&&height<=250) || null;
}

async function deleteRecord(table,id) {
  if (!confirm("この記録を削除しますか？")) return;
  try { await apiRequest(`${table}/${encodeURIComponent(id)}`, {method:"DELETE"}); }
  catch (error) { alert("削除できませんでした: "+error.message); return; }
  await loadRecords();
}
function renderAll() {
  photoLibraryLoadedAt = 0;
  const today = new Date().toLocaleDateString("sv-SE");
  const todayMeals=meals.filter(m => String(m.eaten_at).slice(0,10)===today);
  $("mealCount").textContent=`${todayMeals.length}件`;
  $("calorieTotal").innerHTML=`${Math.round(todayMeals.reduce((s,m)=>s+num(m.calories_kcal),0))} <small>kcal</small>`;
  const todayCarbs = todayMeals.reduce((s,m)=>s+num(m.carbs_g),0);
  $("carbTotal").innerHTML=`${fmt1(todayCarbs)} <small>g</small>`;
  const byType = t => fmt1(todayMeals.filter(m=>m.meal_type===t).reduce((s,m)=>s+num(m.carbs_g),0));
  $("carbBreakdown").textContent=`朝 ${byType("朝食")}g ・ 昼 ${byType("昼食")}g ・ 夕 ${byType("夕食")}g ・ 間食 ${byType("間食")}g`;
  const goal = readCarbGoal();
  $("carbGoalText").textContent = !goal
    ? "1日の目標は「糖質・調味料」タブで設定できます"
    : todayCarbs <= goal
      ? `目標 ${goal}g まで あと ${fmt1(goal - todayCarbs)}g`
      : `目標 ${goal}g を ${fmt1(todayCarbs - goal)}g 超えています`;
  $("latestGlucose").textContent=glucoseRecords[0]?glucoseRecords[0].glucose_mg_dl:"未記録";
  $("latestWeight").textContent=bodyRecords[0]?bodyRecords[0].weight_kg:"未記録";
  const items=[
    ...meals.map(r=>({kind:"食事",date:r.eaten_at,title:`${r.meal_type}：${r.dish_name||r.description||"食事"}`,detail:`${num(r.calories_kcal)} kcal · 炭水化物 ${num(r.carbs_g)} g${r.seasoning_note?" · 調味料："+r.seasoning_note:""}${r.estimate_notes?" · "+r.estimate_notes:""}`,id:r.id,table:"meals"})),
    ...glucoseRecords.map(r=>({kind:"血糖値",date:r.measured_at,title:`血糖値：${r.glucose_mg_dl} mg/dL`,detail:`${r.timing||""} · ${r.related_meal||""} ${r.note||""}`,id:r.id,table:"glucose_records"})),
    ...bodyRecords.map(r=>({kind:"体組成",date:r.measured_at,title:`体重：${r.weight_kg} kg`,detail:`BMI ${calculateBmi(r.weight_kg,r.height_cm||getKnownHeightCm())??"算出不可"} · 体脂肪率 ${r.body_fat_pct??"未記録"}% · 筋肉量 ${r.muscle_kg??"未記録"} kg ${r.note||""}`,id:r.id,table:"body_records"}))
  ].sort((a,b)=>new Date(b.date)-new Date(a.date));
  renderCharts();
  if (!$("tab-photos").classList.contains("hidden")) loadPhotoLibrary(true);
  const list=$("historyList"); list.innerHTML="";
  const from=$("historyFrom").value, to=$("historyTo").value, kind=$("historyKind").value;
  const query=$("historySearch").value.trim().toLocaleLowerCase("ja-JP");
  const filtered=items.filter(item=>{
    const day=new Date(item.date).toLocaleDateString("sv-SE");
    return (!from||day>=from)&&(!to||day<=to)&&(!kind||item.kind===kind)&&(!query||`${item.title} ${item.detail}`.toLocaleLowerCase("ja-JP").includes(query));
  });
  $("historyCount").textContent=`${filtered.length}件を表示中（全${items.length}件）`;
  if(!filtered.length){list.innerHTML=items.length?'<p class="muted">条件に合う記録はありません。</p>':'<p class="muted">記録はまだありません。</p>';return;}
  for(const item of filtered){
    const el=document.createElement("article");el.className="history-item";
    const main=document.createElement("div");main.className="item-main";
    const h=document.createElement("h3");h.textContent=`${item.kind} · ${item.title}`;
    const p=document.createElement("p");p.textContent=`${new Date(item.date).toLocaleString("ja-JP")}　${item.detail}`;
    main.append(h,p);
    const del=document.createElement("button");del.className="delete-btn";del.textContent="削除";del.addEventListener("click",()=>deleteRecord(item.table,item.id));
    el.append(main,del);list.append(el);
  }
}
function calculateBmi(weightKg,heightCm) {
  const weight=Number(weightKg),height=Number(heightCm)/100;
  return weight>0&&height>0?Number((weight/(height*height)).toFixed(1)):null;
}
$("historyFrom").addEventListener("input",renderAll);
$("historyTo").addEventListener("input",renderAll);
$("historyKind").addEventListener("change",renderAll);
$("historySearch").addEventListener("input",renderAll);
$("historyFilterClear").addEventListener("click",()=>{
  $("historyFrom").value="";$("historyTo").value="";$("historyKind").value="";$("historySearch").value="";renderAll();
});

function getMealPhotoPaths(meal) {
  const value = meal?.photo_path;
  if (Array.isArray(value)) return value.filter(path => typeof path === "string" && path.trim());
  if (typeof value !== "string" || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.filter(path => typeof path === "string" && path.trim());
    return typeof parsed === "string" && parsed.trim() ? [parsed] : [];
  } catch { return [value]; }
}

async function loadPhotoLibrary(force = false) {
  const message = $("photoLibraryMessage"), grid = $("photoLibraryGrid");
  if (!db || !currentUser) { message.textContent = "写真を見るにはログインしてください。"; grid.replaceChildren(); return; }
  const items = meals.flatMap(meal => getMealPhotoPaths(meal).map(path => ({meal,path})))
    .sort((a,b) => new Date(b.meal.eaten_at) - new Date(a.meal.eaten_at));
  photoLibraryItems = items;
  if (!items.length) {
    photoLibrarySignedUrls = new Map();
    message.textContent = "保存済みの写真はありません。写真付きの食事を保存すると、ここに表示されます。";
    grid.replaceChildren();
    return;
  }
  const expired = Date.now() - photoLibraryLoadedAt > 50 * 60 * 1000;
  if (!force && !expired && photoLibrarySignedUrls.size) { renderPhotoLibrary(); return; }
  if (photoLibraryRequest) return photoLibraryRequest;
  message.textContent = "写真を読み込んでいます…";
  photoLibraryRequest = (async () => {
    try {
      const bucket = db.storage.from("meal-photos"), urls = new Map();
      const paths = [...new Set(items.map(item => item.path))];
      for (let index = 0; index < paths.length; index += 100) {
        const {data,error} = await bucket.createSignedUrls(paths.slice(index,index+100),3600);
        if (error) throw error;
        for (const result of data || []) if (result.path && result.signedUrl) urls.set(result.path,result.signedUrl);
      }
      if (!urls.size) throw new Error("No accessible photo objects were returned.");
      photoLibrarySignedUrls = urls;
      photoLibraryLoadedAt = Date.now();
      renderPhotoLibrary();
    } catch (error) {
      console.error("Photo library could not load.", error);
      message.textContent = "写真ライブラリを読み込めません。Supabase SQL Editorで meal-photos バケットと権限を設定してください。";
      grid.replaceChildren();
    } finally { photoLibraryRequest = null; }
  })();
  return photoLibraryRequest;
}

function renderPhotoLibrary() {
  const grid = $("photoLibraryGrid"), message = $("photoLibraryMessage");
  const query = $("photoLibrarySearch").value.trim().toLocaleLowerCase("ja-JP");
  const mealType = $("photoLibraryMealType").value;
  const filtered = photoLibraryItems.filter(({meal}) => {
    const searchable = [meal.dish_name,meal.description,meal.meal_type,meal.seasoning_note].join(" ").toLocaleLowerCase("ja-JP");
    return (!query || searchable.includes(query)) && (!mealType || meal.meal_type === mealType);
  });
  grid.replaceChildren();
  if (!photoLibraryItems.length) { message.textContent = "保存済みの写真はありません。写真付きの食事を保存すると、ここに表示されます。"; return; }
  if (!filtered.length) { message.textContent = "条件に合う写真はありません。"; return; }
  const cards = document.createDocumentFragment();
  for (const {meal,path} of filtered) {
    const url = photoLibrarySignedUrls.get(path);
    if (!url) continue;
    const card = document.createElement("article"); card.className = "photo-library-card";
    const open = document.createElement("button"); open.type = "button"; open.className = "photo-library-open";
    open.setAttribute("aria-label",`${meal.dish_name || meal.meal_type || "食事"}の写真を拡大`);
    const image = document.createElement("img"); image.src = url; image.alt = meal.dish_name || "保存した食事写真"; image.loading = "lazy";
    open.append(image);
    open.addEventListener("click",() => {
      $("photoViewerImage").src = url;
      $("photoViewerCaption").textContent = `${new Date(meal.eaten_at).toLocaleString("ja-JP")} · ${meal.meal_type || "食事"} · ${meal.dish_name || meal.description || "食事"} · ${num(meal.calories_kcal)} kcal`;
      $("photoViewer").showModal();
    });
    const caption = document.createElement("div"); caption.className = "photo-library-caption";
    const title = document.createElement("strong"); title.textContent = meal.dish_name || meal.description || meal.meal_type || "食事";
    const meta = document.createElement("span"); meta.textContent = `${new Date(meal.eaten_at).toLocaleDateString("ja-JP")} · ${meal.meal_type||"食事"} · ${num(meal.calories_kcal)} kcal · 炭水化物 ${fmt1(meal.carbs_g)} g`;
    caption.append(title,meta); card.append(open,caption); cards.append(card);
  }
  grid.append(cards);
  const visibleCount = grid.childElementCount;
  message.textContent = visibleCount ? `${visibleCount}枚を表示中 · 写真は非公開リンクで読み込んでいます。` : "写真を表示できません。バケットの閲覧権限と保存パスを確認してください。";
}

$("photoLibrarySearch").addEventListener("input",renderPhotoLibrary);
$("photoLibraryMealType").addEventListener("change",renderPhotoLibrary);
$("photoLibraryRefresh").addEventListener("click",() => loadPhotoLibrary(true));
$("photoViewer").addEventListener("close",() => { $("photoViewerImage").removeAttribute("src"); });

function renderCharts() {
  const glucose=glucoseRecords.map(record=>({date:record.measured_at,value:Number(record.glucose_mg_dl)}));
  const weight=bodyRecords.map(record=>({date:record.measured_at,value:Number(record.weight_kg)}));
  const bmi=bodyRecords.map(record=>({date:record.measured_at,value:calculateBmi(record.weight_kg,record.height_cm||getKnownHeightCm())})).filter(point=>point.value!==null);
  const carbsByDay=new Map();
  const caloriesByDay=new Map();
  for(const meal of meals){
    const time=Date.parse(meal.eaten_at);
    if(!Number.isFinite(time)) continue;
    const day=new Date(time).toLocaleDateString("sv-SE");
    carbsByDay.set(day,(carbsByDay.get(day)||0)+num(meal.carbs_g));
    caloriesByDay.set(day,(caloriesByDay.get(day)||0)+num(meal.calories_kcal));
  }
  const dailyCarbs=Array.from(carbsByDay,([date,value])=>({date,value}));
  const dailyCalories=Array.from(caloriesByDay,([date,value])=>({date,value}));
  renderTimeSeriesChart("glucoseChart",glucose,{title:"血糖値",unit:"mg/dL",color:"#c45b42",empty:"血糖値の記録がまだありません。"});
  renderTimeSeriesChart("weightChart",weight,{title:"体重",unit:"kg",color:"#287b68",empty:"体重の記録がまだありません。"});
  renderTimeSeriesChart("bmiChart",bmi,{title:"BMI",unit:"",color:"#8a65a8",empty:"身長と体重がそろった記録から表示します。"});
  renderTimeSeriesChart("carbsChart",dailyCarbs,{title:"1日の炭水化物",unit:"g",color:"#4977a8",empty:"食事の記録がまだありません。",wide:true});
  renderTimeSeriesChart("caloriesChart",dailyCalories,{title:"1日の摂取カロリー（記録分）",unit:"kcal",color:"#d18a36",empty:"食事の記録がまだありません。",wide:true});
}

function renderTimeSeriesChart(containerId,source,options) {
  const container=$(containerId),title=options.title,unit=options.unit,color=options.color;
  const points=source.map(point=>({time:Date.parse(point.date),value:Number(point.value)}))
    .filter(point=>Number.isFinite(point.time)&&Number.isFinite(point.value)&&point.value>=0)
    .sort((a,b)=>a.time-b.time);
  container.classList.toggle("chart-card-wide",!!options.wide);
  if(!points.length){
    container.innerHTML="<h4>"+escapeHtml(title)+"</h4><p class=\"muted\">"+escapeHtml(options.empty)+"</p>";
    return;
  }
  const width=720,height=250,left=58,right=18,top=20,bottom=44;
  const plotWidth=width-left-right,plotHeight=height-top-bottom;
  let minY=Math.min(...points.map(point=>point.value)),maxY=Math.max(...points.map(point=>point.value));
  if(minY===maxY){const pad=Math.max(Math.abs(minY)*0.08,1);minY=Math.max(0,minY-pad);maxY+=pad;}
  else {const pad=(maxY-minY)*0.12;minY=Math.max(0,minY-pad);maxY+=pad;}
  const minX=points[0].time,maxX=points[points.length-1].time;
  const x=time=>left+(maxX===minX?plotWidth/2:(time-minX)/(maxX-minX)*plotWidth);
  const y=value=>top+(maxY-value)/(maxY-minY)*plotHeight;
  const ticks=Array.from({length:5},(_,i)=>minY+(maxY-minY)*i/4);
  const formatValue=value=>Number(value.toFixed(value>=100?0:1)).toLocaleString("ja-JP");
  const formatDate=time=>new Date(time).toLocaleDateString("ja-JP",{month:"numeric",day:"numeric"});
  const labelCount=Math.min(points.length,5);
  const dateTicks=Array.from({length:labelCount},(_,i)=>{
    const index=labelCount===1?0:Math.round(i*(points.length-1)/(labelCount-1));
    return points[index];
  });
  const grid=ticks.map(value=>"<g><line x1=\""+left+"\" y1=\""+y(value)+"\" x2=\""+(width-right)+"\" y2=\""+y(value)+"\" class=\"chart-gridline\"/><text x=\""+(left-8)+"\" y=\""+(y(value)+4)+"\" text-anchor=\"end\" class=\"chart-axis-label\">"+formatValue(value)+"</text></g>").join("");
  const dateLabels=dateTicks.map((point,index)=>{
    const anchor=index===0?"start":index===dateTicks.length-1?"end":"middle";
    return "<text x=\""+x(point.time)+"\" y=\""+(height-14)+"\" text-anchor=\""+anchor+"\" class=\"chart-axis-label\">"+formatDate(point.time)+"</text>";
  }).join("");
  const line=points.map(point=>x(point.time)+","+y(point.value)).join(" ");
  const circles=points.map(point=>"<circle cx=\""+x(point.time)+"\" cy=\""+y(point.value)+"\" r=\"4\" fill=\""+color+"\"><title>"+formatDate(point.time)+" "+formatValue(point.value)+" "+unit+"</title></circle>").join("");
  const first=points[0],last=points[points.length-1];
  container.innerHTML="<h4>"+escapeHtml(title)+"</h4><p class=\"chart-range\">"+formatDate(first.time)+" → "+formatDate(last.time)+" ・ "+points.length+"件</p>"+
    "<svg class=\"time-series-chart\" viewBox=\"0 0 "+width+" "+height+"\" role=\"img\" aria-label=\""+escapeHtml(title)+"の時系列グラフ。"+points.length+"件。古い記録から新しい記録の順です。\">"+
    grid+"<line x1=\""+left+"\" y1=\""+top+"\" x2=\""+left+"\" y2=\""+(height-bottom)+"\" class=\"chart-axis\"/><line x1=\""+left+"\" y1=\""+(height-bottom)+"\" x2=\""+(width-right)+"\" y2=\""+(height-bottom)+"\" class=\"chart-axis\"/>"+
    "<polyline points=\""+line+"\" fill=\"none\" stroke=\""+color+"\" stroke-width=\"3\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/>"+circles+dateLabels+"</svg>"+
    "<p class=\"chart-latest\">最新："+formatValue(last.value)+" "+unit+"</p>";
}
$("refreshBtn").addEventListener("click",loadRecords);

/* 通知：ブラウザーが開いている間、分単位で指定時刻を確認。
   閉じている間も届けるWeb Pushは別途サーバー/Push設定が必要です。 */
function readReminders() {
  try { return JSON.parse(localStorage.getItem(REMINDER_KEY)) || {
    mealOn:true,mealTime:"08:00",glucoseOn:true,glucoseTime:"07:30",bodyOn:false,bodyTime:"07:00"
  }; } catch { return {mealOn:true,mealTime:"08:00",glucoseOn:true,glucoseTime:"07:30",bodyOn:false,bodyTime:"07:00"}; }
}
function fillReminders() {
  const r=readReminders();
  $("mealReminderOn").checked=r.mealOn; $("mealReminderTime").value=r.mealTime;
  $("glucoseReminderOn").checked=r.glucoseOn; $("glucoseReminderTime").value=r.glucoseTime;
  $("bodyReminderOn").checked=r.bodyOn; $("bodyReminderTime").value=r.bodyTime;
}
function saveReminders() {
  const r={mealOn:$("mealReminderOn").checked,mealTime:$("mealReminderTime").value,
    glucoseOn:$("glucoseReminderOn").checked,glucoseTime:$("glucoseReminderTime").value,
    bodyOn:$("bodyReminderOn").checked,bodyTime:$("bodyReminderTime").value};
  localStorage.setItem(REMINDER_KEY,JSON.stringify(r)); startReminderLoop();
}
$("reminderForm").addEventListener("submit",e=>{e.preventDefault();saveReminders();setMessage("reminderMessage","通知時刻をこのブラウザーに保存しました。");});
$("enableNotifications").addEventListener("click",async()=>{
  if(!("Notification" in window)){setMessage("reminderMessage","このブラウザーは通知に対応していません。",true);return;}
  const permission=await Notification.requestPermission();
  setMessage("reminderMessage",permission==="granted"?"通知が許可されました。":"通知が許可されていません。ブラウザー設定を確認してください。",permission!=="granted");
});
$("testNotification").addEventListener("click",()=>{
  if(!("Notification" in window)||Notification.permission!=="granted"){setMessage("reminderMessage","先に「通知を許可する」を押してください。",true);return;}
  new Notification("糖尿病改善サポート",{body:"これはテスト通知です。記録を忘れずに！"});
  setMessage("reminderMessage","テスト通知を送信しました。");
});
function startReminderLoop() {
  if(reminderTimer) clearInterval(reminderTimer);
  if(!currentUser) return;
  const check=()=>{
    if(!("Notification" in window)||Notification.permission!=="granted") return;
    const r=readReminders(),now=new Date(),hhmm=now.toTimeString().slice(0,5),day=now.toLocaleDateString("sv-SE");
    const types=[["meal",r.mealOn,r.mealTime,"食事記録","今日の食事を記録しましょう。"],["glucose",r.glucoseOn,r.glucoseTime,"血糖値記録","測定している場合は血糖値を記録しましょう。"],["body",r.bodyOn,r.bodyTime,"体重・体組成","体重・体組成を測定したら記録しましょう。"]];
    types.forEach(([key,on,time,title,body])=>{
      const stamp=`${day}-${key}-${time}`;
      if(on&&time===hhmm&&localStorage.getItem(`reminder-fired-${stamp}`)!=="1"){
        new Notification(title,{body});localStorage.setItem(`reminder-fired-${stamp}`,"1");
      }
    });
  };
  check(); reminderTimer=setInterval(check,30000);
}
fillReminders();
initCarbsTab();
renderMealReview();

/* Android install prompt and iPhone Safari home-screen guidance. */
let installPromptEvent = null;
const installButton = $("installAppBtn");
const installHelp = $("installHelp");
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isStandalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
if (isIOS && !isStandalone) installButton.classList.remove("hidden");
window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  installPromptEvent = event;
  installButton.classList.remove("hidden");
});
installButton.addEventListener("click", async () => {
  if (installPromptEvent) {
    installPromptEvent.prompt();
    await installPromptEvent.userChoice;
    installPromptEvent = null;
    return;
  }
  if (isIOS) {
    installHelp.textContent = "iPhoneではSafariの共有ボタンを押し、「ホーム画面に追加」を選んでください。追加後はホーム画面のアイコンから開けます。";
    installHelp.classList.remove("hidden");
  }
});
window.addEventListener("appinstalled", () => {
  installButton.classList.add("hidden");
  installHelp.classList.add("hidden");
});
if("serviceWorker" in navigator && location.protocol.startsWith("http")) navigator.serviceWorker.register("./sw.js").catch(console.warn);

# 糖尿病改善サポート（GitHub Pages + Supabase）

食事写真・料理内容・油や調味料のメモ、血糖値、体重・体組成を記録するWebアプリの初期版です。
ログインにはSupabase Authを使い、記録はCloudflare WorkerでSupabaseのアクセストークンを検証してから、Cloudflare D1にユーザー別で保存します。ブラウザーから送られたユーザーIDは信用せず、Supabaseが検証したユーザーIDをWorkerが使います。

## 含まれる機能
- メールアドレスとパスワードによる新規登録・ログイン
- アカウント別の食事・血糖値・体重/体組成データ保存
- 食事写真のアップロード（private Storage）
- 料理・調味料メモ欄、栄養推定結果の編集欄
- 血糖値（mg/dL）と測定タイミングの記録
- 体重、体脂肪率、筋肉量、体水分率、内臓脂肪レベル、BMI
- 食事・血糖値・体組成の記録一覧と削除
- 食事・血糖値・体組成の時刻指定ブラウザー通知（アプリが開いている間）
- トップに「今日の糖質合計」と食事の種類別（朝・昼・夕・間食）の糖質を表示。1日の糖質目標を自分で設定すると、目標まであと何gかも表示（目標はブラウザーにだけ保存。アプリが目標を決めることはありません）
- 「糖質・調味料」タブの調味料換算：調味料と量（大さじ／小さじ／g）を選ぶと、重さ・糖質・カロリーの目安を計算。値を日本食品標準成分表（八訂）増補2023年をもとにした早見表から計算します。「食事記録に追加」で調味料メモに書き込まれ、写真のAI推定を使っていない場合は保存時に糖質・カロリーへ加算されます。AI推定を使った場合は二重計上を避けるため加算されず、メモだけが残ります

## 重要：写真AIと通知について
- `supabase/functions/analyze-food/index.ts` は安全な接続先の雛形です。AIプロバイダー接続が未設定の状態で、推定したふりをしないようにしています。AIプロバイダーを選び、Edge Functionに接続を実装してから写真分析が有効になります。
- ブラウザー通知はアプリを開いている間に動作します。アプリを閉じた状態・端末再起動後にも確実に通知するには、Web Push購読、Push配信サーバー、VAPIDキー等の追加設定が必要です。iOSではホーム画面に追加したWebアプリ等の制約もあります。
- GitHub Pagesは静的ホスティングです。AI秘密鍵は `app.js` に書かず、Supabase Edge FunctionのSecretに保存してください。
- 栄養値は推定値で、食材量、商品、調理方法、油の残量などで誤差が出ます。AI推定値と調味料分の二重計上に注意してください。
- 本アプリは診断・治療の代わりではありません。血糖値目標や食事目標、薬・インスリン量をAIが決めないでください。

## 1. 接続設定
このアプリには、Supabase Project URL、publishable key、Cloudflare Worker URLが設定されています。publishable keyはブラウザーで使う公開用キーです。`service_role`キーやパスワードを `app.js` やGitHubに書かないでください。

SupabaseのAuthentication > URL Configurationには、GitHub PagesのURL `https://blue4116.github.io/tousitu_File/` がSite URLとRedirect URLとして登録されています。新規登録後にメール確認を求められた場合は、確認メールを開いてからアプリへ戻り、ログインしてください。

## 2. 記録の保存先
食事・血糖値・体組成の記録は、Cloudflare Worker `diabetes-support-api` を通してD1 `diabetes-support-db` に保存します。Workerは毎回Supabase Authにアクセストークンを確認し、確認できたユーザーIDだけで読み書きします。D1のテーブルは既に作成済みです。SupabaseのPostgres用テーブル作成SQLを実行する必要はありません。

Workerをコードからデプロイする場合は、ルートの `worker.js` と `wrangler.toml` を使います。Cloudflare側のD1バインディング名は `DB` です。`/health` を開いて `status: ok` と `database: connected` が表示されることを確認してください。

## 3. GitHub Pagesで公開
1. このZIPを展開し、中身をGitHubリポジトリのルートにアップロードします。
2. `index.html`, `style.css`, `app.js`, `manifest.json`, `sw.js` がリポジトリのルートにあることを確認します。
3. Repository > Settings > Pagesでブランチと `/ (root)` を選んで公開します。
4. SupabaseのURL設定にGitHub PagesのURLが登録されていることを確認します。
5. 新規登録・メール確認・ログインを試し、食事・血糖値・体組成を1件ずつ保存して再読み込み後にも表示されることを確かめます。

## 4. 写真の保存
写真は記録データとは別にSupabase Storageへ保存します。写真アップロードを使う場合に限り、Supabase SQL Editorで `supabase_schema.sql` を実行して、非公開の `meal-photos` バケットとユーザー別ポリシーを作成してください。記録一覧からの写真再表示や画像の削除連動は未実装です。

## 5. 写真分析AIを接続する（追加作業）
1. 利用する画像対応AIプロバイダーとモデルを決めます。
2. `supabase/functions/analyze-food/index.ts` の「Provider adapter placeholder」部分を、そのプロバイダーのAPI形式に合わせて実装します。
3. AIキーをローカルのCLIからSupabase Edge Function Secretに設定します（例：`supabase secrets set AI_API_KEY=...`）。秘密鍵をGitHubへコミットしないでください。
4. Supabase CLIでEdge Functionをデプロイします（例：`supabase functions deploy analyze-food`）。
5. 画像から料理・食材・分量を推定し、`dish_name`, `calories_kcal`, `carbs_g`, `protein_g`, `fat_g`, `fiber_g`, `notes` のJSONを返すようにします。
6. AIに、写真で見えない油・調味料の量を断定させないでください。利用者が入力した調味料メモは別枠で表示し、推定値に含まれているか明示して二重計上を避けます。

## 6. 通知
通知設定タブで食事・血糖値・体組成の通知を個別にオン/オフし、時刻を保存できます。初期値は食事08:00、血糖値07:30、体組成07:00です。通知の許可はブラウザーごとに必要です。アプリを閉じた状態でも届けるにはWeb Push配信を別途実装してください。

## 7. これからの改善候補
- AIプロバイダーを実装して写真栄養推定を有効化
- 記録一覧で写真・編集・期間検索
- 血糖値・体重・体脂肪率のグラフ
- オフライン保存とWeb Push通知
- プロフィールの身長・目標などの個人設定

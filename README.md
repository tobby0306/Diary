# 卡片日記（Card Diary Web / PWA）

仿照 **Card Diary** 風格的極簡卡片日記網頁，可加入 iPhone 主畫面全螢幕使用。  
所有日記與照片都直接存在**各自帳號的 Google 雲端硬碟 `Diary/` 資料夾**，不經過任何第三方資料庫，並支援直接從 **Google 相簿**挑選照片。

---

## 功能特色

- **月份卡片主畫面**：依年份切換，12 個月份卡片可自訂封面顏色、封面照片與當月副標題。
- **每日卡片日記**：支援標題、內文、心情、天氣、地點（可一鍵抓目前位置）、標籤與多張照片。
- **Google 相簿挑圖**：透過官方 **Google Photos Picker API** 挑選照片，自動帶入原始拍攝日期，並自動壓縮存進 Google Drive `Diary/photos/`（不會破圖）。
- **手機相簿上傳**：從 iPhone 本機相簿選圖時，會自動讀取 EXIF 拍攝日期與 GPS 地點。
- **夫妻／家人共用同一個網址**：各自登入自己的 Google 帳號，就會各自讀寫自己的 Google Drive 與 Google 相簿，資料完全獨立。
- **本機試用模式**：尚未設定 Google 登入前，打開網頁即可直接試用完整介面。

---

## 資料在 Google 雲端硬碟的存放結構

首次登入 Google 後，網頁會自動在你的 Google 雲端硬碟根目錄建立：

```text
Google Drive/
└── Diary/
    ├── meta.json        # 各月卡片封面顏色、副標題與篇數統計
    ├── 2026-12.json     # 該月份的所有日記內容（純文字 JSON，方便備份）
    └── photos/          # 從 Google 相簿或手機匯入的照片
```

> 不需要自己手動建立資料夾，登入後會自動產生。

---

## 部署與設定步驟（約 5～10 分鐘）

### 步驟一：把專案推到 GitHub

在 `c:\TOOLS\Diary` 資料夾執行：

```powershell
git init
git add .
git commit -m "Initial Card Diary PWA"
```

接著在 GitHub 建立一個新的 Repository（公開或私人皆可），再將本機推送上去。

---

### 步驟二：用 GitHub 登入 Vercel 部署

1. 前往 [vercel.com](https://vercel.com/)，選擇 **Continue with GitHub** 登入（免費、免信用卡）。
2. 點擊 **Add New → Project**，選擇剛剛建立的 `Diary` repository，直接按 **Deploy**。
3. 等待幾秒後就會拿到你的專屬網址，例如：`https://your-diary.vercel.app`。

---

### 步驟三：設定 Google Cloud（取得 Client ID）

1. 前往 [Google Cloud Console](https://console.cloud.google.com/)，建立一個新專案（例如命名為 `CardDiary`）。
2. 在左側選單點 **API 和服務 → 啟用 API 和服務**，搜尋並分別**啟用**這兩個 API：
   - **Google Drive API**
   - **Google Photos Picker API**
3. 在左側選單點 **Google Auth Platform（或 OAuth 同意畫面）**：
   - 對象類型選 **外部（External）**，狀態保持在 **測試中（Testing）** 即可（不需要送 Google 公開審核）。
   - 在 **測試使用者（Test users）** 中，把**你和你老婆的 Gmail** 都加進去（最多可加 100 位）。
   - 在 **資料存取權 / 範圍（Scopes）** 可留預設或加入 `drive.file` 與 `photospicker.mediaitems.readonly`。
4. 在左側選單點 **用戶端（Credentials）→ 建立用戶端 → 網頁應用程式（Web application）**：
   - **已授權的 JavaScript 來源（Authorized JavaScript origins）** 填入你的 Vercel 網址：
     - `https://your-diary.vercel.app`
     - *(如果也要在本機測試，可多加一行 `http://localhost:8000`)*
   - 建立後複製 **用戶端 ID（Client ID）**（結尾是 `.apps.googleusercontent.com`）。

---

### 步驟四：將 Client ID 填入 Vercel

1. 回到 Vercel 專案頁 → **Settings → Environment Variables**。
2. 新增一筆環境變數：
   - **Key**：`GOOGLE_CLIENT_ID`
   - **Value**：貼上剛剛複製的 Google Client ID
3. 到 **Deployments** 點最新一次部署右側的 `...` → **Redeploy**，使環境變數生效。

---

### 步驟五：加到 iPhone 主畫面

1. 用 iPhone 的 **Safari** 打開 `https://your-diary.vercel.app`。
2. 點擊畫面底部的 **分享** 按鈕 → 選擇 **加入主畫面**。
3. 從主畫面打開「卡片日記」，點右上角 **試用模式 → 使用 Google 帳號登入**，授權存取雲端硬碟與相簿即可開始使用！

> **小提醒**：Google OAuth 測試模式的登入授權在過期後（約 1 小時或重開時），重新點一下「登入 Google」即可無縫繼續使用。

---

## 本機預覽測試（免裝 Node.js）

```powershell
python -m http.server 8000
```

然後用瀏覽器開啟 `http://localhost:8000` 即可體驗試用模式。（註：`/api/photo-proxy` 需在 Vercel 環境才會啟用。）

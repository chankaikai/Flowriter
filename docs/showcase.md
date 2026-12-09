# Flowriter 功能全覽

> 所見即所得的 Markdown 寫作軟體。Rust + Tauri，輕量快速，文件即程式、文件即樂譜、文件即資料。

---

## 一、所見即所得的寫作

直接在渲染畫面裡打字：**粗體**、*斜體*、~~刪除線~~、`行內程式碼`、[連結](https://github.com/chankaikai/Flowriter)，即時呈現。切到源碼模式，看到的仍是乾淨的 Markdown。「源碼＋預覽」可左右分欄、左右互換，行號對齊。

1. 有序清單，序號與文字同一水平線
2. 第二項
3. 第三項

- 無序清單，圓點與文字對齊
  - 巢狀的第二層

- [x] 任務清單：一鍵生成可勾選的任務
- [ ] 下一個靈感

> [!NOTE]
> 備註：用來補充說明，共 11 種顏色，名稱與圖示都能自訂。

> [!TIP]
> 小技巧：命令面板裡所有指令都能綁快捷鍵。

> [!WARNING]
> 警告：重要的事情放這裡。

> [!SUCCESS]
> 成功：匯出 Word、HTML、PDF 一氣呵成。

```ts
function fib(n: number): number {
  return n < 2 ? n : fib(n - 1) + fib(n - 2)
}
```

行內公式 $E = mc^2$，區塊公式：

$$
\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}
$$

## 二、文件即資料：試算表、圖表、SQL

下面是可直接編輯的試算表（Univer），工具列可匯入匯出 xlsx、csv，也能連結本機檔案或網址並重新整理。

```univer
{"id":"wb","name":"Sheet","appVersion":"","locale":"zhTW","styles":{},"sheetOrder":["s1"],"sheets":{"s1":{"id":"s1","name":"銷售","rowCount":20,"columnCount":8,"cellData":{"0":{"0":{"v":"季度","t":1},"1":{"v":"銷售額","t":1},"2":{"v":"成本","t":1}},"1":{"0":{"v":"Q1","t":1},"1":{"v":120,"t":2},"2":{"v":80,"t":2}},"2":{"0":{"v":"Q2","t":1},"1":{"v":150,"t":2},"2":{"v":95,"t":2}},"3":{"0":{"v":"Q3","t":1},"1":{"v":180,"t":2},"2":{"v":110,"t":2}},"4":{"0":{"v":"Q4","t":1},"1":{"v":210,"t":2},"2":{"v":130,"t":2}}}}}}
```

表：各季銷售與成本 {#tab:sales}

{@tab:sales} 的資料可以直接畫成圖表，圖表純 SVG，隨表格即時更新：

```chart
type: bar
data: 銷售!A1:C5
title: 各季銷售與成本
```

```chart
type: line
data: 銷售!A1:C5
title: 銷售與成本趨勢
```

```chart
type: pie
data: 銷售!A1:B5
title: 各季銷售占比
```

正文也能直接引用單元格：全年銷售額合計 {{sum(銷售!B2:B5)}}，Q1 為 {{銷售!B2}}，匯出時自動換成數值。

用 SQL 直接查詢文件裡的表（唯讀）：

```sql
SELECT 季度, 銷售額 - 成本 AS 利潤
FROM "銷售"
ORDER BY 利潤 DESC
```

## 三、文件即程式：JavaScript 與 Python 讀寫表格

```javascript
// @data 銷售
const total = TABLE.reduce((s, r) => s + r["銷售額"], 0)
console.log("全年銷售額：" + total)
```

```python
# @data 銷售
for r in TABLE:
    print(r["季度"], r["銷售額"] - r["成本"])
```

整份文件還能匯出成**單一 .html 互動網頁**，雙擊瀏覽器打開，改表格數字，正文數字與圖表立刻跟著變。

## 四、流程圖與圖表

```mermaid
graph LR
  A[資料表] --> B[代碼塊]
  B --> C[圖表]
  B --> D[正文數字]
  B --> E{匯出}
  E --> F[Word]
  E --> G[HTML]
  E --> H[PDF]
```

## 五、樂譜：從五線譜到工尺譜

### 數據旋律：把表格變成可以聽的音樂

```sonify
data: 銷售!B2:B5
scale: pentatonic
range: C4-C6
tempo: 100
title: 全年銷售旋律
```

### 五線譜（abc）

```abc
X:1
T:小星星
M:4/4
L:1/4
K:C
C C G G | A A G2 | F F E E | D D C2 |
G G F F | E E D2 | G G F F | E E D2 |
```

### 簡譜

```jianpu
1=C 4/4
func: T | S | D7 | T
1 3 5 | 6 1 4 | 5 7 2 | 1 - - |
(1 2 3) 5 | 6. 5 3 - |
```

### 吉他六線譜

```tab
\title "Demo"
.
:4 0.3 2.2 3.1 (0.3 2.2) | r.4 5.3 7.3 -.3 |
```

### LilyPond（雙手加歌詞）

```lilypond
標題: 小星星
調: C
拍: 4/4
速度: 100
右手: C C G G | A A G2 | F F E E | D D C2 |
左手: C,2 E,2 | F,2 C,2 | A,,2 C,2 | G,,2 C,2 |
詞: 一 閃 一 閃 亮 晶 晶
```

### 工尺譜

```gongche
調: 小工調
板: 一板一眼
尺. 工 六 | 五 六 工.尺 | 上 尺 工 |
```

### MEI 與 MusicXML（Verovio）

```mei
<mei xmlns="http://www.music-encoding.org/ns/mei" meiversion="5.0">
  <meiHead><fileDesc><titleStmt><title>Demo</title></titleStmt></fileDesc></meiHead>
  <music><body><mdiv><score>
    <scoreDef meter.count="4" meter.unit="4"><staffGrp><staffDef n="1" lines="5" clef.shape="G" clef.line="2"/></staffGrp></scoreDef>
    <section><measure n="1"><staff n="1"><layer n="1">
      <note pname="c" oct="4" dur="4"/><note pname="d" oct="4" dur="4"/><note pname="e" oct="4" dur="4"/><note pname="f" oct="4" dur="4"/>
    </layer></staff></measure></section>
  </score></mdiv></body></music>
</mei>
```

## 六、寫作之外的工具

- **氛圍音與音樂庫**：雨聲、咖啡館、森林等場景，卡片式選擇，可匯入歌單（網易雲、QQ、酷狗、酷我）對應本機曲庫
- **書寫回放**：像影片一樣拖時間軸，看文件是怎麼一步步寫出來的
- **執行封存**：給文件加上防竄改、可重現的封條，隨時驗證有沒有被改過
- **問本機文件**：用一句白話在資料夾裡找最相關的段落，全程本機，不連網
- **區域網路協作**：同一個 Wi-Fi 下多人同改一份文件，沒有雲端、不需帳號
- **多視窗與標籤**：分頁可拖出成獨立視窗，也能拖回併在一起
- **匯出**：Word、HTML、PDF、長圖、互動網頁

## 七、高度個性化

- 強調色、圓角、介面密度、程式碼配色
- 自訂字型檔、背景圖片、毛玻璃模糊強度
- 游標形狀、打字機模式的游標行位置
- 10 套軟體圖示，.md 檔案圖示可自行調色
- 工具列自訂、快捷鍵自訂、設定匯出與匯入
- 提示框顏色、名稱、圖示全部可改，並可單項還原

---

*用 Flowriter 寫成。*

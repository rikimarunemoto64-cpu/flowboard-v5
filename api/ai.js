// Vercel Edge Function — /api/ai
// クライアントからは { mode: "extract" | "wrap", payload: {...} } を受け取り、
// Geminiに投げてJSON文字列を返す。APIキーは環境変数からのみ読む（クライアントに出さない）。
//
// ▼ デプロイ前に必ず確認：
//   1. Vercelの Project Settings → Environment Variables に GEMINI_API_KEY を登録
//   2. 下の MODEL は、君のv3で実際に動いているモデル名に合わせること
//      （このコードはネット遮断環境で書いたため実呼び出し未検証）。
//      v3のEdge Functionが動いているなら、そのfetch部分をそのまま流用し、
//      プロンプト（buildPrompt）だけ差し替えるのが一番安全。

export const config = { runtime: "edge" };

const MODEL = "gemini-2.5-flash"; // ← v3の実装に合わせて調整

export default async function handler(req) {
  if (req.method !== "POST") {
    return json({ error: "POST only" }, 405);
  }

  let body;
  try {
    body = await req.json();
  } catch (e) {
    return json({ error: "invalid json" }, 400);
  }

  const key = process.env.GEMINI_API_KEY;
  if (!key) return json({ error: "GEMINI_API_KEY missing" }, 500);

  const prompt = buildPrompt(body.mode, body.payload || {});
  if (!prompt) return json({ error: "unknown mode" }, 400);

  try {
    const url =
      "https://generativelanguage.googleapis.com/v1beta/models/" +
      MODEL +
      ":generateContent?key=" +
      key;

    const gr = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.3,
          responseMimeType: "application/json", // JSON強制（対応モデルのみ有効）
        },
      }),
    });

    if (!gr.ok) {
      const t = await gr.text();
      return json({ error: "gemini " + gr.status, detail: t }, 502);
    }

    const data = await gr.json();
    const text =
      (data &&
        data.candidates &&
        data.candidates[0] &&
        data.candidates[0].content &&
        data.candidates[0].content.parts &&
        data.candidates[0].content.parts[0] &&
        data.candidates[0].content.parts[0].text) ||
      "{}";

    // クライアント側で JSON.parse する前提。テキストをそのまま返す。
    return new Response(text, {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (e) {
    return json({ error: "fetch failed", detail: String(e) }, 500);
  }
}

/* ---------- プロンプト ---------- */
function buildPrompt(mode, payload) {
  if (mode === "extract") {
    const notes = (payload.notes || "").slice(0, 4000);
    return [
      "あなたはタスク分解アシスタントです。以下は会議メモまたは頭の中のタスクの走り書きです。実行可能なタスクに分解してください。",
      "",
      "出力は必ず次のJSON形式のみ。前後の説明・マークダウン・コードブロックは禁止：",
      '{"tasks":[{"text":"<短い命令形の日本語タスク>","priority":"high|mid|low"}]}',
      "",
      "ルール：",
      "- textは30文字以内、動詞で終わる形が望ましい",
      "- priorityは緊急度・重要度から推測（締切/障害/依頼=high、通常作業=mid、あとで/任意=low）",
      "- 重複はまとめ、意味の薄い行は捨てる",
      "- タスクが無ければ {\"tasks\":[]}",
      "",
      "入力：",
      '"""',
      notes,
      '"""',
    ].join("\n");
  }

  if (mode === "wrap") {
    const b = payload.board || {};
    const list = (arr) =>
      arr && arr.length ? arr.map((t) => "  ・" + t).join("\n") : "  （なし）";
    return [
      "あなたは現場のふりかえりコーチです。以下は今日のカンバンの状態です。1日を締めるための短いふりかえりを作ってください。",
      "",
      "出力は必ず次のJSON形式のみ。前後の説明・マークダウン禁止：",
      '{"reflection":"<完了したこと・詰まっていることに触れる2〜3文の日本語。前向きだが正直に>","tomorrow":[{"text":"<未完了から引き継ぐ最重要タスク・最大3件>","priority":"high|mid|low"}],"cheer":"<12文字程度のひとこと応援>"}',
      "",
      "ボード：",
      "【完了】",
      list(b.done),
      "【レビュー】",
      list(b.review),
      "【進行中】",
      list(b.doing),
      "【未着手(TO DO)】",
      list(b.todo),
      "",
      "ルール：",
      "- tomorrow は未完了（レビュー/進行中/TO DO）の中から重要な順に最大3件",
      "- 完了が0件でも責めず、次の一手を前向きに示す",
    ].join("\n");
  }

  return null;
}

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { "Content-Type": "application/json" },
  });
}
